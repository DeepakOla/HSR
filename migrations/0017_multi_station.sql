-- Migration: 0017_multi_station.sql
-- Non-breaking extension for multi-station PESO CNG hydrotesting marketplace,
-- fixed weekday slot quotas, decoupled marketplace reservations (station_bookings),
-- separate platform fee ledger, platform governance settings, and verified reviews.

PRAGMA foreign_keys = ON;

-- ============================================================================
-- 1. STATIONS REGISTRY (HSR Own Station + Onboarded PESO Partners)
-- ============================================================================
CREATE TABLE IF NOT EXISTS stations (
    id TEXT PRIMARY KEY,                            -- Slug: 'hsr-primary', 'axn-dharuhera', 'vsm-bilaspur'
    name TEXT NOT NULL,
    legal_entity_name TEXT,
    peso_license_no TEXT UNIQUE,                    -- e.g. 'A/G/NC/HN/GCT/48'
    peso_station_code TEXT,                         -- e.g. 'G152413'
    peso_valid_until TEXT,                          -- ISO YYYY-MM-DD (bookings blocked if NULL or < today IST)
    gstin TEXT,
    msme_udyam_no TEXT,
    state TEXT NOT NULL DEFAULT 'Haryana',
    district TEXT NOT NULL,
    city_or_hub TEXT NOT NULL,
    address_line TEXT NOT NULL,
    pincode TEXT,
    latitude REAL,
    longitude REAL,
    contact_name TEXT,
    contact_phone_e164 TEXT,
    whatsapp_phone_e164 TEXT,
    -- Capability & PESO daily cap
    supports_cars INTEGER NOT NULL DEFAULT 1 CHECK (supports_cars IN (0, 1)),
    supports_heavy_trucks_buses INTEGER NOT NULL DEFAULT 0 CHECK (supports_heavy_trucks_buses IN (0, 1)),
    max_cylinder_length_mm INTEGER,                 -- >= 1800 mm needed for jumbo truck/bus cylinders
    daily_peso_cap_cylinders INTEGER NOT NULL DEFAULT 25 CHECK (daily_peso_cap_cylinders > 0),
    -- Independent station gate tariff (NEVER floored or parity-locked across partners) vs HSR platform fee
    car_station_tariff_inr INTEGER NOT NULL DEFAULT 1800 CHECK (car_station_tariff_inr >= 0),
    truck_station_tariff_per_cyl_inr INTEGER CHECK (truck_station_tariff_per_cyl_inr IS NULL OR truck_station_tariff_per_cyl_inr >= 0),
    fee_model TEXT NOT NULL DEFAULT 'CUSTOMER_PLATFORM_FEE'
        CHECK (fee_model IN ('CUSTOMER_PLATFORM_FEE', 'WHOLESALE_SPREAD', 'SAAS_SUBSCRIPTION')),
    default_car_platform_fee_inr INTEGER NOT NULL DEFAULT 199 CHECK (default_car_platform_fee_inr >= 0),
    default_truck_platform_fee_per_cyl_inr INTEGER NOT NULL DEFAULT 150 CHECK (default_truck_platform_fee_per_cyl_inr >= 0),
    default_truck_flat_platform_fee_inr INTEGER NOT NULL DEFAULT 499 CHECK (default_truck_flat_platform_fee_inr >= 0),
    -- Consumer Protection E-Commerce Rules disclosure & widget controls
    is_sponsored INTEGER NOT NULL DEFAULT 0 CHECK (is_sponsored IN (0, 1)),
    embed_allowed_origins TEXT,                     -- Comma-separated allowed embed origins
    onboarding_status TEXT NOT NULL DEFAULT 'DRAFT'
        CHECK (onboarding_status IN ('DRAFT', 'LISTED_UNCLAIMED', 'PARTNER_ACTIVE', 'PAUSED', 'SUSPENDED')),
    is_owned_by_hsr INTEGER NOT NULL DEFAULT 0 CHECK (is_owned_by_hsr IN (0, 1)),
    avg_rating REAL NOT NULL DEFAULT 0.0,
    review_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed default HSR flagship station in DRAFT until own PESO license & site are active
INSERT OR IGNORE INTO stations (
    id, name, legal_entity_name, state, district, city_or_hub, address_line, pincode,
    supports_cars, supports_heavy_trucks_buses, onboarding_status, is_owned_by_hsr
) VALUES (
    'hsr-primary',
    'HSR CNG Hydrotesting (Flagship — Pre-Launch)',
    'HSR Green Energy',
    'Haryana',
    'Rewari',
    'Rewari-Pataudi Corridor',
    'Khol / Rewari Corridor, Haryana 123401',
    '123401',
    1,
    1,
    'DRAFT',
    1
);

-- ============================================================================
-- 2. PLATFORM SETTINGS (Singleton Admin Governance & Legal Guardrails)
-- ============================================================================
CREATE TABLE IF NOT EXISTS platform_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    booking_enabled INTEGER NOT NULL DEFAULT 1 CHECK (booking_enabled IN (0, 1)),
    car_platform_fee_min_inr INTEGER NOT NULL DEFAULT 99 CHECK (car_platform_fee_min_inr >= 0),
    car_platform_fee_max_inr INTEGER NOT NULL DEFAULT 199 CHECK (car_platform_fee_max_inr >= car_platform_fee_min_inr),
    truck_flat_fee_inr INTEGER NOT NULL DEFAULT 499 CHECK (truck_flat_fee_inr >= 0),
    truck_noshow_station_share_inr INTEGER NOT NULL DEFAULT 250 CHECK (truck_noshow_station_share_inr >= 0),
    pending_slot_expiry_minutes INTEGER NOT NULL DEFAULT 15 CHECK (pending_slot_expiry_minutes BETWEEN 5 AND 120),
    gst_enabled INTEGER NOT NULL DEFAULT 0 CHECK (gst_enabled IN (0, 1)),
    gst_rate_bps INTEGER NOT NULL DEFAULT 1800 CHECK (gst_rate_bps IN (0, 1800)),
    grievance_officer_name TEXT NOT NULL DEFAULT 'Deepak Ola',
    grievance_officer_email TEXT NOT NULL DEFAULT 'contact@hsrgreenenergy.com',
    grievance_officer_phone TEXT NOT NULL DEFAULT '+919910055355',
    nch_partner_status TEXT NOT NULL DEFAULT 'Convergence registration pending launch',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO platform_settings (id) VALUES (1);

-- ============================================================================
-- 3. STATION STAFF ACCESS (Multi-Tenant Scoping for /staff/*)
-- ============================================================================
CREATE TABLE IF NOT EXISTS station_staff_access (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    user_identifier TEXT NOT NULL,                  -- Lowercase email or E.164 phone
    role TEXT NOT NULL DEFAULT 'STATION_OPERATOR'
        CHECK (role IN ('SUPER_ADMIN', 'STATION_OWNER', 'STATION_OPERATOR')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (station_id, user_identifier)
);

-- ============================================================================
-- 4. FIXED WEEKDAY SLOT QUOTAS & RACE-SAFE RESERVATION COUNTERS
--    day_of_week matches SQLite strftime('%w'): 0=Sun, 1=Mon, ..., 6=Sat
--    Sat(6)/Sun(0) absent or is_enabled=0 disables weekend bookings by default.
-- ============================================================================
CREATE TABLE IF NOT EXISTS station_weekday_quotas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
    slot_code TEXT NOT NULL,                        -- e.g. 'AM_0800_TRUCK', 'AM_1100_CAR', 'PM_1400_CAR'
    slot_start_time TEXT NOT NULL,                  -- '08:00' (IST)
    slot_end_time TEXT NOT NULL,                    -- '11:00' (IST)
    vehicle_class TEXT NOT NULL DEFAULT 'CAR'
        CHECK (vehicle_class IN ('CAR', 'TRUCK_BUS', 'ANY')),
    max_vehicles INTEGER NOT NULL DEFAULT 1 CHECK (max_vehicles >= 0),
    max_cylinders INTEGER NOT NULL DEFAULT 1 CHECK (max_cylinders >= 0),
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (station_id, day_of_week, slot_code)
);

CREATE TABLE IF NOT EXISTS station_date_overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    slot_date TEXT NOT NULL,                        -- ISO YYYY-MM-DD
    slot_code TEXT NOT NULL DEFAULT '__ALL__',      -- '__ALL__' or specific slot_code
    is_closed INTEGER NOT NULL DEFAULT 1 CHECK (is_closed IN (0, 1)),
    override_max_vehicles INTEGER CHECK (override_max_vehicles IS NULL OR override_max_vehicles >= 0),
    override_max_cylinders INTEGER CHECK (override_max_cylinders IS NULL OR override_max_cylinders >= 0),
    reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (station_id, slot_date, slot_code)
);

CREATE TABLE IF NOT EXISTS station_slot_allocations (
    station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    slot_date TEXT NOT NULL,                        -- ISO YYYY-MM-DD
    slot_code TEXT NOT NULL,
    booked_vehicles INTEGER NOT NULL DEFAULT 0 CHECK (booked_vehicles >= 0),
    booked_cylinders INTEGER NOT NULL DEFAULT 0 CHECK (booked_cylinders >= 0),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (station_id, slot_date, slot_code)
);

-- ============================================================================
-- 5. DECOUPLED MULTI-STATION BOOKINGS TABLE (Zero Conflict with bookings 0001/0005)
--    Keeps HSR's 20-min bay engine & triggers 100% isolated from partner weekday slots.
-- ============================================================================
CREATE TABLE IF NOT EXISTS station_bookings (
    id TEXT PRIMARY KEY,                            -- e.g. 'sb_...'
    station_id TEXT NOT NULL REFERENCES stations(id),
    slot_date TEXT NOT NULL,                        -- ISO YYYY-MM-DD
    slot_code TEXT NOT NULL,
    vehicle_registration TEXT NOT NULL,
    vehicle_class TEXT NOT NULL CHECK (vehicle_class IN ('CAR', 'TRUCK_BUS')),
    booked_cylinder_count INTEGER NOT NULL CHECK (booked_cylinder_count BETWEEN 1 AND 12),
    customer_name TEXT,
    customer_mobile TEXT,
    station_payable_inr INTEGER NOT NULL CHECK (station_payable_inr >= 0),
    platform_fee_inr INTEGER NOT NULL CHECK (platform_fee_inr >= 0),
    booking_source TEXT NOT NULL DEFAULT 'DIRECT_WEB'
        CHECK (booking_source IN ('DIRECT_WEB', 'EMBED_WIDGET', 'FLEET_DESK')),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'EXPIRED')),
    cancel_token_hash TEXT,
    whatsapp_confirmed_at TEXT,
    cancellation_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 6. SAFE NON-BREAKING EXTENSIONS TO EXISTING bookings & retest_reminders
--    Note: slot_date & booked_cylinder_count already exist on bookings (from 0008),
--    so only missing columns are added here.
-- ============================================================================
ALTER TABLE bookings ADD COLUMN station_id TEXT DEFAULT NULL REFERENCES stations(id);
ALTER TABLE bookings ADD COLUMN whatsapp_confirmed_at TEXT DEFAULT NULL;

UPDATE bookings SET station_id = 'hsr-primary' WHERE station_id IS NULL;

ALTER TABLE retest_reminders ADD COLUMN preferred_station_id TEXT DEFAULT NULL REFERENCES stations(id);
UPDATE retest_reminders SET preferred_station_id = 'hsr-primary' WHERE preferred_station_id IS NULL;

-- ============================================================================
-- 7. SEPARATE PLATFORM FEE LEDGER (Isolates HSR fee from station gate tariff)
-- ============================================================================
CREATE TABLE IF NOT EXISTS booking_platform_fees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL UNIQUE,                -- Store station_bookings.id OR CAST(bookings.id AS TEXT)
    station_id TEXT NOT NULL REFERENCES stations(id),
    fee_type TEXT NOT NULL DEFAULT 'PLATFORM_CONVENIENCE_FEE'
        CHECK (fee_type IN ('PLATFORM_CONVENIENCE_FEE', 'FLEET_COORDINATION_FEE', 'WHOLESALE_SPREAD')),
    gross_fee_inr INTEGER NOT NULL CHECK (gross_fee_inr >= 0),
    taxable_value_paise INTEGER NOT NULL CHECK (taxable_value_paise >= 0),
    cgst_paise INTEGER NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
    sgst_paise INTEGER NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
    igst_paise INTEGER NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
    gst_rate_bps INTEGER NOT NULL DEFAULT 0,        -- Synced from platform_settings (0 or 1800)
    sac_code TEXT NOT NULL DEFAULT '998599',
    payment_status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (payment_status IN ('PENDING', 'PAID', 'REFUNDED', 'WAIVED', 'FAILED')),
    payment_channel TEXT,
    payment_ref TEXT,
    platform_invoice_no TEXT UNIQUE,
    paid_at TEXT,
    refunded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 8. VERIFIED STATION REVIEWS (1 verified review per completed booking_id)
-- ============================================================================
CREATE TABLE IF NOT EXISTS station_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
    booking_id TEXT NOT NULL UNIQUE,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    turnaround_minutes INTEGER CHECK (turnaround_minutes IS NULL OR turnaround_minutes > 0),
    price_matched_quote INTEGER CHECK (price_matched_quote IN (0, 1)),
    review_text TEXT,
    verified_via TEXT NOT NULL DEFAULT 'BOOKING_OTP'
        CHECK (verified_via IN ('BOOKING_OTP', 'VAHAN_CERT_UPLOAD', 'ADMIN_VERIFIED')),
    is_published INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 9. INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_stations_search
    ON stations(onboarding_status, state, district, supports_heavy_trucks_buses);

CREATE INDEX IF NOT EXISTS idx_stations_active_geo
    ON stations(latitude, longitude) WHERE onboarding_status = 'PARTNER_ACTIVE';

CREATE INDEX IF NOT EXISTS idx_station_staff_user
    ON station_staff_access(user_identifier, is_active);

CREATE INDEX IF NOT EXISTS idx_weekday_quotas_lookup
    ON station_weekday_quotas(station_id, day_of_week, is_enabled);

CREATE INDEX IF NOT EXISTS idx_date_overrides_lookup
    ON station_date_overrides(station_id, slot_date, slot_code);

CREATE INDEX IF NOT EXISTS idx_station_bookings_lookup
    ON station_bookings(station_id, slot_date, slot_code, status);

CREATE INDEX IF NOT EXISTS idx_station_bookings_pending_expiry
    ON station_bookings(status, created_at) WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_bookings_station_id
    ON bookings(station_id, service_date);

CREATE INDEX IF NOT EXISTS idx_platform_fees_station_status
    ON booking_platform_fees(station_id, payment_status, created_at);

CREATE INDEX IF NOT EXISTS idx_station_reviews_published
    ON station_reviews(station_id, is_published, created_at);
