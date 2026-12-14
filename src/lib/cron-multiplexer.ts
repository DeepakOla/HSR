import { expireDueHolds } from './booking-engine';
import {
  buildCreditGatedSettlementStatements,
  ELIGIBLE_GROUP_CLAIM_SQL,
  resolveAuthoritativeCreditMatch,
} from './zero-cost-upi';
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
      if (credit.reference_id || credit.utr_number) {
        const res = await resolveAuthoritativeCreditMatch(db, {
          utrNumber: credit.utr_number,
          amountPaise: credit.amount_paise,
          referenceId: credit.reference_id,
        });

        if (res.status === 'RECONCILED' && res.reconciledGroupId) {
          const batchResults = await db.batch([
            db
              .prepare(
                `UPDATE bank_upi_credits_inbox
                 SET status = CASE WHEN ${ELIGIBLE_GROUP_CLAIM_SQL} THEN 'RECONCILED' ELSE 'MANUAL_REVIEW' END,
                     matched_booking_group_id = ?,
                     matched_at = CASE WHEN ${ELIGIBLE_GROUP_CLAIM_SQL} THEN ? ELSE NULL END
                 WHERE id = ? AND status = 'UNMATCHED'`
              )
              .bind(
                res.reconciledGroupId,
                credit.utr_number,
                res.reconciledGroupId,
                res.reconciledGroupId,
                credit.utr_number,
                nowIso,
                credit.id
              ),
            ...buildCreditGatedSettlementStatements(
              db,
              credit.id,
              res.reconciledGroupId,
              res.expectedReconciledPaise,
              nowIso
            ),
          ]);
          if ((batchResults[2]?.meta?.changes ?? 0) === 1) {
            reconciledCredits++;
          }
        } else if (res.status === 'MANUAL_REVIEW') {
          await db
            .prepare(
              `UPDATE bank_upi_credits_inbox
               SET status = 'MANUAL_REVIEW', matched_booking_group_id = ?
               WHERE id = ? AND status = 'UNMATCHED'`
            )
            .bind(res.matchedGroupId, credit.id)
            .run();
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
