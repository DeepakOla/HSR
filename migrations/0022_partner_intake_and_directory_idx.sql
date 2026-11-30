-- Migration: 0022_partner_intake_and_directory_idx.sql
-- Strictly additive migration. No DROP TABLE.
-- D1 manages the transaction wrapper automatically (no BEGIN/COMMIT).

PRAGMA foreign_keys = ON;

-- 1. Add state and district columns to directory_stations before indexing
ALTER TABLE directory_stations ADD COLUMN state TEXT DEFAULT 'Haryana';
ALTER TABLE directory_stations ADD COLUMN district TEXT DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_directory_stations_state_district
  ON directory_stations(state, district);

CREATE INDEX IF NOT EXISTS idx_stations_state_district_city
  ON stations(state, district, city_or_hub);

-- 2. Add intake_channel to station_bookings while keeping booking_source CHECK ('DIRECT_WEB', 'EMBED_WIDGET', 'FLEET_DESK') intact
ALTER TABLE station_bookings ADD COLUMN intake_channel TEXT DEFAULT NULL
  CHECK (intake_channel IS NULL OR intake_channel IN ('HSR_PHONE', 'DIRECT_STATION_PHONE', 'WALK_IN'));
