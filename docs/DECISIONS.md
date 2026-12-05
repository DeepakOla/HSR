# Architecture Decisions

## 2026-12-02 — Marketplace capacity is preallocated by default

**Decision:** Initial partner booking uses `PREALLOCATED_HSR_QUOTA`, not a per-booking approval queue. A configured weekday quota is HSR's committed allocation, limited independently by vehicle count and cylinder count. A free booking inside that capacity is confirmed immediately; station notifications are informational. Do not change migration 0020's `partner_status` default: the new `partner_commitment_state` records whether capacity was preallocated, live inventory, or individually accepted.

**Capacity boundaries:** HSR quota counters are separate from station-local walk-ins and phone bookings. They do not reserve the partner's entire daily capacity. A confirmed `daily_peso_cap_cylinders` value is an additional cylinder ceiling only. Never interpret it as a vehicle or booking limit, and never assume the legacy default cap is confirmed.

**Modes:** `PREALLOCATED_HSR_QUOTA` is the default. `LIVE_INVENTORY` uses the partner-maintained D1 quota and override records; it is not an external inventory sync. `MANUAL_APPROVAL` is optional, requires an individual partner decision before fee request/confirmation, and is unavailable until an owner configures its response timeout. No universal two-hour timeout is used.

**Atomicity:** New HSR marketplace bookings reserve vehicle and cylinder counters in database triggers in the same D1 write as the booking. Cancellation and expiry release capacity only on a valid state transition. Confirmed bookings are not removed when future quotas are reduced. The legacy `bookings` work-unit engine remains separate and unchanged.

**Payment boundary:** Existing station/platform tariff and payment behavior is left unchanged in Phase 1. This phase does not activate new customer fees, change GST, or integrate a gateway. Payment status is separate from partner commitment. A late verified payment can only confirm after a fresh guarded capacity reservation; otherwise the booking remains expired and is flagged for refund handling in a later phase.

## 2026-12-02 — Marketplace booking state is explicit and auditable

**Decision:** Preserve `station_bookings.status` for existing consumers and add `booking_state`, `partner_commitment_state`, and `payment_state` snapshots. Record booking creation and state changes in `station_booking_events`. Persist the capacity mode, hold deadline, and request idempotency fingerprint at creation; do not rewrite these values when station settings change.

**Open for later owner/CA review:** customer-fee rules and channel overrides, partner referral accounting, discount funding, gateway/provider choice, GST/SAC/invoicing and TCS treatment, refunds, and the final cancellation/no-show policy remain outside Phase 1.

## 2026-12-04 — Milestone A1: Cylinder Boundaries, Zero Hardcoded Fee Fallbacks & Refund Ledger State

- **Cylinder policy:** Public self-service (`DIRECT_WEB`, `EMBED_WIDGET`) enforces `1–6` cylinders; `7–12` cylinders never silently clamp down to `6` and instead route explicitly to `FLEET_DESK`, `HSR_PHONE`, `WALK_IN`, or `DIRECT_STATION_PHONE` (`1–12`). Truck slot seeding (`AM_0800_TRUCK`) defaults `max_cylinders` to `12` when `supports_heavy_trucks_buses = 1`, and availability queries check independent `remainingVehicles >= 1` and `remainingCylinders >= requestedCylinders`.
- **Offline capacity isolation:** `WALK_IN` and `DIRECT_STATION_PHONE` bookings skip HSR weekday quotas and overrides cleanly (`uses_hsr_allocation = 0`, `capacity_mode_snapshot = 'OFFLINE'`) while preserving active-partner, valid-PESO, rig cylinder length, and `daily_peso_cap_cylinders` guards.
- **Zero code fee fallbacks & pre-write VPA verification:** Application code falls back to `₹0` (`?? 0`) instead of `?? 99`, `?? 199`, or `?? 499` when station/platform fees are unset, without overwriting intentionally saved admin DB values. When `platformFeeInr > 0`, UPI VPA configuration is verified before creating `station_bookings` or consuming quota.
- **Cancellation/decline & staff settlement guards:** Customer cancellations (`DELETE /api/booking/reserve-slot/`) and partner declines/cancels (`POST /api/partner/schedule/`) transition `PAID` records in `booking_platform_fees` strictly to `REFUND_PENDING` (adding `'REFUND_PENDING'` via additive migration `0025_refund_pending_and_truck_quotas.sql`) and leave `refunded_at` `NULL` until Phase B reversal executes. `POST /api/staff/payments/` resolves `station_bookings` by either `bookingId` or `bookingCode` and blocks (`409 PAYMENT_STATE_IMMUTABLE`) verification on `NO_SHOW`, `REFUND_PENDING`, or `REFUNDED` records.

## 2026-12-04 — Milestone A2: Pre-Checkout Disclosures, `sb_...` Evidence & Status Tracker Parity

- **Dedicated `station_payment_evidence` table & `status_token_hash`:** Existing `payment_evidence.booking_id` has an `INTEGER REFERENCES bookings(id)` foreign key, so additive migration `0026_station_booking_tracking_and_evidence.sql` adds `status_token_hash`, `payment_utr_normalized`, and `payment_submitted_at` (`DEFAULT NULL`) to `station_bookings` and creates `station_payment_evidence` for `sb_...` R2 screenshot uploads.
- **Dynamic fee/no-show copy & zero-PII status parity:** `reserve-slot.ts`, `BookingBottomSheet.tsx`, and `book/[station].astro` render fee and no-show/refund terms dynamically from the station's configured `platformFeeInr` and `truckNoshowStationShareInr` (without hardcoded `250`/`₹250` text when `platformFeeInr === 0`). `submit-evidence.ts`, `upload-evidence.ts`, `status/[bookingCode].ts` (zero PII), `booking-status/[token].astro`, `manual-bookings.ts`, and `cron-multiplexer.ts` support `sb_...` evidence submission, expiry immunity, and SHA-256 `statusToken` verification.
- **Centralized tokens, Rural-First StationFinder & Admin moderation (A3-B2):** `design-tokens.css` defines shared `--hsr-*` palette tokens and `align-items: start` prevents grid-stretch on card expansion. `StationFinder.tsx` renders crawlable `/stations/<slug>/` links in initial SSR HTML, reuses `BookingBottomSheet.tsx`, and respects Admin-configured closed-tile visibility (`platform_settings.tile_show_*` in migration `0028`). `stations.ts` and `/admin/stations/` support `0023` metadata and `station_price_reports` Approve/Reject moderation.
