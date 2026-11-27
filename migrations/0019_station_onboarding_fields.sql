-- Migration: 0019_station_onboarding_fields.sql
-- Strictly additive migration for truthful field-visit station onboarding
-- and aggregate union/fleet demand surveys.
-- Note: Do NOT include BEGIN TRANSACTION or COMMIT (D1 wraps migrations automatically).

PRAGMA foreign_keys = ON;

-- 1. Station onboarding clarity, pricing display mode, consent, and verification fields
ALTER TABLE stations ADD COLUMN pricing_display_mode TEXT NOT NULL DEFAULT 'FIXED'
    CHECK (pricing_display_mode IN ('FIXED', 'CALL_FOR_PRICE'));
ALTER TABLE stations ADD COLUMN booking_consent TEXT NOT NULL DEFAULT 'LISTED_ONLY'
    CHECK (booking_consent IN ('LISTED_ONLY', 'BOOKING_ENABLED'));
ALTER TABLE stations ADD COLUMN google_maps_url TEXT DEFAULT NULL;
ALTER TABLE stations ADD COLUMN operating_hours_notes TEXT DEFAULT NULL;
ALTER TABLE stations ADD COLUMN verification_notes TEXT DEFAULT NULL;
ALTER TABLE stations ADD COLUMN peso_verified INTEGER NOT NULL DEFAULT 0
    CHECK (peso_verified IN (0, 1));
ALTER TABLE stations ADD COLUMN daily_peso_cap_confirmed INTEGER NOT NULL DEFAULT 0
    CHECK (daily_peso_cap_confirmed IN (0, 1));

-- 2. Aggregate truck union / fleet demand survey columns on field_fleet_visits
ALTER TABLE field_fleet_visits ADD COLUMN survey_mode TEXT NOT NULL DEFAULT 'VEHICLE_VISIT'
    CHECK (survey_mode IN ('VEHICLE_VISIT', 'AGGREGATE_SURVEY'));
ALTER TABLE field_fleet_visits ADD COLUMN union_or_company_name TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN area_town TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN contact_person TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN contact_phone TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN whatsapp_phone TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN due_in_30_days INTEGER DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN due_in_60_days INTEGER DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN due_in_90_days INTEGER DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN current_testing_centre TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN typical_price_paid_inr INTEGER DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN avg_wait_downtime TEXT DEFAULT NULL;
ALTER TABLE field_fleet_visits ADD COLUMN online_booking_interest TEXT DEFAULT NULL;
