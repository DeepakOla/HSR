-- Migration: 0018_concierge_partner_labels.sql
-- Non-breaking schema alignment for phone-first fleet concierge, unified staff station scoping,
-- and configurable platform fee labels across car & truck workflows.
-- Note: Reuses existing station_bookings.customer_name and station_bookings.customer_mobile (no driver_phone).

PRAGMA foreign_keys = ON;

-- ============================================================================
-- 1. STATION BOOKINGS CONCIERGE & FEE LABEL SNAPSHOT COLUMNS
-- ============================================================================
ALTER TABLE station_bookings ADD COLUMN fleet_party_id TEXT DEFAULT NULL REFERENCES parties(id) ON DELETE SET NULL;
ALTER TABLE station_bookings ADD COLUMN empty_tank_confirmed_at TEXT DEFAULT NULL;
ALTER TABLE station_bookings ADD COLUMN platform_fee_label_snapshot TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_station_bookings_fleet_party
    ON station_bookings(fleet_party_id) WHERE fleet_party_id IS NOT NULL;

-- ============================================================================
-- 2. STAFF USERS STATION SCOPING & BACKFILL WITH station_staff_access
-- ============================================================================
ALTER TABLE staff_users ADD COLUMN default_station_id TEXT DEFAULT NULL REFERENCES stations(id) ON DELETE SET NULL;
ALTER TABLE staff_users ADD COLUMN can_access_all_stations INTEGER NOT NULL DEFAULT 0 CHECK (can_access_all_stations IN (0, 1));

UPDATE staff_users
SET default_station_id = 'hsr-primary'
WHERE default_station_id IS NULL;

UPDATE staff_users
SET can_access_all_stations = 1
WHERE role = 'OWNER' OR staff_role = 'ADMIN_OWNER';

INSERT OR IGNORE INTO station_staff_access (station_id, user_identifier, role, is_active)
SELECT COALESCE(default_station_id, 'hsr-primary'),
       lower(email),
       CASE
         WHEN role = 'OWNER' OR staff_role = 'ADMIN_OWNER' THEN 'SUPER_ADMIN'
         ELSE 'STATION_OPERATOR'
       END,
       is_active
FROM staff_users
WHERE is_active = 1 AND email IS NOT NULL AND trim(email) != '';

-- ============================================================================
-- 3. CONFIGURABLE PLATFORM FEE LABELS ON platform_settings
-- ============================================================================
ALTER TABLE platform_settings ADD COLUMN car_fee_label_en TEXT NOT NULL DEFAULT 'Express Slot Pass';
ALTER TABLE platform_settings ADD COLUMN car_fee_label_hi TEXT NOT NULL DEFAULT 'एक्सप्रेस स्लॉट पास';
ALTER TABLE platform_settings ADD COLUMN truck_fee_label_en TEXT NOT NULL DEFAULT 'Same-Day Truck Bay Reservation & VAHAN Coordination Fee';
ALTER TABLE platform_settings ADD COLUMN truck_fee_label_hi TEXT NOT NULL DEFAULT 'सेम-डे ट्रक बे आरक्षण एवं वाहन समन्वय शुल्क';
