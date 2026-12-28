> **Historical reference.** Superseded for operations, launch status and setup. Follow the [current setup](../README.md), [product contract](../docs/HSR_CONTRACT.md) and [design system](../DESIGN.md). Verify the deployed release separately.

# Current Status

Updated: 2026-12-13

## Marketplace V2

- **Phase 0:** Architecture audit completed. The corrected owner decision is preallocated HSR quota as the initial partner model.
- **Phase 1:** Implemented on `marketplace-v2/phase-1-capacity-workflow` (not merged to `main`). Marketplace capacity uses `station_weekday_quotas`, `station_date_overrides`, and `station_slot_allocations`, extended by additive migration `0024_marketplace_capacity_workflow.sql`.
- **Phase A — Milestone A1 (Complete on feature branch):**
  - Additive migration `0025_refund_pending_and_truck_quotas.sql` adds `'REFUND_PENDING'` to `booking_platform_fees.payment_status`, reconciles any cancelled `REFUND_PENDING` station bookings whose fee was still marked `PAID`, and widens seeded `AM_0800_TRUCK` slot templates to `max_cylinders = 12` for heavy-vehicle stations.
  - **Cylinder & Capacity Contracts:** Public web/embed self-service (`DIRECT_WEB`, `EMBED_WIDGET`) enforces `1–8` cylinders without silently rewriting `9–12` entries (explicitly routing `9–12` requests to HSR Desk for one vehicle, reserving fleet intake for multiple vehicles); `FLEET_DESK`, `HSR_PHONE`, `WALK_IN`, `DIRECT_STATION_PHONE`, and Fleet Multi-Vehicle Intake support `1–12` cylinders when capacity permits. Slot lookups pass `cylinderCount` and filter by `remainingCylinders`.
  - **Fee & Refund Integrity:** Hardcoded fallback fee defaults (`?? 499`, `?? 99`, `?? 199`) in runtime code are replaced with `?? 0` when unconfigured (while keeping admin-saved DB values intact). Paid bookings validate UPI VPA configuration before writing `station_bookings` or consuming quota. Customer cancellations and partner declines move `PAID` platform fees cleanly to `REFUND_PENDING` (never premature `REFUNDED`).
  - **Staff & Station Operations:** `/api/staff/payments/` resolves `station_bookings` via `bookingId` or `bookingCode` while preserving legacy `bookings` / `booking_groups` settlement, and blocks payment verification (`409 PAYMENT_STATE_IMMUTABLE`) on `NO_SHOW`, `REFUND_PENDING`, or `REFUNDED`. `/admin/stations/` fixes `setAsDefault`, and `/admin/reception/` permits `WALK_IN` and `DIRECT_STATION_PHONE` offline intake even when HSR weekday slots are absent or closed (with `daily_peso_cap_cylinders` enforced when confirmed).
- **Phase A — Milestone A2 (Complete on feature branch):**
  - `BookingBottomSheet.tsx` and `/book/[station]/` enforce full G.S.R. 789(E) disclosures (unchecked consent checkbox, legal entity, PESO license & expiry, GSTIN/Udyam, gate tariff vs HSR fee, grievance officer & legal links), dynamic fee/no-show terms (omitting any ₹250 text when `platformFeeInr === 0`), post-booking UPI QR + UTR/screenshot submission, and live `/booking-status/[token]/` tracking.
  - Additive migration `0026_station_booking_tracking_and_evidence.sql` adds `status_token_hash`, `payment_utr_normalized`, `payment_submitted_at`, and `station_payment_evidence`; `submit-evidence.ts`, `upload-evidence.ts`, `status/[bookingCode].ts` (zero PII), `booking-status/[token].astro`, `manual-bookings.ts`, and `cron-multiplexer.ts` (evidence-submitted expiry immunity) support `sb_...` bookings. `hsr-primary` remains `DRAFT`.
- **Phase A — Milestone A3 (A3-A, A3-B1, A3-B2 — Complete on feature branch):**
  - **A3-A**: `d1-mock.ts` snapshot caching, clean root URLs (`/`, `/stations/`, `/cng/cylinder-test/`, legal pages), `hsr_lang` Hinglish cookie, E2E stability.
  - **A3-B1**: Custom inline SVG cylinder logo, top bar with Fuse.js search, 2-col hero + 2-line quick strip, redesigned login & due-date check, visible 5-step & 4-compliance blog tiles, migration `0027` (`hsr-primary` remains `DRAFT`).
  - **A3-B2**: Centralized `--hsr-*` tokens in `src/styles/design-tokens.css`, `align-items: start` on all multi-column grids, Rural-First + SEO `StationFinder.tsx` (GPS, town pills, collapsed 6-corridor filter drawer, progressive 3-line cards, crawlable `/stations/<slug>/` links, `BookingBottomSheet.tsx` reuse), `search-cng.ts` tokenized `q` + `area` fix, `directory.ts` unified onto `stations`, Admin `0023` fields + `station_price_reports` moderation + closed-tile display toggles (`0028_station_tile_display_config.sql`), and `.github/copilot-instructions.md`.
- **Phase A — Milestone A4 (Pre-Launch Security, Data Integrity, WhatsApp Hardening & CI Readiness Gate — Complete on feature branch):**
  - **Migration `0029_a4_security_governance_and_vehicle_link.sql`**: Adds D1 lockout columns (`failed_login_attempts`, `locked_until`) on `staff_users`, relational `station_bookings.vehicle_id` FK (`INTEGER DEFAULT NULL REFERENCES vehicles(id) ON DELETE SET NULL`), `whatsapp_webhook_dedup` bounded deduplication table, `stations` DB governance triggers preventing `BOOKING_ENABLED` on `DRAFT` / `LISTED_UNCLAIMED`, and `BEFORE UPDATE`/`BEFORE DELETE` append-only immutability triggers on `audit_logs`. `hsr-primary` remains `DRAFT`.
  - **Auth & Lockout (`A4.1`)**: `getSessionSecret()` removes `ACCESS_AUDIENCE` fallback and fails closed in production when `SESSION_SECRET` is missing; `6+` digit numeric PIN / `8+` character password policy enforced on all creation/update endpoints; D1-backed 5-failure / 15-minute lockout keyed on `staff_users.id` with generic `401 INVALID_CREDENTIALS` responses.
  - **PII Masking & Headers (`A4.2`, `A4.6`)**: `due-date-lookup.ts` masks vehicle registrations across all unauthenticated mobile lookup sources (`HR26••••1234`), removes `cylinderSerial`, and emits `Cache-Control: no-store`; `/booking-status/[token]/` enforces `Cache-Control: no-store`, `X-Robots-Tag: noindex`, and `Referrer-Policy: no-referrer`; API responses default to `no-store` except successful GET responses on `/api/public/search-cng/` and `/api/public/directory/` (`public, s-maxage=120, stale-while-revalidate=300`).
  - **Certificate Integrity, Governance & Atomic Audits (`A4.3`, `A4.4`)**: `staff/certificates/upload.ts` enforces server-side `cylinder_test_records.test_outcome`, blocks release on condemned/incomplete cylinders, removes auto-generated `PESO-HR-...` fallback cert numbers, computes `+3 years` due date from `tested_at` (IST), links `documents.cylinder_test_record_id` & `station_bookings.vehicle_id`, runs R2 upload + atomic `db.batch()` with R2 delete rollback on batch failure, and writes redacted `audit_logs` atomically across admin/partner/staff/payment/certificate mutations.
  - **WhatsApp Hardening, Dead Code Removal & CI (`A4.5`, `A4.6`)**: Raw-body HMAC-SHA256 `X-Hub-Signature-256` verification, fail-closed `WHATSAPP_VERIFY_TOKEN`/`WHATSAPP_APP_SECRET`/`WHATSAPP_ACCESS_TOKEN` secrets-only reading (never D1 `business_settings`), pinned Graph API `v27.0`, sender-owned `station_bookings` status lookup, message-ID dedup, removal of unused `src/lib/booking-engine-atomic.ts`, strict runtime guards across all E2E specs, and Playwright E2E added to `.github/workflows/ci.yml`.
- **Preallocated / Manual Approval / Inventory Boundaries:** Unchanged (`PREALLOCATED_HSR_QUOTA` default, optional `MANUAL_APPROVAL`, partner-maintained D1 quota/override data, offline `WALK_IN`/`DIRECT_STATION_PHONE` isolated cleanly).

## Remaining Deferred Phases

- **Phases B–D (Deferred beyond Phase A):** Commercial Rules UI, configurable referral accounting, promotions, bank UPI auto-reconciler for `station_bookings`, 4-role station RBAC, payment gateway/CA tax separation, Cloudflare Queues, Telegram bot/Mini App, WhatsApp booking chatbot, and voice AI.


## Milestone A4 Pre-Merge Hardening & Desktop Drawer (Local Feature Branch)
- **Branch**: `marketplace-v2/phase-1-capacity-workflow` (pre-merge local verification; `hsr-primary` remains `DRAFT`, remote D1 and Production are untouched).
- **Pre-Merge Blockers Resolved**:
  1. `src/pages/booking-status/[token].astro` + `src/lib/booking-status.ts`: strict `sha256(token)` match against `status_token_hash` only; raw `booking_code` lookup removed.
  2. `src/pages/api/staff/certificates/upload.ts`: synthetic `PESO_PARTNER` cylinder creation and default `testedAt` fallback removed; genuine `PASS` records matching `booked_cylinder_count` and distinct cylinders required before certificate upload (`COMPLETED`).
  3. `src/lib/auth.ts`, `src/pages/api/auth/staff/login.ts`, `src/pages/api/admin/auth/session.ts`: fail-closed `500` responses when D1 lockout state (`locked_until`, `failed_login_attempts`) cannot be read or updated.
  4. `src/pages/api/public/directory.ts`, `src/pages/api/public/search-cng.ts`: D1 failures return HTTP `503`/`500` with `Cache-Control: no-store` instead of cached empty `200` payloads.
  5. `src/pages/api/webhooks/whatsapp.ts`, `src/lib/zero-cost-messaging.ts`, `src/env.d.ts`: dedup write/DB errors fail closed (`503`) before outbound WhatsApp replies; `WHATSAPP_ACCESS_TOKEN` canonicalized (`META_WA_ACCESS_TOKEN` removed).
  6. `scripts/verify-d1-migrations.mjs` + `.github/workflows/ci.yml`: automated clean (`0001 -> latest`) and upgrade (`0001..0028 -> latest`) local D1 checks with `PRAGMA foreign_key_check`, governance/audit trigger checks, `hsr-primary` `DRAFT` gate, and migration `0030` contact-email checks.
- **Desktop Drawer, Headings & Contact Email**:
  - `src/components/stations/StationFinder.tsx` / `StationFinder.css`: `More Details` opens `#hsr-station-detail-drawer` (`role="dialog" aria-modal="true"`) on viewports `>= 1024px` (preserving inline mobile accordion `< 1024px`, Escape/close focus return, and WCAG AA contrast).
  - Homepage (`src/components/HomePage.astro`) and `/stations/` (`src/pages/stations/index.astro`) heading updated to `"Search Verified CNG Hydrotesting Centres"`.
  - Migration `0030_update_network_contact_email.sql`: updates `business_settings`, `platform_settings`, and `localized_content` records from `contact@hsrgreenenergy.com` to `contact@hsrcng.app`.
- **Verification Scope Distinction**:
  - **Local branch**: verified after final edit via `verify-d1-migrations.mjs`, `vitest`, `typecheck`, `lint`, `build`, `wrangler deploy --dry-run`, and Playwright E2E.
  - **Cloud CI (GitHub Actions)**: pending PR/push on branch.
  - **Production readiness**: pending owner-configured Worker secrets (`SESSION_SECRET`, WhatsApp credentials) and explicit owner approval for remote D1 migrations and `main` deployment.

## Phase B — Milestone B1 (Structured Pricing/GST, Mandatory 1-Hour Slots, Rural UX & Core D1 CRM — Complete on Feature Branch)
- **Branch**: `feat/phase-b1-pricing-slots-crm` (off merged `main`, with `hsr-primary` remaining `DRAFT`).
- **PR #4 Codex Follow-ups**:
  - `src/pages/api/admin/evidence.ts`: Serves marketplace `station_payment_evidence` screenshots for `sb_...` bookings with `assertStationAccess(...)` scoping while preserving legacy `bookings`/`payment_evidence`.
  - `src/components/booking/InlineBooking.tsx`: Removed redundant Step 2 `"Choose Testing Station & Slot in Step 4"` prompt box.
- **Structured Pricing, GST & Partner Moderation (`0031_phase_b1_pricing_slots_and_crm.sql`)**:
  - Per-class structured pricing (`car_base_inr`/`car_gst_mode`/`car_exact_total_inr`, `truck_*`, `bus_*`), `price_visibility` (`CONFIRMED` | `INDICATIVE` | `ON_REQUEST`), and `price_display_mode` (`ROUNDED_100` | `EXACT`) with `1000..5000` validation and automatic 18% GST calculation (`EXCL_GST` -> `Math.round(base * 1.18)`).
  - WCAG AA confidence badges (`✓ Confirmed Price`, `~ Indicative Estimate`, `Confirm on Call`), 1-line price display on closed cards (switching when `Truck / Bus` toggled), full 3-row Car/Truck/Bus + GST breakdown in `More Details` drawer & `/stations/<slug>/`.
  - Partner **"Request Price Update"** workflow (`POST /api/partner/schedule/` -> `station_price_change_requests`) + 1-tap Admin Approve/Reject (`PATCH /api/admin/stations/`) logged atomically in `audit_logs`, plus updated Driver price report (`₹1,000–₹5,000`, `Car / Truck / Bus`).
- **Mandatory 1-Hour Reporting Slots, Check-In & Fee Policy**:
  - Mandatory 1-hour reporting slots (`09:00 AM`–`03:00 PM`, `HR_0900`–`HR_1500` seeders) persisted in `station_bookings.reporting_slot_time` with arrival grace notice across `BookingBottomSheet.tsx` and `/book/[station]/`.
  - Check-In (`ARRIVED` -> `CHECKED_IN` + `checked_in_at`) and `NO_SHOW` actions added in `/partner/` & `/admin/reception/`, working cleanly on ₹0 bookings.
  - Platform fee stays ₹0 by default; `fee_refund_policy` toggle (`FREE_12H_CANCEL` | `NON_REFUNDABLE_NO_SHOW`) dynamically updates checkout disclosures while preserving Owner `STATION_FAULT_REFUND` override capability (`PAID` -> `REFUND_PENDING`).
- **Rural-First UX, iOS Safari Hygiene & Core D1 CRM**:
  - Hero CTA honestly labeled `"Find Hydrotesting Centre"` scrolling smoothly to `#station-finder`; visible mobile top-bar search outside drawer in `SiteHeader.astro`; 3 cascading controls directly under GPS (`State` -> filtered `District / Town` -> `Vehicle` toggle); `Directions` buttons strictly for non-null verified coords; `16px` input font-size, `100dvh`, and `env(safe-area-inset-bottom)`.
  - D1 tables `station_outbound_events`, `enquiries`, append-only `consent_records` (`BEFORE UPDATE`/`DELETE` abort triggers), and `erasure_suppressions`; ref-tagged `HSR-DDMon-XXX` WhatsApp enquiry messages (`sendBeacon` outbound tracking); `/admin/enquiries/` CRM pipeline + Station Demand Leaderboard + DPDP Mobile Erasure; fail-soft redacted Admin alert emails; optional Cloudflare Turnstile verification (`TURNSTILE_SECRET_KEY`/`PUBLIC_TURNSTILE_SITE_KEY`); `observability.issues.enabled = true`.
