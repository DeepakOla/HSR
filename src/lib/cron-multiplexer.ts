import { expireDueHolds } from './booking-engine';
import { generateDailyB2cConsolidation } from './zoho-books-free';

/**
 * Atomically expires unpaid PENDING multi-station slot holds older than
 * `platform_settings.pending_slot_expiry_minutes` (default 15m), decrementing
 * `station_slot_allocations` only when the booking state transitions once.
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
      `SELECT id, station_id AS stationId, slot_date AS slotDate, slot_code AS slotCode, booked_cylinder_count AS cylCount
       FROM station_bookings
       WHERE status = 'PENDING'
         AND datetime(created_at) <= datetime('now', '-' || ? || ' minutes')`
    )
    .bind(expiryMinutes)
    .all<{ id: string; stationId: string; slotDate: string; slotCode: string; cylCount: number }>()
    .catch(() => ({ results: [] as any[] }));

  const rows = staleSlots.results || [];
  if (rows.length === 0) return 0;

  let expiredCount = 0;
  for (const row of rows) {
    const transition = await db
      .prepare(
        `UPDATE station_bookings
         SET status = 'EXPIRED', updated_at = datetime('now')
         WHERE id = ? AND status = 'PENDING'`
      )
      .bind(row.id)
      .run();

    if ((transition.meta?.changes ?? 0) === 1) {
      await db.batch([
        db
          .prepare(
            `UPDATE station_slot_allocations
             SET booked_vehicles = MAX(0, booked_vehicles - 1),
                 booked_cylinders = MAX(0, booked_cylinders - ?),
                 updated_at = datetime('now')
             WHERE station_id = ? AND slot_date = ? AND slot_code = ?`
          )
          .bind(row.cylCount, row.stationId, row.slotDate, row.slotCode),
        db
          .prepare(
            `UPDATE booking_platform_fees
             SET payment_status = 'FAILED', updated_at = datetime('now')
             WHERE booking_id = ? AND payment_status = 'PENDING'`
          )
          .bind(row.id),
      ]);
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
            `SELECT id FROM booking_groups
             WHERE (group_reference = ? OR id = ?) AND payment_status IN ('UNPAID', 'VERIFICATION_PENDING')`
          )
          .bind(credit.reference_id, credit.reference_id)
          .first<{ id: string }>();

        if (group) {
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
                `UPDATE bookings SET reservation_state = 'CONFIRMED', payment_state = 'ADVANCE_VERIFIED', updated_at = ? WHERE booking_group_id = ?`
              )
              .bind(nowIso, group.id),
          ]);
          reconciledCredits++;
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
