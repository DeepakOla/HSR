# Current Status

Updated: 2026-12-02

## Marketplace V2

- **Phase 0:** Architecture audit completed. The corrected owner decision is preallocated HSR quota as the initial partner model.
- **Phase 1:** Implemented on the `effective-winner` worktree. Marketplace capacity uses the existing `station_weekday_quotas`, `station_date_overrides`, and `station_slot_allocations` tables, extended by additive migration `0024_marketplace_capacity_workflow.sql`.
- **Preallocated mode:** Free reservations inside the HSR vehicle/cylinder allocation confirm immediately without a per-booking partner acceptance. Paid reservations hold quota pending payment verification. Partner commitment and payment are stored separately.
- **Manual approval:** Optional mode; holds quota while awaiting an individual station decision. Its response timeout is owner-configurable and defaults to disabled (`0`), so the mode cannot be enabled for new bookings until configured.
- **Live inventory:** Uses partner-maintained D1 quota/override data; no external inventory-sync integration is claimed.
- **Local station capacity:** Walk-in/direct station phone entries are distinguished from HSR allocation and do not consume HSR quota counters. If a station's daily cylinder cap is explicitly confirmed, a separate guard includes both online and offline bookings.
- **Late verified payments:** A fresh capacity guard is required before confirmation. If capacity is no longer available, the booking remains expired and payment is marked for later refund resolution.
- **Legacy HSR booking engine:** Unchanged.

## Not included in Phase 1

Commercial Rules UI, new customer/partner fees, promotions, payment gateway integration, full WhatsApp booking, partner contact roles/notification delivery, refunds, and the final cancellation/no-show policy are deferred. Existing commercial and GST settings are not activated or changed by this phase. GST/SAC/TCS treatment remains subject to CA/legal review.
