// SQLite Julian days normalize ISO and SQLite timestamps. Legacy holds without
// a snapshot use the same platform window at submission and cron expiry.
export const STATION_DEADLINE_SQL = `(CASE
  WHEN hold_expires_at IS NOT NULL THEN julianday(hold_expires_at)
  WHEN partner_commitment_state != 'MANUAL_PENDING' THEN
    julianday(created_at, '+' || COALESCE((
      SELECT pending_slot_expiry_minutes FROM platform_settings
      WHERE id=1 AND pending_slot_expiry_minutes > 0
    ), 15) || ' minutes')
END)`;
