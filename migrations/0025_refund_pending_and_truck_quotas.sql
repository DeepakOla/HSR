-- Additive Milestone A1 schema update:
-- 1. Add REFUND_PENDING to booking_platform_fees.payment_status CHECK while preserving rows and indexes.
-- 2. Reconcile any previously cancelled REFUND_PENDING station bookings still marked PAID on fees.
-- 3. Upgrade seeded AM_0800_TRUCK template max_cylinders from 10 to 12 for heavy-vehicle-enabled stations.
-- D1 applies migrations transactionally; do not add BEGIN/COMMIT here.

PRAGMA foreign_keys = ON;

CREATE TABLE booking_platform_fees_next (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL UNIQUE,
    station_id TEXT NOT NULL REFERENCES stations(id),
    fee_type TEXT NOT NULL DEFAULT 'PLATFORM_CONVENIENCE_FEE'
        CHECK (fee_type IN ('PLATFORM_CONVENIENCE_FEE', 'FLEET_COORDINATION_FEE', 'WHOLESALE_SPREAD')),
    gross_fee_inr INTEGER NOT NULL CHECK (gross_fee_inr >= 0),
    taxable_value_paise INTEGER NOT NULL CHECK (taxable_value_paise >= 0),
    cgst_paise INTEGER NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
    sgst_paise INTEGER NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
    igst_paise INTEGER NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
    gst_rate_bps INTEGER NOT NULL DEFAULT 0,
    sac_code TEXT NOT NULL DEFAULT '998599',
    payment_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (payment_status IN ('PENDING', 'PAID', 'REFUND_PENDING', 'REFUNDED', 'WAIVED', 'FAILED')),
    payment_channel TEXT,
    payment_ref TEXT,
    platform_invoice_no TEXT UNIQUE,
    paid_at TEXT,
    refunded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO booking_platform_fees_next (
    id, booking_id, station_id, fee_type, gross_fee_inr,
    taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
    gst_rate_bps, sac_code, payment_status, payment_channel, payment_ref,
    platform_invoice_no, paid_at, refunded_at, created_at, updated_at
)
SELECT
    id, booking_id, station_id, fee_type, gross_fee_inr,
    taxable_value_paise, cgst_paise, sgst_paise, igst_paise,
    gst_rate_bps, sac_code, payment_status, payment_channel, payment_ref,
    platform_invoice_no, paid_at, refunded_at, created_at, updated_at
FROM booking_platform_fees;

DROP TABLE booking_platform_fees;
ALTER TABLE booking_platform_fees_next RENAME TO booking_platform_fees;

CREATE INDEX IF NOT EXISTS idx_platform_fees_station_status
    ON booking_platform_fees(station_id, payment_status, created_at);

UPDATE booking_platform_fees
SET payment_status = 'REFUND_PENDING',
    updated_at = datetime('now')
WHERE payment_status = 'PAID'
  AND EXISTS (
    SELECT 1 FROM station_bookings sb
    WHERE sb.id = booking_platform_fees.booking_id
      AND sb.status = 'CANCELLED'
      AND sb.payment_state = 'REFUND_PENDING'
  );

UPDATE station_weekday_quotas
SET max_cylinders = 12,
    updated_at = datetime('now')
WHERE slot_code = 'AM_0800_TRUCK'
  AND max_cylinders = 10
  AND EXISTS (
    SELECT 1 FROM stations s
    WHERE s.id = station_weekday_quotas.station_id
      AND s.supports_heavy_trucks_buses = 1
  );
