---
trigger: always_on
description: "Architecture, Cloudflare D1, and Indian legal guardrails for DeepakOla/HSR multi-station CNG hydrotesting platform."
---

# HSR Platform Engineering & Legal Guardrails

## 1. Scope

Read AGENTS.md, docs/HSR_CONTRACT.md and the relevant route, schema, caller and tests first. This HSR baseline takes priority over generic examples in every specialist skill. Use Node 24 and the lockfile. Use synthetic local data only. No live submissions, production changes, remote D1, secret edits or merging main. Codex leaves browser testing to Antigravity and CI.

## 2. Cloudflare D1 & Runtime Compatibility Rules
- Project uses the **cf 1.2.0** (`cloudflare.config.ts`), **Astro `^7.5.2`**, and **`@astrojs/cloudflare` `^15.0.0`** (`cloudflare:workers` fallback).
- Use `getDb()` (`src/lib/db.ts`) / `getRuntimeEnv(locals)` (`src/lib/runtime-env.ts`).
- Respect `trailingSlash: 'always'` (`astro.config.mjs`).
- Keep `observability.logs.invocationLogs: false` in `cloudflare.config.ts`.
- NEVER drop, rename, or break existing tables or columns from migrations `0001`–`0039`.
- Keep `hsr-primary` strictly `DRAFT / LISTED_ONLY` (also enforced by SQLite triggers in `0039_customer_sessions.sql`).
- NEVER put `BEGIN TRANSACTION` or `COMMIT` inside D1 migration files (D1 wraps migrations automatically).
- Keep HSR single-station 20-min bay reservations (`bookings` + `bookings_capacity_guard`) intact; store multi-station schedule-based reservations in `station_bookings`.
- Every `ALTER TABLE ... ADD COLUMN ... REFERENCES` MUST use `DEFAULT NULL`. Never re-add existing columns such as `bookings.slot_date` or `bookings.booked_cylinder_count`.
- Always isolate quota reservations inside atomic `db.batch()` statements and verify `meta.changes === 1`.

## 3. Hard Legal Guardrails (India — Do NOT Implement Violating Features)
- NO global minimum station price floor or price-parity enforcement (Competition Act, 2002 Sec 3). Each station owns its own `car_station_tariff_inr` and `truck_station_tariff_per_cyl_inr`.
- SEPARATE payment model by default: HSR collects ONLY `platform_fee_inr` online; `station_payable_inr` is paid directly at the station gate.
- Pre-checkout MUST display: station legal name, PESO license no., GSTIN/MSME (if available), gate tariff, separate HSR platform fee, cancellation/no-show & reciprocal station-cancellation refund terms, and grievance officer contact.
- NO bundled unrelated fees, NO dark-pattern pre-checked add-ons, NO unverified reviews, NO prior-price strikethrough manipulation, explicit `"Sponsored"` badge when `is_sponsored = 1`, and NO bookings allowed when `peso_valid_until < current_date` or `onboarding_status != 'PARTNER_ACTIVE'`.

## 4. Release checks for every HSR skill

- Keep 1–8 online, 9–12 assisted and larger quantities with HSR Desk. Fleet means multiple vehicles. Snapshot the GST-inclusive amount once. Distinguish payment submission from verification and normalize expiry in UTC.
- Apply OWASP access control at each handler. Check method, origin, session revocation, role and row ownership. Bind values, allowlist identifiers, bound request and upload sizes, and recheck quotas and state inside writes. Test rejection, retry and concurrency.
- Use signed webhooks and verified identity only. Never log credentials, OTPs, UTRs, booking tokens or personal details. Keep preview D1/R2 separate, outbound delivery off, production on the custom domain and static assets public-safe.
- Follow DESIGN.md for WCAG 2.2 AA, EN/HI and both themes. Meet 4.5:1 normal text and 3:1 large text and meaningful control boundaries. Exercise keyboard focus, names, zoom and error recovery.
- Run `node scripts/check-repo-hygiene.mjs` and `npm run verify:quiet`. Verify Worker changes with the installed cf CLI and dry-run only. Use docs/HSR_QA_HANDOFF.md for the exact Git handoff.
