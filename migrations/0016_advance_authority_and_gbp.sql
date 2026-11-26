-- Migration: 0016_advance_authority_and_gbp.sql
-- Purpose:
-- 1. Make vehicle_categories.advance_paise the single authoritative advance per cylinder count (CYL_01..CYL_06).
-- 2. Add Google Business Profile (pending-safe -> active) and Grievance Officer columns to business_settings.
-- 3. Remove legacy "Bay" wording from promo banner copy while keeping historical bookings untouched.

PRAGMA foreign_keys = ON;

ALTER TABLE business_settings ADD COLUMN google_place_id TEXT DEFAULT NULL;
ALTER TABLE business_settings ADD COLUMN google_maps_url TEXT DEFAULT NULL;
ALTER TABLE business_settings ADD COLUMN google_review_url TEXT DEFAULT NULL;
ALTER TABLE business_settings ADD COLUMN facility_street TEXT DEFAULT NULL;
ALTER TABLE business_settings ADD COLUMN facility_pincode TEXT DEFAULT '123401';
ALTER TABLE business_settings ADD COLUMN geo_latitude REAL DEFAULT 28.1920;
ALTER TABLE business_settings ADD COLUMN geo_longitude REAL DEFAULT 76.6180;
ALTER TABLE business_settings ADD COLUMN grievance_officer_name TEXT DEFAULT 'Deepak Ola';
ALTER TABLE business_settings ADD COLUMN grievance_officer_email TEXT DEFAULT 'contact@hsrgreenenergy.com';
ALTER TABLE business_settings ADD COLUMN grievance_officer_phone TEXT DEFAULT '+919910055355';

-- Migrate CYL_01..CYL_06 rows with NULL advance_paise to inherit the configured advance once cleanly,
-- eliminating runtime competition between business_settings.flat_advance_paise and category rows.
-- Categories 7-12 intentionally remain NULL (online self-service blocked; routed to fleet coordinator).
UPDATE vehicle_categories
SET advance_paise = (
  SELECT COALESCE(flat_advance_paise, 50000)
  FROM business_settings
  WHERE id = 1
),
updated_at = datetime('now')
WHERE code IN ('CYL_01', 'CYL_02', 'CYL_03', 'CYL_04', 'CYL_05', 'CYL_06')
  AND advance_paise IS NULL;

-- Replace customer-facing "Bay" jargon left by migration 0012 in promo banner text.
UPDATE business_settings
SET promo_banner_text = REPLACE(promo_banner_text, 'Express Bay', 'Express Slot'),
    updated_at = datetime('now')
WHERE id = 1 AND promo_banner_text LIKE '%Express Bay%';
