> **Historical reference.** Superseded for operations, launch status and setup. Follow the [current setup](../README.md), [product contract](../docs/HSR_CONTRACT.md) and [design system](../DESIGN.md). Verify the deployed release separately.

# HSR 2027 release sequence

Review each phase independently against the [contract](HSR_CONTRACT.md). Prior branch work is not evidence that a change shipped. Compare it with current main before reimplementing it.

| Phase and branch | Scope and reason | Acceptance and data impact | Risk / effort |
| --- | --- | --- | --- |
| 1 · feat/v005-security-and-system | Protect logins, fleet intake, payments and tenant boundaries in src/lib, src/worker.ts and src/pages/api. | Test logout replay, OTP races, redirects, CSV limits, preview isolation, UTR and receipt deadlines. Apply 0039 to isolated preview first. Verify manual bank reconciliation and an end-to-end sign-in before release. | High / High |
| 2A · feat/hsr-mobile-navigation | SiteHeader, BaseLayout and shared overlays. Retain Home, Prices, More, Book and Profile on phones. Keep Due Date on home and More. | At 360px show logo, language and account. Keep theme and both staff logins in More. Verify keyboard, back, safe areas and no stacked bars. No migration. | Medium / High |
| 2B · feat/v006-full-audit-and-upgrades | Separate Network and draft Plant workspaces. Link mobile charts to scoped queues, and align marketplace search across home and pricing. | At most five destinations including More. Verify totals against scoped D1 records, pagination, unavailable states and role denial. No migration planned. | High / High |
| 3 · feat/hsr-customer-records | InlineBooking, StationContact and /user/vehicles/. Reduce repeat entry and invalid contacts. | Test all row and contact actions, Indian phone paste formats, saved-vehicle ownership and consent withdrawal. Reuse party access tables. | High / High |
| 4 · feat/hsr-design-trust | HomePage, station details, pricing and localized metadata. Remove unsupported claims. | Validate workshop evidence, truthful refund wording, canonicals, contrast and EN/HI parity. Append only verified station data changes. | Medium / Medium |
| 5 · feat/hsr-operations-growth | Owner booking trends, calendar reminders and CRM retention. Keep return visits voluntary. | Reconcile chart drilldowns, calendar dates and consent. Map data owners and retention before retiring sync queues. No automatic marketing or destructive consolidation. | Medium / High |

Every phase requires the five local gates and a separate browser report before owner release. Track dependency advisories separately. Do not enable automated bank settlement without authenticated provenance, replay checks and reconciliation tests.
