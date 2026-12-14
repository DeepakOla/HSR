import { expireDueHolds } from './booking-engine';
import { generateDailyB2cConsolidation } from './zoho-books-free';

/**
 * Expires marketplace holds at their snapshotted deadline. Database triggers
 * release HSR quota exactly once when a booking transitions to EXPIRED.
 */
export async function expirePendingStationSlots(db: D1Database): Promise<number> {
  let expiryMinutes = 15;
  try {
    const ps = await db
      .prepare('SELECT pending_slot_expiry_minutes AS mins FROM platform_settings WHERE id = 1')
      .first<{ mins: number }>();
    if (ps?.mins && Number.isFinite(ps.mins) && ps.mins > 0) {
      expiryMinutes = ps.mins;
    }
  } catch {
    return 0;
  }

  const staleSlots = await db
    .prepare(
      `SELECT id
       FROM station_bookings
       WHERE status = 'PENDING'
         AND payment_submitted_at IS NULL
         AND (
           (hold_expires_at IS NOT NULL AND datetime(hold_expires_at) <= datetime('now'))
           OR (
             hold_expires_at IS NULL
             AND partner_commitment_state != 'MANUAL_PENDING'
             AND datetime(created_at) <= datetime('now', '-' || ? || ' minutes')
           )
         )`
    )
    .bind(expiryMinutes)
    .all<{ id: string }>()
    .catch(() => ({ results: [] as any[] }));

  const rows = staleSlots.results || [];
  if (rows.length === 0) return 0;

  let expiredCount = 0;
  for (const row of rows) {
    const transition = await db
      .prepare(
        `UPDATE station_bookings
         SET status = 'EXPIRED',
             payment_state = CASE WHEN payment_state = 'PENDING' THEN 'FAILED' ELSE payment_state END,
             updated_at = datetime('now')
         WHERE id = ? AND status = 'PENDING' AND payment_submitted_at IS NULL`
      )
      .bind(row.id)
      .run();

    if ((transition.meta?.changes ?? 0) >= 1) {
      await db
        .prepare(
          `UPDATE booking_platform_fees
           SET payment_status = 'FAILED', updated_at = datetime('now')
           WHERE booking_id = ? AND payment_status = 'PENDING'`
        )
        .bind(row.id)
        .run();
      expiredCount++;
    }
  }

  return expiredCount;
}

export async function handleMultiplexedCron(db: D1Database): Promise<{
  expiredHolds: number;
  expiredStationHolds: number;
  reconciledCredits: number;
  zohoConsolidated: boolean;
}> {
  const now = new Date();
  const nowIso = now.toISOString();

  // 1a. Expire stale single-station HELD + ADVANCE_PENDING holds safely
  const expiredHolds = await expireDueHolds(db);

  // 1b. Expire unpaid PENDING multi-station marketplace slots (15-min default)
  const expiredStationHolds = await expirePendingStationSlots(db);

  // 2. Unmatched UPI alerts matching pass
  const unmatchedCredits = await db
    .prepare(
      `SELECT id, utr_number, amount_paise, reference_id
       FROM bank_upi_credits_inbox
       WHERE status = 'UNMATCHED'
       LIMIT 10`
    )
    .all<{ id: string; utr_number: string; amount_paise: number; reference_id?: string }>()
    .catch(() => ({ results: [] as any[] }));

  let reconciledCredits = 0;
  if (unmatchedCredits.results && unmatchedCredits.results.length > 0) {
    for (const credit of unmatchedCredits.results) {
      if (credit.reference_id) {
        const group = await db
          .prepare(
            `SELECT id, total_payable_paise FROM booking_groups
             WHERE (group_reference = ? OR id = ?) AND payment_status IN ('UNPAID', 'VERIFICATION_PENDING')`
          )
          .bind(credit.reference_id, credit.reference_id)
          .first<{ id: string; total_payable_paise: number }>();

        if (group) {
          const expectedTotalPaise = Number(group.total_payable_paise || 0);
          if (expectedTotalPaise > 0 && credit.amount_paise >= expectedTotalPaise) {
            await db.batch([
              db
                .prepare(
                  `UPDATE bank_upi_credits_inbox SET status = 'RECONCILED', matched_booking_group_id = ?, matched_at = ? WHERE id = ?`
                )
                .bind(group.id, nowIso, credit.id),
              db
                .prepare(`UPDATE booking_groups SET payment_status = 'PAID', updated_at = ? WHERE id = ?`)
                .bind(nowIso, group.id),
              db
                .prepare(
                  `UPDATE bookings
                   SET reservation_state = 'CONFIRMED',
                       payment_state = 'ADVANCE_VERIFIED',
                       booking_status = 'CONFIRMED',
                       amount_paid_paise = CASE
                         WHEN (SELECT COUNT(*) FROM bookings b2 WHERE b2.booking_group_id = ?) = 1 THEN ?
                         WHEN COALESCE(advance_paise_snapshot, 0) > 0 THEN advance_paise_snapshot
                         ELSE COALESCE(total_price_paise_snapshot, 0)
                       END,
                       updated_at = ?
                   WHERE booking_group_id = ?`
                )
                .bind(group.id, expectedTotalPaise, nowIso, group.id),
            ]);
            reconciledCredits++;
          } else {
            await db
              .prepare(
                `UPDATE bank_upi_credits_inbox SET status = 'MANUAL_REVIEW', matched_booking_group_id = ? WHERE id = ?`
              )
              .bind(group.id, credit.id)
              .run();
          }
        }
      }
    }
  }

  // 3. Daily Zoho Books B2C summary voucher consolidation at ~23:30-23:45 IST (18:00 - 18:15 UTC)
  let zohoConsolidated = false;
  const utcHours = now.getUTCHours();
  const utcMinutes = now.getUTCMinutes();
  if (utcHours === 18 && utcMinutes >= 0 && utcMinutes <= 20) {
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istDate = new Date(now.getTime() + istOffsetMs);
    const dateStr = istDate.toISOString().slice(0, 10);
    const res = await generateDailyB2cConsolidation(db, dateStr);
    zohoConsolidated = !!res;
  }

  return { expiredHolds, expiredStationHolds, reconciledCredits, zohoConsolidated };
}
