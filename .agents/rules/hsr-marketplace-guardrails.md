---
trigger: always_on
description: "Architecture, Cloudflare D1, and Indian legal guardrails for DeepakOla/HSR multi-station CNG hydrotesting platform."
---

# HSR Platform Engineering & Legal Guardrails

## 1. Read-First Mandate
- NEVER write SQL migrations, API routes, or UI files before inspecting the existing repo:
  1. Read `package.json`, `cloudflare.config.ts`, `astro.config.mjs`, and `DESIGN.md`.
  2. Read all existing files in `migrations/` (especially `0001_init.sql`, `0007_retest_reminders.sql`, `0008_unified_hsr_schema.sql`, `0024_marketplace_capacity_workflow.sql`, `0036_*`, and the latest migration `0039_customer_sessions.sql`).
  3. Read `src/pages/api/admin/`, `src/pages/api/booking/`, `src/pages/api/public/due-date-lookup.ts`, and `src/lib/auth.ts`.

## 2. Cloudflare D1 & Runtime Compatibility Rules
- Project uses the **`cf` CLI `^1.2.0`** (`cloudflare.config.ts`, NO `wrangler.jsonc`), **Astro `^7.5.2`**, and **`@astrojs/cloudflare` `^15.0.0`** (`cloudflare:workers` fallback).
- Use `getDb()` (`src/lib/db.ts`) / `getRuntimeEnv(locals)` (`src/lib/runtime-env.ts`).
- Respect `trailingSlash: 'always'` (`astro.config.mjs`).
- Keep `observability.logs.invocationLogs: false` in `cloudflare.config.ts`.
- NEVER drop, rename, or break existing tables or columns from migrations `0001`–`0039`.
- Keep `hsr-primary` strictly `DRAFT / LISTED_ONLY` (also enforced by SQLite triggers in `0039_customer_sessions.sql`).
- NEVER put `BEGIN TRANSACTION` or `COMMIT` inside D1 migration files (D1 wraps migrations automatically).
- Keep HSR single-station 20-min bay reservations (`bookings` + `bookings_capacity_guard`) intact; store multi-station weekday-quota reservations in `station_bookings`.
- Every `ALTER TABLE ... ADD COLUMN ... REFERENCES` MUST use `DEFAULT NULL`. Never re-add existing columns such as `bookings.slot_date` or `bookings.booked_cylinder_count`.
- Always isolate quota reservations inside atomic `db.batch()` statements and verify `meta.changes === 1`.

## 3. Hard Legal Guardrails (India — Do NOT Implement Violating Features)
- NO global minimum station price floor or price-parity enforcement (Competition Act, 2002 Sec 3). Each station owns its own `car_station_tariff_inr` and `truck_station_tariff_per_cyl_inr`.
- SEPARATE payment model by default: HSR collects ONLY `platform_fee_inr` online; `station_payable_inr` is paid directly at the station gate (avoids GST Sec 52 TCS by default).
- Pre-checkout MUST display: station legal name, PESO license no., GSTIN/MSME (if available), gate tariff, separate HSR platform fee, cancellation/no-show & reciprocal station-cancellation refund terms, and grievance officer contact (Consumer Protection E-Commerce Amendment Rules 2026, G.S.R. 789(E), effective Jan 1, 2027).
- NO bundled unrelated fees, NO dark-pattern pre-checked add-ons, NO unverified reviews, NO prior-price strikethrough manipulation, explicit `"Sponsored"` badge when `is_sponsored = 1`, and NO bookings allowed when `peso_valid_until < current_date` or `onboarding_status != 'PARTNER_ACTIVE'`.
