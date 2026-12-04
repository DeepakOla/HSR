-- Additive Milestone A2 schema update:
-- 1. Add status_token_hash, payment_utr_normalized, and payment_submitted_at to station_bookings.
-- 2. Add station_payment_evidence table for optional private R2 screenshot uploads on multi-station bookings.
-- D1 applies migrations transactionally; do not add BEGIN/COMMIT here.

PRAGMA foreign_keys = ON;

ALTER TABLE station_bookings ADD COLUMN status_token_hash TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN payment_utr_normalized TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN payment_submitted_at TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_station_bookings_status_token
    ON station_bookings(status_token_hash)
    WHERE status_token_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_station_bookings_utr_unique
    ON station_bookings(payment_utr_normalized)
    WHERE payment_utr_normalized IS NOT NULL;

CREATE TABLE IF NOT EXISTS station_payment_evidence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL REFERENCES station_bookings(id) ON DELETE CASCADE,
    object_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL CHECK (byte_size > 0),
    sha256 TEXT,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_station_payment_evidence_booking
    ON station_payment_evidence(booking_id, uploaded_at);
