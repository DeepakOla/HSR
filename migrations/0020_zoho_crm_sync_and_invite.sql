-- Migration: 0020_zoho_crm_sync_and_invite.sql
-- Strictly additive migration. No DROP TABLE on parent tables.
-- D1 manages the transaction wrapper automatically.

PRAGMA foreign_keys = ON;

-- 1. OAuth token cache for Zoho CRM India DC
CREATE TABLE IF NOT EXISTS oauth_token_cache (
  provider     TEXT PRIMARY KEY,
  access_token TEXT NOT NULL,
  expires_at   INTEGER NOT NULL   -- Unix epoch seconds
);

-- 2. CRM sync queue (fault-tolerant async Zoho Lead sync)
CREATE TABLE IF NOT EXISTS crm_sync_queue (
  id            TEXT PRIMARY KEY,
  entity_type   TEXT NOT NULL,                        -- 'FLEET_ENQUIRY' | 'PARTNER_STATION'
  entity_id     TEXT NOT NULL,
  payload_json  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'PENDING'
                CHECK (status IN ('PENDING', 'SYNCED', 'FAILED', 'SKIPPED')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  zoho_lead_id  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_crm_sync_queue_status_created
  ON crm_sync_queue(status, created_at);

-- 3. Station invite tokens (one-time, SHA-256 hashed, expiry-gated)
--    Added to stations table for partner onboarding flow.
ALTER TABLE stations ADD COLUMN invite_token_hash TEXT DEFAULT NULL;
ALTER TABLE stations ADD COLUMN invite_token_expires_at TEXT DEFAULT NULL;
ALTER TABLE stations ADD COLUMN invite_claimed_at TEXT DEFAULT NULL;

-- 4. station_bookings: partner action/decision columns (booking_source already exists from 0017)
ALTER TABLE station_bookings ADD COLUMN partner_status TEXT NOT NULL DEFAULT 'ACCEPTED'
  CHECK (partner_status IN ('PENDING_PARTNER', 'ACCEPTED', 'DECLINED'));
ALTER TABLE station_bookings ADD COLUMN partner_decision_at TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN partner_decline_reason TEXT DEFAULT NULL;

-- 5. Composite indexes (IF NOT EXISTS, no parent table modification)
CREATE INDEX IF NOT EXISTS idx_station_bookings_station_date_status
  ON station_bookings(station_id, slot_date, status);

CREATE INDEX IF NOT EXISTS idx_station_staff_access_user_station
  ON station_staff_access(user_identifier, station_id);
