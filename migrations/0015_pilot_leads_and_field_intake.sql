-- Migration: 0015_pilot_leads_and_field_intake.sql
-- Strictly additive migration linking Excel 3-level fleet intake, pilot research,
-- and field visits to existing D1 parties / vehicles / cylinders (0008_unified_hsr_schema.sql).

PRAGMA foreign_keys = ON;

-- 1. Haryana / NCR Land & Controlled Area Siting Audit Rules
CREATE TABLE IF NOT EXISTS pilot_land_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  district TEXT NOT NULL,
  block_or_village TEXT NOT NULL,
  ca_status_nov2026 TEXT NOT NULL,
  no_clu_eligible TEXT NOT NULL,
  scheduled_road_buffer TEXT,
  hwra_block_category TEXT,
  discom_utility TEXT,
  max_load_no_dt_kw INTEGER,
  verification_source TEXT,
  safe_siting_verdict TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(district, block_or_village)
);

-- 2. Audited Pilot Land & Shed Targets (List A Rural Outside-CA & List B Inside-CA / Auctions)
CREATE TABLE IF NOT EXISTS pilot_properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_type TEXT NOT NULL,
  prop_id TEXT NOT NULL UNIQUE,
  location_village TEXT NOT NULL,
  portal_or_offline TEXT,
  listing_date TEXT,
  plot_area_sqft TEXT,
  shed_sqft TEXT,
  monthly_rent_or_reserve_inr TEXT,
  power_water_status TEXT,
  peso_33x33_score_10 TEXT,
  contact_name_phone TEXT,
  dtp_check_status TEXT,
  verification_notes_action TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. Offline Rural Property Sourcing Directory (DTP, BDPOs, Tehsildars, Oil Mills, Kantas)
CREATE TABLE IF NOT EXISTS pilot_offline_directory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  office_or_firm TEXT NOT NULL,
  block_district TEXT NOT NULL,
  verified_phone TEXT,
  email_or_address TEXT,
  target_ask TEXT,
  visit_date TEXT,
  lead_obtained TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(category, office_or_firm)
);

-- 4. Verified Regional PESO Competitors & Mystery-Call Intelligence (#1 - #17)
CREATE TABLE IF NOT EXISTS pilot_competitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station_name TEXT NOT NULL UNIQUE,
  peso_license_no TEXT,
  expiry_date TEXT,
  khasra_address TEXT,
  dist_dharuhera_km TEXT,
  jumbo_truck_capable TEXT,
  car_price_inr TEXT,
  truck_bus_price_inr TEXT,
  review_complaints TEXT,
  mystery_call_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. Pilot Commercial Fleet Leads (136 Verified Leads Across 7 NCR/NH-48 Clusters)
CREATE TABLE IF NOT EXISTS pilot_fleet_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id TEXT NOT NULL UNIQUE,
  cluster TEXT NOT NULL,
  company_name TEXT NOT NULL,
  verified_phone TEXT,
  owner_handler TEXT,
  fleet_type TEXT,
  call_date_status TEXT,
  total_trucks_buses INTEGER,
  est_cng_vehicles_cyl INTEGER,
  current_station_rate_inr TEXT,
  next_due_month TEXT,
  pilot_action_callback TEXT,
  category TEXT,
  exact_location TEXT,
  cng_vehicles_count INTEGER,
  party_id TEXT REFERENCES parties(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pilot_fleet_cluster ON pilot_fleet_leads(cluster);
CREATE INDEX IF NOT EXISTS idx_pilot_fleet_party ON pilot_fleet_leads(party_id);

-- 6. Field Visit Log Linking Aggregator Outreach to Fleet Owners
CREATE TABLE IF NOT EXISTS field_fleet_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id TEXT REFERENCES pilot_fleet_leads(lead_id) ON DELETE SET NULL,
  party_id TEXT REFERENCES parties(id) ON DELETE SET NULL,
  total_fleet_vehicles INTEGER,
  cng_vehicles_count INTEGER,
  visited_by TEXT,
  visit_date TEXT NOT NULL DEFAULT (date('now', '+330 minutes')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_field_visits_lead ON field_fleet_visits(lead_id, visit_date);

-- 7. Additive Column Extensions on Existing Asset Tables for 3-Level Excel Intake
-- Track jumbo truck/bus cylinder lengths (>= 1,800 mm) and vehicle RC registration dates separately.
ALTER TABLE cylinders ADD COLUMN cylinder_length_mm REAL CHECK (cylinder_length_mm IS NULL OR cylinder_length_mm > 0);
ALTER TABLE vehicles ADD COLUMN rc_reg_date TEXT;
ALTER TABLE retest_reminders ADD COLUMN cylinder_id TEXT;
