-- Milestone A4: Final Pre-Launch Security, Data Integrity, Station Governance & Audit Immutability
-- D1 runs each migration transactionally; do not include manual transaction wrappers.
-- Keep hsr-primary in DRAFT.

-- 1. Persistent D1-backed lockout state keyed on staff_users.id
ALTER TABLE staff_users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0);
ALTER TABLE staff_users ADD COLUMN locked_until TEXT DEFAULT NULL;

-- 2. Authoritative relational link from marketplace station_bookings to vehicles(id)
ALTER TABLE station_bookings ADD COLUMN vehicle_id INTEGER DEFAULT NULL REFERENCES vehicles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_station_bookings_vehicle_id ON station_bookings(vehicle_id);

-- 3. Bounded WhatsApp Cloud API webhook message-ID deduplication
CREATE TABLE IF NOT EXISTS whatsapp_webhook_dedup (
  message_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_webhook_dedup_created_at
  ON whatsapp_webhook_dedup(created_at);

-- 4. DB-level Station Governance triggers:
-- Reject booking_consent = 'BOOKING_ENABLED' when onboarding_status IN ('DRAFT', 'LISTED_UNCLAIMED').
-- Allows PAUSED/SUSPENDED stations to retain prior signed consent while offline/suspended.
CREATE TRIGGER IF NOT EXISTS trg_stations_governance_insert
BEFORE INSERT ON stations
FOR EACH ROW
WHEN NEW.booking_consent = 'BOOKING_ENABLED'
  AND NEW.onboarding_status IN ('DRAFT', 'LISTED_UNCLAIMED')
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CONSENT_REQUIRES_PARTNER_ELIGIBILITY');
END;

CREATE TRIGGER IF NOT EXISTS trg_stations_governance_update
BEFORE UPDATE OF onboarding_status, booking_consent ON stations
FOR EACH ROW
WHEN NEW.booking_consent = 'BOOKING_ENABLED'
  AND NEW.onboarding_status IN ('DRAFT', 'LISTED_UNCLAIMED')
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CONSENT_REQUIRES_PARTNER_ELIGIBILITY');
END;

-- 5. Append-only audit_logs immutability triggers
CREATE TRIGGER IF NOT EXISTS trg_audit_logs_prevent_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOGS_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_prevent_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOGS_APPEND_ONLY');
END;
