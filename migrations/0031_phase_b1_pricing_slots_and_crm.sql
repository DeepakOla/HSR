-- Migration: 0031_phase_b1_pricing_slots_and_crm.sql
-- Milestone Phase B1: Structured per-class pricing & GST, partner price-change requests,
-- mandatory 1-hour reporting slots & Check-In timestamps, fee refund policy toggle,
-- and Core D1 CRM (enquiries, station_outbound_events, DPDP consent_records, erasure_suppressions).
-- D1 wraps migrations transactionally; do not add BEGIN or COMMIT here.
-- Keeps hsr-primary untouched in DRAFT / LISTED_ONLY. No FTS5 virtual tables.

PRAGMA foreign_keys = ON;

-- 1. Structured per-class station pricing & fee refund policy
ALTER TABLE stations ADD COLUMN price_visibility TEXT NOT NULL DEFAULT 'ON_REQUEST'
  CHECK (price_visibility IN ('CONFIRMED', 'INDICATIVE', 'ON_REQUEST'));
ALTER TABLE stations ADD COLUMN price_display_mode TEXT NOT NULL DEFAULT 'ROUNDED_100'
  CHECK (price_display_mode IN ('ROUNDED_100', 'EXACT'));
ALTER TABLE stations ADD COLUMN car_base_inr INTEGER DEFAULT NULL
  CHECK (car_base_inr IS NULL OR car_base_inr BETWEEN 1000 AND 5000);
ALTER TABLE stations ADD COLUMN car_gst_mode TEXT NOT NULL DEFAULT 'UNCONFIRMED'
  CHECK (car_gst_mode IN ('EXCL_GST', 'INCL_GST', 'UNCONFIRMED'));
ALTER TABLE stations ADD COLUMN car_exact_total_inr INTEGER DEFAULT NULL
  CHECK (car_exact_total_inr IS NULL OR car_exact_total_inr BETWEEN 1000 AND 5900);
ALTER TABLE stations ADD COLUMN truck_base_inr INTEGER DEFAULT NULL
  CHECK (truck_base_inr IS NULL OR truck_base_inr BETWEEN 1000 AND 5000);
ALTER TABLE stations ADD COLUMN truck_gst_mode TEXT NOT NULL DEFAULT 'UNCONFIRMED'
  CHECK (truck_gst_mode IN ('EXCL_GST', 'INCL_GST', 'UNCONFIRMED'));
ALTER TABLE stations ADD COLUMN truck_exact_total_inr INTEGER DEFAULT NULL
  CHECK (truck_exact_total_inr IS NULL OR truck_exact_total_inr BETWEEN 1000 AND 5900);
ALTER TABLE stations ADD COLUMN bus_base_inr INTEGER DEFAULT NULL
  CHECK (bus_base_inr IS NULL OR bus_base_inr BETWEEN 1000 AND 5000);
ALTER TABLE stations ADD COLUMN bus_gst_mode TEXT NOT NULL DEFAULT 'UNCONFIRMED'
  CHECK (bus_gst_mode IN ('EXCL_GST', 'INCL_GST', 'UNCONFIRMED'));
ALTER TABLE stations ADD COLUMN bus_exact_total_inr INTEGER DEFAULT NULL
  CHECK (bus_exact_total_inr IS NULL OR bus_exact_total_inr BETWEEN 1000 AND 5900);
ALTER TABLE stations ADD COLUMN fee_refund_policy TEXT DEFAULT NULL
  CHECK (fee_refund_policy IS NULL OR fee_refund_policy IN ('FREE_12H_CANCEL', 'NON_REFUNDABLE_NO_SHOW'));

UPDATE stations
SET price_visibility = 'CONFIRMED',
    price_display_mode = 'EXACT',
    car_base_inr = car_station_tariff_inr,
    car_gst_mode = 'INCL_GST',
    car_exact_total_inr = car_station_tariff_inr,
    truck_base_inr = CASE
      WHEN truck_station_tariff_per_cyl_inr BETWEEN 1000 AND 5000 THEN truck_station_tariff_per_cyl_inr
      ELSE NULL
    END,
    truck_gst_mode = CASE
      WHEN truck_station_tariff_per_cyl_inr BETWEEN 1000 AND 5000 THEN 'INCL_GST'
      ELSE 'UNCONFIRMED'
    END,
    truck_exact_total_inr = CASE
      WHEN truck_station_tariff_per_cyl_inr BETWEEN 1000 AND 5000 THEN truck_station_tariff_per_cyl_inr
      ELSE NULL
    END
WHERE pricing_display_mode = 'FIXED'
  AND car_station_tariff_inr BETWEEN 1000 AND 5000;

UPDATE stations
SET price_visibility = 'INDICATIVE',
    price_display_mode = 'ROUNDED_100'
WHERE id != 'hsr-primary'
  AND price_visibility = 'ON_REQUEST'
  AND pricing_display_mode = 'CALL_FOR_PRICE'
  AND car_price_basis = 'CORRIDOR_BENCHMARK';

-- 2. Platform refund policy toggle & 1-hour slot / Check-In metadata on station_bookings
ALTER TABLE platform_settings ADD COLUMN fee_refund_policy TEXT NOT NULL DEFAULT 'FREE_12H_CANCEL'
  CHECK (fee_refund_policy IN ('FREE_12H_CANCEL', 'NON_REFUNDABLE_NO_SHOW'));

ALTER TABLE station_bookings ADD COLUMN reporting_slot_time TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN fee_refund_policy_snapshot TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN checked_in_at TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN cancellation_fault_type TEXT DEFAULT NULL
  CHECK (
    cancellation_fault_type IS NULL
    OR cancellation_fault_type IN ('CUSTOMER_CANCEL', 'PARTNER_DECLINE', 'NO_SHOW', 'STATION_FAULT_REFUND', 'OTHER')
  );

-- 3. Partner Price Update Request Queue (requires Admin Approve/Reject)
CREATE TABLE IF NOT EXISTS station_price_change_requests (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  requested_by_staff_id INTEGER NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  requested_by_email TEXT NOT NULL,
  price_visibility TEXT NOT NULL DEFAULT 'CONFIRMED'
    CHECK (price_visibility IN ('CONFIRMED', 'INDICATIVE', 'ON_REQUEST')),
  price_display_mode TEXT NOT NULL DEFAULT 'ROUNDED_100'
    CHECK (price_display_mode IN ('ROUNDED_100', 'EXACT')),
  car_base_inr INTEGER DEFAULT NULL
    CHECK (car_base_inr IS NULL OR car_base_inr BETWEEN 1000 AND 5000),
  car_gst_mode TEXT NOT NULL DEFAULT 'UNCONFIRMED'
    CHECK (car_gst_mode IN ('EXCL_GST', 'INCL_GST', 'UNCONFIRMED')),
  car_exact_total_inr INTEGER DEFAULT NULL
    CHECK (car_exact_total_inr IS NULL OR car_exact_total_inr BETWEEN 1000 AND 5900),
  truck_base_inr INTEGER DEFAULT NULL
    CHECK (truck_base_inr IS NULL OR truck_base_inr BETWEEN 1000 AND 5000),
  truck_gst_mode TEXT NOT NULL DEFAULT 'UNCONFIRMED'
    CHECK (truck_gst_mode IN ('EXCL_GST', 'INCL_GST', 'UNCONFIRMED')),
  truck_exact_total_inr INTEGER DEFAULT NULL
    CHECK (truck_exact_total_inr IS NULL OR truck_exact_total_inr BETWEEN 1000 AND 5900),
  bus_base_inr INTEGER DEFAULT NULL
    CHECK (bus_base_inr IS NULL OR bus_base_inr BETWEEN 1000 AND 5000),
  bus_gst_mode TEXT NOT NULL DEFAULT 'UNCONFIRMED'
    CHECK (bus_gst_mode IN ('EXCL_GST', 'INCL_GST', 'UNCONFIRMED')),
  bus_exact_total_inr INTEGER DEFAULT NULL
    CHECK (bus_exact_total_inr IS NULL OR bus_exact_total_inr BETWEEN 1000 AND 5900),
  note TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by TEXT DEFAULT NULL,
  reviewed_at TEXT DEFAULT NULL,
  review_note TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_price_change_req_station_status
  ON station_price_change_requests(station_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_price_change_req_status
  ON station_price_change_requests(status, created_at DESC);

-- 4. Rebuild station_price_reports safely to support CAR / TRUCK / BUS (preserving legacy values/rows)
CREATE TABLE station_price_reports_next (
  id TEXT PRIMARY KEY,
  station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  vehicle_class TEXT NOT NULL
    CHECK (vehicle_class IN ('CAR', 'AUTO', 'TWIN_CAR', 'LCV', 'TRUCK', 'BUS', 'TRUCK_BUS')),
  reported_price_inr INTEGER NOT NULL
    CHECK (reported_price_inr >= 300 AND reported_price_inr <= 15000),
  includes_plate_cert INTEGER NOT NULL DEFAULT 1 CHECK (includes_plate_cert IN (0, 1)),
  reporter_note TEXT DEFAULT NULL,
  reporter_ip_hash TEXT DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by TEXT DEFAULT NULL,
  reviewed_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

INSERT INTO station_price_reports_next (
  id, station_id, vehicle_class, reported_price_inr, includes_plate_cert,
  reporter_note, reporter_ip_hash, status, reviewed_by, reviewed_at, created_at
)
SELECT
  id, station_id, vehicle_class, reported_price_inr, includes_plate_cert,
  reporter_note, reporter_ip_hash, status, reviewed_by, reviewed_at, created_at
FROM station_price_reports;

DROP TABLE station_price_reports;
ALTER TABLE station_price_reports_next RENAME TO station_price_reports;

CREATE INDEX IF NOT EXISTS idx_price_reports_station_status
  ON station_price_reports(station_id, status, created_at DESC);

-- 5. Core D1 CRM: Outbound Tracking, Enquiries, DPDP Consent Records & Erasure Suppressions
CREATE TABLE IF NOT EXISTS station_outbound_events (
  id TEXT PRIMARY KEY,
  ref_code TEXT NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('WHATSAPP', 'CALL', 'DIRECTIONS', 'BOOK_NOW')),
  vehicle_filter TEXT DEFAULT NULL,
  page_path TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_station_outbound_station_created
  ON station_outbound_events(station_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_station_outbound_ref_code
  ON station_outbound_events(ref_code);

CREATE TABLE IF NOT EXISTS enquiries (
  id TEXT PRIMARY KEY,
  ref_code TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'WEB_CALLBACK'
    CHECK (source IN ('WEB_CALLBACK', 'PRELAUNCH_HUB', 'PHONE_CALL', 'WHATSAPP_INBOUND', 'STATION_SUGGESTION')),
  station_id TEXT DEFAULT NULL REFERENCES stations(id) ON DELETE SET NULL,
  area_town TEXT DEFAULT NULL,
  customer_name TEXT DEFAULT NULL,
  customer_mobile TEXT NOT NULL,
  vehicle_class TEXT NOT NULL DEFAULT 'CAR'
    CHECK (vehicle_class IN ('CAR', 'TRUCK_BUS', 'AUTO', 'LCV', 'TRUCK', 'BUS', 'FLEET')),
  cylinder_count INTEGER DEFAULT NULL CHECK (cylinder_count IS NULL OR cylinder_count BETWEEN 1 AND 12),
  status TEXT NOT NULL DEFAULT 'NEW'
    CHECK (status IN ('NEW', 'CONTACTED', 'BOOKED', 'LOST')),
  assigned_to TEXT DEFAULT NULL,
  follow_up_at TEXT DEFAULT NULL,
  notes TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_enquiries_status_created
  ON enquiries(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_station_created
  ON enquiries(station_id, created_at DESC);

CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  subject_mobile_hash TEXT NOT NULL,
  enquiry_id TEXT DEFAULT NULL REFERENCES enquiries(id) ON DELETE SET NULL,
  purpose_code TEXT NOT NULL,
  consent_version TEXT NOT NULL DEFAULT 'v1.0',
  consent_text TEXT NOT NULL,
  source_path TEXT DEFAULT NULL,
  ip_hash TEXT DEFAULT NULL,
  consented_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_consent_records_mobile_hash
  ON consent_records(subject_mobile_hash, consented_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_consent_records_prevent_update
BEFORE UPDATE ON consent_records
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'CONSENT_RECORDS_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS trg_consent_records_prevent_delete
BEFORE DELETE ON consent_records
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'CONSENT_RECORDS_APPEND_ONLY');
END;

CREATE TABLE IF NOT EXISTS erasure_suppressions (
  mobile_sha256 TEXT PRIMARY KEY,
  reason TEXT DEFAULT NULL,
  suppressed_by TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
