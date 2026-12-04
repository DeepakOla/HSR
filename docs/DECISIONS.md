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
