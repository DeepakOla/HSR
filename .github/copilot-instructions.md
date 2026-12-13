# HSR CNG Marketplace — Repository Guardrails

## 1. Architecture & Routing
- **Clean Root URLs**: English pages live at `/`, `/stations/`, `/stations/[slug]/`, `/cng/cylinder-test/`, `/terms/`, `/privacy/`, `/refund/`, `/disclaimer/`, `/blog/*`. Hindi pages live under `/hi/*` (using `hsr_lang` cookie preference for root routes). Never re-add `/en/` or `/hi/stations/` duplicate routes.
- **Trailing Slashes**: `astro.config.mjs` enforces `trailingSlash: 'always'`. All internal links and API paths must preserve trailing slashes.
- **No Duplicate Booking Modal**: Always reuse `src/components/stations/BookingBottomSheet.tsx` inside `StationFinder.tsx`; never create a separate `BookingModal.tsx`.
- **Single Directory Table**: Query `stations` (`onboarding_status IN ('PARTNER_ACTIVE', 'LISTED_UNCLAIMED')`), never `directory_stations`.

## 2. Design System & Rural-First UX
- **Centralized Tokens**: All colors, surfaces, borders, and status badges must use `--hsr-*` tokens from `src/styles/design-tokens.css` (`--hsr-brand-green`, `--hsr-brand-navy`, `--hsr-cta-primary`, etc.).
- **Grid Alignment**: Always set `align-items: start` on multi-column card grids (`.hsr-station-list`, `.partner-grid`, `.arrival-summary-grid`, `.admin-metrics`, `.admin-form-grid`) so expanding one card never stretches neighboring cards.
- **Rural-First 3-Line Cards**: Keep collapsed station cards to 3 concise lines with plain-language trust badges (`✓ Govt Approved` / `Check Renewal` / `Verify Licence`), crawlable `<a href="/stations/<slug>/">` station names in initial SSR HTML, and Admin-configured tile visibility (`platform_settings.tile_show_*`).
- **NCR Hinglish**: Hindi (`/hi/`) UI copy uses natural Delhi-NCR Hinglish (e.g., *Slot Book करें*, *Due Date चेक करें*, *Verified Station*) rather than overly formal Sanskritized Hindi.
- **Educational Visibility**: Keep `#how-hydrotesting` visible on the homepage (never collapse it). Never invent coordinates, ratings, or distances.

## 3. Booking, Partner & Legal Separation
- **Partner vs Directory**: Online `Book Slot` appears only when `onboarding_status === 'PARTNER_ACTIVE'`, `booking_consent !== 'LISTED_ONLY'`, and `peso_valid_until >= todayIst`. `hsr-primary` remains in `DRAFT`.
- **Independent Pricing**: Never enforce a global minimum station price floor or price-parity rule (Competition Act, 2002 Sec 3). Each partner sets `car_station_tariff_inr` / `truck_station_tariff_per_cyl_inr`; HSR collects only the configured `platform_fee_inr` online.
- **Address Formatting**: Always use `formatDeduplicatedAddress()` from `src/lib/stations-public.ts` to prevent duplicate district/state/pincode suffixes.

## 4. Migrations & Deployment Safety
- **No Business Data After 0027**: Do not seed business/station rows in D1 migrations after `0027`; schema-only additive migrations (e.g. `0028_station_tile_display_config.sql`) must not use `BEGIN`/`COMMIT` and must use `DEFAULT` values.
- **Branch & Remote Gate**: Work on `marketplace-v2/phase-1-capacity-workflow`. Never push to `main`, merge PRs, deploy to production, or run `--remote` D1 migrations without explicit owner approval.
