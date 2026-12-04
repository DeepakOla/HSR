# Current Status

Updated: 2026-12-04

## Marketplace V2

- **Phase 0:** Architecture audit completed. The corrected owner decision is preallocated HSR quota as the initial partner model.
- **Phase 1:** Implemented on `marketplace-v2/phase-1-capacity-workflow` (not merged to `main`). Marketplace capacity uses `station_weekday_quotas`, `station_date_overrides`, and `station_slot_allocations`, extended by additive migration `0024_marketplace_capacity_workflow.sql`.
- **Phase A — Milestone A1 (Complete on feature branch):**
  - Additive migration `0025_refund_pending_and_truck_quotas.sql` adds `'REFUND_PENDING'` to `booking_platform_fees.payment_status`, reconciles any cancelled `REFUND_PENDING` station bookings whose fee was still marked `PAID`, and widens seeded `AM_0800_TRUCK` slot templates to `max_cylinders = 12` for heavy-vehicle stations.
  - **Cylinder & Capacity Contracts:** Public web/embed self-service (`DIRECT_WEB`, `EMBED_WIDGET`) enforces `1–6` cylinders without silently rewriting `7–12` entries (explicitly routing `7–12` requests to HSR Fleet / Phone Concierge); `FLEET_DESK`, `HSR_PHONE`, `WALK_IN`, `DIRECT_STATION_PHONE`, and Fleet Multi-Vehicle Intake support `1–12` cylinders when capacity permits. Slot lookups pass `cylinderCount` and filter by `remainingCylinders`.
  - **Fee & Refund Integrity:** Hardcoded fallback fee defaults (`?? 499`, `?? 99`, `?? 199`) in runtime code are replaced with `?? 0` when unconfigured (while keeping admin-saved DB values intact). Paid bookings validate UPI VPA configuration before writing `station_bookings` or consuming quota. Customer cancellations and partner declines move `PAID` platform fees cleanly to `REFUND_PENDING` (never premature `REFUNDED`).
  - **Staff & Station Operations:** `/api/staff/payments/` resolves `station_bookings` via `bookingId` or `bookingCode` while preserving legacy `bookings` / `booking_groups` settlement, and blocks payment verification (`409 PAYMENT_STATE_IMMUTABLE`) on `NO_SHOW`, `REFUND_PENDING`, or `REFUNDED`. `/admin/stations/` fixes `setAsDefault`, and `/admin/reception/` permits `WALK_IN` and `DIRECT_STATION_PHONE` offline intake even when HSR weekday slots are absent or closed (with `daily_peso_cap_cylinders` enforced when confirmed).
- **Preallocated mode:** Free reservations inside the HSR vehicle/cylinder allocation confirm immediately without a per-booking partner acceptance. Paid reservations hold quota pending payment verification. Partner commitment and payment are stored separately.
- **Manual approval:** Optional mode; holds quota while awaiting an individual station decision. Its response timeout is owner-configurable and defaults to disabled (`0`), so the mode cannot be enabled for new bookings until configured.
- **Live inventory:** Uses partner-maintained D1 quota/override data; no external inventory-sync integration is claimed.
- **Local station capacity:** Walk-in/direct station phone entries are distinguished from HSR allocation (`uses_hsr_allocation = 0`, `capacity_mode_snapshot = 'OFFLINE'`) and do not consume HSR quota counters. If a station's daily cylinder cap is explicitly confirmed, a separate guard includes both online and offline bookings.
- **Late verified payments:** A fresh capacity guard is required before confirmation. If capacity is no longer available, the booking remains expired and payment is marked for later refund resolution.
- **Legacy HSR booking engine:** Unchanged.

## Remaining Before Merge & Deferred Phases

- **Remaining Phase A Milestones (on feature branch prior to `main` merge):** Milestone A2 (`BookingBottomSheet.tsx` full G.S.R. 789(E) disclosure & QR/UTR submission + `sb_...` evidence/status tracker parity), Milestone A3 (homepage/footer/`/hsr-plant/` & seeded CMS truthful marketplace positioning), and Milestone A4 (`d1-mock.ts` speed caching, condemnation certificate edge guard, and E2E sign-off).
- **Deferred (Phases B–D):** Commercial Rules UI, configurable fee & per-vehicle referral accounting, promotions, bank UPI auto-reconciler for `station_bookings`, `REFUND_PENDING -> REFUNDED` execution workflow, 4-role station RBAC, shop-floor/customer portal `sb_...` unification, shared WhatsApp booking webhook, and payment gateway/CA tax separation.
