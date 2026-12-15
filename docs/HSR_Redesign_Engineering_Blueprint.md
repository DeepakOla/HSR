# HSR CNG Network | Production redesign blueprint

**15 December 2026 · Engineering handoff for Deepak Ola, HSR maintainers and coding agents**

**Decision:** Keep hsrcng.app as the only production product. Port the complete preview’s visual language into the existing Astro layouts and React components. Give drivers one location field, station operators one station-scoped work queue, and HSR staff a clear next action. Keep separate state, district and locality fields in the data model.

**Start with three fixes.** Show the real state on station onboarding. Stop inconsistent price and station selection. Repair the dashboard’s route selection and false-zero metrics. A new palette alone would leave all three problems intact.

[1 Evidence](#1-evidence) · [2 System map](#2-system-map) · [3 Defect register](#3-defect-register) · [4 Location](#4-location) · [5 Visual contract](#5-visual-contract) · [6 Public journeys](#6-public-journeys) · [7 Dashboards](#7-dashboards) · [8 Routing](#8-routing) · [9 Delivery](#9-delivery) · [10 Agent instructions](#10-agent-instructions) · [11 Sources](#11-sources) · [12 Copy pack](#12-copy-pack)

## 1. Evidence

### Which version to use

| Reference | What it establishes | How to use it |
|---|---|---|
| [Current homepage](https://hsrcng.app/) and [AXN](https://hsrcng.app/stations/axn-motors-garhi-alawalpur-dharuhera/) | Publicly retrieved copy, rates and controls | Baseline for behaviour. The two AXN numbers were visible together. A crawl cannot establish every browser state. |
| [First concept](https://hsr-finder-concept.electladybird256.chatgpt.site/) and supplied **Pasted text.txt** | Six-row concept, older comparison, reported dark-mode, footer and RC problems | Keep the comparison pattern. Its missing menu, italic logo, light-only theme and −56px overlap describe the earlier version. Screenshot filenames in the text are not supplied screenshots. |
| [Complete concept](https://hsr-homepage-preview.electladybird256.chatgpt.site/) · [390px](https://hsr-homepage-preview.electladybird256.chatgpt.site/mobile.html) · [1440px](https://hsr-homepage-preview.electladybird256.chatgpt.site/desktop.html) | Preview source revision 8e8b23101288c34225dae63620fe71979998e50f, original cylinder SVG, 20 static listings, dual theme, EN/HI and lower sections | Visual baseline. Access is restricted. The copy pack below works without access to Sites. |
| Supplied **deep-research-report (2).md** | Product identity, D1 ownership, role separation, Hindi, SEO, trust and test strategy | Keep its goals. Supersede its assumption that an enquiries screen still needs creating. Check older plant claims against current routes. |
| [GitHub main](https://github.com/DeepakOla/HSR/tree/464a71e895df60b98598d8de717bb9250d5cac10) | 464a71e, merge of PR 9. Paths and lines below refer to this snapshot | Refresh before editing. An illustrative file path labelled “proposed” is a design choice. |
| [Phase 2B comparison](https://github.com/DeepakOla/HSR/compare/464a71e895df60b98598d8de717bb9250d5cac10...07702743575eaa739b4ec22dd7e7d082e6ac6201) | 0770274, one commit ahead and one behind main. Changes InlineBooking, checkout-terms and the redesign test | Review refund consent changes before touching checkout. Do not assume merged or live. Other heads observed were admin CRUD 2de4fa0 and security 318fa46. Branch names do not prove absence or inclusion of fixes. |
| Cloudflare metadata | hsrcng.app → Worker hsr, production, version 4d0e27a2-9ab3-47d5-a65d-80bffd1e6cae at 100%, deployment created 15 Dec 2026 01:12 IST. ASSETS, DB, EMAIL and EVIDENCE_BUCKET observed | No Git SHA established for this deployment. Treat source, runtime and public observations separately. |

**Data and limits.** Read-only Cloudflare inspection included grouped station geography and onboarding counts, the draft flag, migration names and schema metadata. No customer rows, payment records, private files or secret values were requested. These D1 reads occurred before the repository instruction against remote D1 commands was retrieved. No further D1 queries were made after reading it. No writes, source changes to HSR, deployment, authenticated dashboard session, production transaction, browser suite, full build or whole-repository audit was performed for this document. Dashboard findings come from route code, CSS, SQL and isolated function tests. The attachment’s visual observations are labelled separately. This document does not certify regulatory compliance or production readiness.

**Observed production data.** Excluding IDs starting e2e- and hsr-primary, 20 station rows grouped into 19 LISTED_UNCLAIMED and 1 PARTNER_ACTIVE. These are onboarding states, not a count of slots. hsr-primary was DRAFT / LISTED_ONLY. The latest migration entry returned was 0034_maps_addresses_and_pricing_alignment.sql, preceded by 0033, 0032 and 0031. Eighteen station_bookings triggers were listed, including capacity guard, allocation, release, workflow snapshot and audit names. Presence is not a concurrency test.

## 2. System map

### Follow one customer journey before editing any styles

1. The Worker fetch entry in **src/worker.ts** delegates to Astro. **src/middleware.ts** handles legacy routes and response policy. **src/lib/db.ts** gets DB from the runtime and reads business_settings id 1. Keep request-specific environment and session data on the server.
2. **src/pages/index.astro** and **src/pages/hi/index.astro** use BaseLayout and HomePage. The home server load obtains business settings, SEO, public stations and tile configuration. **src/lib/stations-public.ts:337–604** builds public records from stations, quotas, date overrides, allocations, approved reports and published reviews. It projects price data, sorts stations and calculates eligibility. Preserve fixture exclusion and safe public fields.
3. **HomePage.astro:167–180** hydrates StationFinder with client:visible and enables in-page booking. **pages/stations/index.astro:139–151** hydrates the same component with client:load and GPS sorting. Both get server rows. Neither call shown opts into server pagination. Moving search above the fold changes hydration timing. Test a fast tap on a slow device and retain real station links before JS.
4. **StationFinder.tsx:426–545** reads filter query parameters and refreshes tile configuration via /api/public/config/. Default filtering is local. Optional pagination calls /api/public/search-cng/. **Do not assume this API runs for every keystroke.** The database, server projection and React list are three layers of the same journey.
5. A bookable row opens BookingBottomSheet → InlineBooking or links to /book/{station}/. **pages/book.astro**, **pages/book/[station].astro**, **pages/user/book.astro** and the sheet use InlineBooking. Generic booking and station-specific booking initialise differently. Preserve the contextual station URL as a fallback.
6. **GET /api/booking/reserve-slot/** calculates availability and policy with station, date and cylinder context. **POST** checks current eligibility, vehicle and quantity, quoted charges and capacity, then writes booking and fee records in a D1 batch. **DELETE** handles cancellation. Never replace these with a client decrement or a timer. See reserve-slot.ts:149–309,319–805,846 onward.
7. **/api/booking/submit-evidence/** handles the submitted reference, fee and booking events. **/api/booking/upload-evidence/** uses EVIDENCE_BUCKET and D1, with cleanup paths. Evidence submitted, payment verified, visit confirmed and test passed are separate states. The Worker’s email handler can reconcile bank alerts. **src/lib/cron-multiplexer.ts** expires holds and handles reconciliation and Zoho Books work. A visible button must follow authoritative state.
8. **/booking-status/[token]/** uses **src/lib/booking-status.ts** for hashed-token lookup across bookings and station_bookings. Preserve cancellation and status token separation. Never put a registration, raw token, mobile or evidence URL in analytics, screenshots or debug reports.

### Which data belongs to which screen

Paths beginning with pages, components, layouts, styles, middleware or lib below are relative to src/. APIs map to files under src/pages/api/.

| Surface | Existing owner and connection | Preserve or repair |
|---|---|---|
| Public shell | layouts/BaseLayout.astro → SiteHeader, SiteFooter, FloatingWhatsApp, design-tokens.css, canonical and locale metadata | Common header/footer and shared primitives. Keep separate phone and WhatsApp configuration, language choice, theme and feedback. |
| Business identity | admin/owner.astro → components/admin/OwnerSettings.tsx → /api/admin/settings/, categories, schedule, content and reminders | Preserve validated business_settings writes and audit. Public SVGs and admin brand_logo_url currently have different paths. Explicitly decide which setting controls the mark. |
| Network controls | admin/controls.astro → /api/admin/platform-controls/ → platform_settings and fee ledger | Retain editable zero/nonzero fees, policies, display switches and exports. Do not duplicate these switches in the theme. |
| Station onboarding | admin/stations.astro → /api/admin/stations/ → stations, approval and operational configuration | Owner-only editor. Preserve distinct create, edit, clone, consent, price, verification and override workflows. |
| Directory and rates | stations-public.ts, station-pricing.ts, stations-shared.ts, pages/pricing.astro, pages/stations/[slug].astro | Shared projection exists. Rendering and fallback rules still differ. Preserve rate classes, GST treatment, seller details, review thresholds and tile visibility. |
| Calls and messages | /api/public/track-outbound/ → station_outbound_events. /api/public/station-demand/ → enquiries and consent_records. /api/public/station-price-report/ → station_price_reports | A click is intent, not an identified lead. Preserve reference codes, consent and moderation. A reported rate is not an agreed tariff. |
| Enquiries | admin/enquiries.astro → /api/admin/enquiries/ → enquiries, station demand, erasure_suppressions and audit | CREATE_MANUAL, UPDATE_STATUS, ERASE_MOBILE already exist. Preserve NEW, CONTACTED, BOOKED and LOST. Improve the queue before adding tables. |
| Fleet intake | admin/fleet-intake.astro → /api/admin/import-fleet-intake/ → pilot_fleet_leads and related pilot datasets | Reconcile leads and organisations before migration. Keep imports and historical references separate from confirmed reservations. |
| WhatsApp | /api/webhooks/whatsapp/ includes message deduplication. Public links open WhatsApp. | Keep the current dispatch choice. Link clicks, signed inbound messages and delivery states require separate evidence. Do not activate another provider as part of the UI change. |
| Due date | components/home/DueDateChecker.tsx → /api/public/due-date-lookup/ and /api/public/due-date-assistance/ | Lookup reads vehicles, cylinder_register, bookings, customers and cylinders. Assistance writes requests and reminders. Preserve protected lookup, consent and manual fallback. |
| Customer | layouts/CustomerLayout.astro and pages/user/index.astro → customer session, party_vehicle_access, vehicles, bookings and booking_groups | Check whether an sb_ booking appears for its rightful customer. The reviewed overview does not directly query station_bookings. Test any bridge first. Never join by phone alone. |
| Partner | pages/partner/index.astro → /api/partner/schedule/ → station_staff_access, quotas, overrides, allocations, station_bookings, price requests | GET filters stations with assertStationAccess. Writes use requireStationScope and action-specific checks. URL stationId is a selection only. Keep staff and operator controls permission-specific. |
| Finance and plant | admin/finance.astro chooses booking_platform_fees for network and payments for plant. admin/index.astro has separate bookings, cylinders and station_resources queries. | Never merge platform fees with gate revenue, legacy plant bookings with network reservations, or draft plant capacity with partner availability. |

**Centralised already:** public shell, principal token file, booking component, selected price helpers, login and access helpers, workspace registry, D1 and R2 bindings. **Still fragmented:** presentation of the same prices, location and alias lists, admin shell colours, customer layout variables, inline styles, route labels, owner vs partner navigation, local/API filters, locale strings and success/error states. **Keep separate:** customer and staff identity, station ownership, payment evidence, privileged controls, and station vs network money. Consistency does not mean merging private datasets.

## 3. Defect register

Priority reflects potential impact. A code path is not proof a customer experienced a failure.

| Priority and evidence | Finding and reason | Fix and acceptance |
|---|---|---|
| P0 · source | **Wrong state on new records.** admin/stations.astro:65 hides st-state with Haryana. Edit restores s.state at 745, clone inherits it, submission at 871 sends it. API admin/stations.ts:50–52 defaults a missing state to Haryana. | Visible required state and dependent district on create/edit/clone. Reject missing or contradictory new pairs server-side after legacy caller review. Delhi and Rajasthan must survive save/reopen. No evidence existing rows are all wrong. |
| P0 · public + source + arithmetic | **AXN shows ~₹3,000 and ₹2,950 on one page.** stations/[slug].astro:157 uses primaryLabel. At 169 the matrix calls checkoutPrice. station-pricing.ts:97,163–165,224–227 supports upward ₹100 rounding. Finder:934–947 uses an exact confirmed amount. | One presentation function for all confirmed rates. Retain explicit estimates for indicative rates. Do not rewrite a station’s price or change GST to fix formatting. |
| P0 · source, scenario to test | **Unexpected station substitution.** InlineBooking.tsx:48–55 falls back to AXN then first eligible. StationFinder.tsx:597 has a similar detail fallback. A filter or vehicle change could show a different station under the same user intent. | Distinguish no selection from a previously chosen station becoming unavailable. Close stale detail, clear quote, slot and consent and explain why. Require explicit reselection. Never silently reassign. |
| P0 · divergent branch | **Refund wording may differ before consent.** Main InlineBooking:624–625 and reserve-slot:259–299 must agree. Feature 0770274 adds checkout-terms.ts and uses availability policy. | Review the three-file diff, reconcile once. Test zero fee, late/no-show, station fault, unavailable policy and both languages. Do not submit a fee-bearing booking until its applicable terms are known. |
| P0 · source | **A failed admin query can display zero.** admin/index.astro:61–104 catches to null or empty results then uses ?? 0. | Return independent loaded, empty, unavailable and stale states per panel. A failed revenue query must never show ₹0. Display retry, last successful time and a non-sensitive reference. |
| P1 · isolated reproduction | **Partner navigation shows four desktop selections and zero active phone tabs.** admin-workspaces.ts:69–72 repeats partner. AdminLayout:161 and 259 compare keys, while mobile uses partner-today etc. | Unique section IDs and one route resolver. Hash navigation, deep link, back and refresh must yield one active destination per visible navigation set. |
| P1 · isolated reproduction | **Receptionist can enter enquiries but the menu says Plant.** The page and API permit OWNER and RECEPTIONIST. Resolver lines 119–147 route internal non-owners to plant, whose menu lacks enquiries. | Separate permission to use enquiries from permission to see all network controls. Show the authorised operations subset and correct breadcrumb without granting owner powers. |
| P1 · source | **Wrong location matches and lost filter context.** See §4. State and district changes also pass an empty corridor to applyFilters at 1306/1321. | Make invalidation visible and deterministic. Preserve independent filters and count. Test home, directory, pricing and booking return. |
| P1 · conditional code | **Optional server path can drop online-only.** Finder:476–479 sends vehicle or bookableOnly via else-if. Locally both apply. Server use is opt-in and disabled for a selected corridor at 595. | Send both independently. Test all vehicle × eligibility combinations before enabling pagination. Compare all pages, counts, sorting and empty states. |
| P1 · source | **Booking scope differs by surface.** stations-public:461–464 requires BOOKING_ENABLED. search-cng:423–427 rejects LISTED_ONLY. Valid two-state values agree today. | One positive eligibility predicate with missing and unknown values ineligible. Keep the final write check. Do not label a centre available merely because the partner is active. |
| P1 · attachment + source | **Checkout lacks a visible initial heading.** BookingBottomSheet:14 has an accessible English aria-label and a close button. InlineBooking:232 is a confirmation heading. | Add a translated visible h2 and aria-labelledby, station, summary and labelled close. Preserve Escape, focus return, keyboard scrolling and no double headings on standalone pages. |
| P1 · attachment + source | **RC hint clips.** DueDateChecker:220–232 puts the entire prompt and example in a placeholder. | Persistent “Vehicle registration / वाहन नंबर” label, short example below with aria-describedby, local error and a separate no-record outcome. Test 320px, 390px and zoom. |
| P1 · attachment + source | **Floating contact covers actions.** FloatingWhatsApp:83–86,221–222 uses fixed offsets and already listens for overlays at 285. No verified footer collision test. | Extend the existing controller with footer intersection and bottom-action occupancy. Hide when footer is visible, checkout is open or keyboard obscures it. Retain Call HSR and inline WhatsApp. |
| P1 · source | **Dark-mode glare.** design-tokens.css:234–237 fixes white and navy. Lines 258–275 define pale badges. HomePage:266/286 uses them as section labels. | Replace both labels with section headings or eyebrows. Use tokenised secondary surfaces and status text. Check focus, hover, disabled and selected states. |
| P2 · attachment + source | **Hero competes with search.** HomePage:125 loads hydro-test-rig.webp. The supplied comparison questions the photograph’s provenance. | Use the included road illustration. The institution or exact origin of that photo was not independently verified. |

## 4. Location

### One field for a driver, several validated fields for an operator

**Customer control:** “Town, district or centre” / “शहर, ज़िला या केंद्र”. Accept centre name, PIN when actually indexed, GCT reference and place aliases. Show one suggestion list grouped by Place, Centre and Route. Keep state, district, corridor, online-only and sorting inside More filters. A clear button must remove the location without resetting vehicle or cylinders. If a place is ambiguous, offer two labelled choices. Do not silently widen the search.

**Staff control:** required state/UT → district → town/hub, then address line, PIN, optional landmark, verified map point, service corridors and search aliases. Auto-fill known parents with an editable confirmation. Never infer a district from an advertised service area, road name or phone number. Preserve the raw address, historical snapshots and unsupported existing values for review.

### What the data actually says

| Stored state | Stored district | Station rows | Example locality or hub |
|---|---|---:|---|
| Haryana | Gurugram | 7 | Rathiwas Jat, Manesar · Sohna · Bhondsi (Sohna Rd) |
| Haryana | Rewari | 3 | Dharuhera–Bhiwadi Bypass · Qutubpur Mola |
| Haryana | Jhajjar | 2 | Balour and Jakhoda, Bahadurgarh |
| Haryana | Faridabad | 2 | Tilpat · Mirzapur, Ballabhgarh |
| Haryana | Palwal | 1 | Softa / Sikri |
| Delhi | South West Delhi | 3 | Bamnoli · Samalka · Tajpur Khurd |
| Delhi | South Delhi | 1 | Mandi / Chhatarpur |
| Rajasthan | Alwar | 1 | Behror / Neemrana |

These are stored labels, not an official boundary register. Validate current jurisdiction, especially old or reorganised district names, against station records and an authoritative government directory before backfilling. The sum is 20. This does not imply 20 eligible online partners.

### Reproduced behaviour

I executed the extracted main-branch filterStationList under Node 24 with the grouped state, district and city_or_hub values. Address lines were intentionally blank, searchText contained just those fields and no GPS or extra aliases were supplied. Results below are for the district argument, not the global search box. Production address content can add matches.

| Filter | Result in probe | Intended behaviour |
|---|---|---|
| Gurugram | 7 | “Gurugram · district” may include Manesar. Show town and district so users understand why. |
| Manesar | 2 | Include Rathiwas Jat and Bilaspur Khurd for this hub. Maintain the correct address. |
| Sohna | 3 | Two are Sohna Road references. A precise selected town must not treat road mentions as being in town. Show nearby road matches in a separate group. |
| Gurgaon | 0 | Alias to the Gurugram district suggestion, preserving the typed text until selection. |
| Delhi | 2 as district, 4 stored in state | Selecting “Delhi · state/UT” must include both districts. A text mention of New Delhi is a different match. |
| Bhiwadi | 1 | The bypass name is not proof the station is in Bhiwadi. Label the location as Dharuhera, Rewari. |
| Synthetic missing state | Matched Haryana | Missing state is unknown. Remove silent defaults from public projections after reconciliation. |

**Root:** StationFinder:59–74 maintains NCR_FILTER_TOWNS. At 367–386 it merges district values with arbitrary substring hits in hub or address, and always offers three preferred states. At 155–169 the same district parameter matches a whole district, partial hub or address. stations-public:510 also supplies a Haryana fallback. /api/public/search-cng/:261–269 duplicates matching in SQL. lib/city-catalog.ts has a separate Gurugram/Gurgaon alias set for city hubs. The prototype has another independent list. Replacing two dropdowns with a combined string would preserve the error.

### Implementation contract

1. Add a **proposed** shared pure module lib/station-location.ts. Start with read-only projection and reviewed aliases. Use existing state, district, city_or_hub, address_line, pincode and station IDs. Map route membership explicitly where available. Do not parse parentheses or slashes to create legal addresses.
2. Introduce typed selection state. A selected district uses parent + district equality. A selected town uses an explicit town/hub mapping. A selected centre uses ID. Free text can still match road, alias or GCT. Treat numeric PIN and licence codes as strings. Group exact matches before approximate ones. Use the existing Rewari-first order as the default tie-breaker.
3. Normalise Unicode to NFC, whitespace, punctuation variants and case. Preserve Indic marks. Include reviewed aliases such as Gurgaon, Gurugram, गुरुग्राम and गुड़गांव. Show why a nearby result matched. Do not send precise coordinates to analytics or include them in share URLs.
4. Derive options from permitted public stations and independently supported demand areas. Clearly mark locations with no active centres. Reset invalid descendants on parent change, refresh dependent controls, clear stale selected station and keep unrelated filters. Selecting “All” must truly clear the field.
5. Apply one query contract to server, React, pricing and deep links. The finder reads q/area/state/district/vehicle, but writes town/cylinders on outgoing links. Pricing reads town or q at 423–431. Station checkout reads vehicle and cylinders. Maintain backward-compatible parsing. Verify existence of other consumers before assigning names.

```ts
// Proposed view state. Keys are stable, labels are translated.
type LocationChoice =
  | { kind: 'state' | 'district' | 'town' | 'station', key: string }
  | { kind: 'text', query: string }
type SearchState = {
  location?: LocationChoice
  vehicle: 'ALL' | 'CAR' | 'TRUCK' | 'BUS'
  cylinders: 1 | 2 | 3 | 4 | 5 | 6 | 'ASSISTED'
  bookableOnly: boolean
  corridor?: string
  sort: 'default' | 'distance' | 'priceAsc' | 'priceDesc'
}
// Keep vehicle and eligibility independent in the optional API request.
function setRequestFilters(params: URLSearchParams, s: SearchState) {
  params.set('vehicle', s.vehicle)
  if (s.bookableOnly) params.set('bookableOnly', '1')
  else params.delete('bookableOnly')
}
```

6. With 20 rows, keep the server-rendered list and local instant filtering initially. Build shared local/API fixtures before changing pagination. A complete option list must not come from a single paginated results page. Keep request cancellation and response sequence checks. Separate GPS denied, no coordinates, service failed and zero matches.
7. For growth, add stable geo IDs or a reviewed alias relation only after mapping current columns. Expand schema, backfill on isolated fixtures, report unresolved rows, dual-read and compare, switch reads, then retire aliases later. No UI-only PR should alter D1.

## 5. Visual contract

### What to copy exactly and what to adapt

| Source in complete preview | Measured CSS recipe | Production decision |
|---|---|---|
| light.svg, dark.svg | Original cylinder art, 176 × 68 viewBox | Reuse public/images/hsr-logo-light.svg and hsr-logo-dark.svg unchanged. Map dark mark to dark surfaces including footer irrespective of page theme. Retain brand setting behaviour with an explicit fallback. |
| base.css + site.css | White canvas, cream hero #f8f6ed, deep ink #132f2a, green #006349, accent #dfa422, sage #f1f6f2, divider #dbe3df | Port exact colour roles. Keep green #00875A in original mark. Gold is decoration, not low-contrast text. Use red only for errors/destructive actions and amber for pending checks. |
| Header | 1160px content cap, 90% width, 82px tall, 135px logo. At ≤1100 logo 115px. At ≤980 menu. At ≤700 header 66px, logo 98px, ≤390 logo 86px | Keep production’s working drawer, visible call, Hindi and theme controls, account and partner links. Retain sticky behaviour only with correct anchor offsets and no focus occlusion. |
| Hero | 65px top, 105px bottom. H1 clamp(50px,4.9vw,74px), 1.03, −.056em. 19px copy, 430px max at wide sizes. 14px tracked eyebrow with 32 × 3px gold line. road.svg 820 × 430 viewBox, displayed up to 850px | “Find a CNG testing centre” with a deliberate break after CNG. H1 accessible as one sentence. Localise the coverage line by market. No identical giant hero on inner pages. |
| Search | Complete concept −51px overlap, 22px inset, radius 16px, shadow 0 9px 28px #193d3014. Controls weighted 1.55:1:1 plus action. Button 18px × 24px padding | Use a real form with names and persistent labels. Keep GPS, highway route, state, district, sorting, GCT search and online-only accessible. No global form resets. |
| Results | Four-column grid 2fr 1fr 1fr 155px, gap 16px, 21px vertical padding, 1px line. Name and price 20px, metadata 14px, action at least 46px | Flat rows, one obvious action, labelled contact expansion. Preserve sponsorship, price confidence, eligibility, licence caveat and distance. In an open split pane switch density based on available width. |
| Phone | ≤700px, 16px sides, 28px hero top, H1 clamp(35px,9.9vw,47px), 16px copy. Search −18px, 14px × 16px inset. Location full width, vehicle and quantity paired, button full width. Rows 1.25fr / 1fr | Preserve production’s initial four mobile rows, six desktop and Show all. Prioritise the search over a large image at 320px or zoom. No body-wide scrolling. |
| Lower sections | 68px vertical rhythm, 42px phone. Two columns for due check, 5 illustrated steps, 2 illustrated service panels, FAQ split, guides and dark #0d302a footer | Use the supplied fleet.svg and station.svg for these two sections. Keep informational graphics out of admin. Retain deep links to the actual services. |
| Typography | Preview uses Arial/system 16px × 1.46. H2 32px, section H2 clamp(30px,3vw,42px). Hindi H1 1.2 line-height | For closest match use Arial metrics. Prefer production’s existing Inter body, Plus Jakarta Sans heading and Hindi fallback if present and tested. A font change affects wrapping. No added font family. Avoid tracking Devanagari. Use tabular digits for prices. |

### Centralise by responsibility

Use **styles/design-tokens.css** as the canonical entry. It already defines palettes, action tokens, HSR aliases, buttons and badges. Keep semantic declarations in one place. Move component rules into files imported by their owners. Astro scoped CSS does not automatically style every child island. Put shared variables on the root or a known shell ancestor. Start with an opt-in class on the layout and migrate consumers before removing old declarations. Do not paste broad prototype selectors into the app.

```css
/* Proposed staging scope on <html class="hsr-v2">. Place after current token definitions.
   Use the existing html.dark toggle. Check cascade order in all three layouts. */
html.hsr-v2 {
  --hsr-ink:#132f2a; --hsr-muted:#536860; --hsr-canvas:#fff;
  --hsr-paper:#fff; --hsr-hero:#f8f6ed; --hsr-soft:#f1f6f2;
  --hsr-line:#dbe3df; --hsr-link:#006349; --hsr-solid:#006349;
  --hsr-solid-hover:#104334; --hsr-on-solid:#fff; --hsr-focus:#005fc2;
  --hsr-warn:#915a07; --hsr-danger:#a32a27; --hsr-gold:#dfa422;
  --hsr-r-control:9px; --hsr-r-panel:16px; --hsr-r-feature:18px;
  --hsr-dock-shadow:0 9px 28px #193d3014;
  --hsr-max:1160px; --hsr-target:44px;
  --hsr-brand-green:var(--hsr-link); --hsr-cta-primary:var(--hsr-solid);
  --hsr-cta-primary-hover:var(--hsr-solid-hover);
  --hsr-surface-card:var(--hsr-paper); --hsr-surface-subtle:var(--hsr-soft);
  --hsr-border-card:var(--hsr-line);
  --color-action:var(--hsr-solid); --color-action-hover:var(--hsr-solid-hover);
}
html.hsr-v2.dark {
  --hsr-ink:#f3f8f4; --hsr-muted:#b6cdc3; --hsr-canvas:#112521;
  --hsr-paper:#112521; --hsr-soft:#19342d; --hsr-hero:#102a23;
  --hsr-line:#39524a; --hsr-link:#81dfbc; --hsr-focus:#ffd070;
  --hsr-warn:#ffca72; --hsr-danger:#ffaaa6;
}
.hsr-v2 .hsr-frame { width:min(var(--hsr-max),90%); margin-inline:auto }
.hsr-v2 .hsr-dock { position:relative; margin-block-start:-51px;
  border:1px solid var(--hsr-line); background:var(--hsr-paper);
  padding:22px; border-radius:var(--hsr-r-panel); box-shadow:var(--hsr-dock-shadow) }
.hsr-v2 .hsr-result { display:grid; align-items:center;
  grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 155px;
  gap:16px; padding-block:21px; border-block-start:1px solid var(--hsr-line) }
.hsr-v2 .hsr-result > * { min-width:0; overflow-wrap:anywhere }
.hsr-v2 .hsr-result-price { font-variant-numeric:tabular-nums }
.hsr-v2 :focus-visible { outline:3px solid var(--hsr-focus); outline-offset:3px }
.hsr-v2 :lang(hi):is(h1,h2,h3,button,label) { letter-spacing:normal; line-height:1.3 }
@media (max-width:910px) {
  .hsr-v2 .hsr-result { grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) }
  .hsr-v2 .hsr-result-price { grid-area:1/2; text-align:end }
}
@media (max-width:700px) {
  .hsr-v2 .hsr-frame { width:calc(100% - 32px) }
  .hsr-v2 .hsr-dock { margin-block-start:-18px; padding:14px 16px }
}
```

These are proposed scoped adapters. Dark link mint cannot be used as a filled button behind white text. Keep dark solid buttons green with white text or pair mint with dark ink. Test borders that identify controls separately from decorative hairlines. Remove hardcoded white and !important declarations at their source. Do not redefine a whole navy palette as green. Use a small spacing scale of 4, 8, 12, 16, 20, 24, 32, 48 and 64px. Allow exceptions at the hero and dock. Limit optional motion to 120–180ms and honour reduced motion.

**Responsive reconciliation:** the demo changes at 700/910/980/1100. Production Finder JS uses max-width 767 and min-width 1024. Retain the production interaction boundaries and document them once for CSS and matchMedia. Use layout-specific thresholds only for purely visual wrapping. Test 767/768 and 1023/1024 in particular. On tablet a row must expand somewhere even when the desktop pane is unavailable.

## 6. Public journeys

### Header to footer implementation order

1. **Header and global search.** Keep logo home link, testing centres, price chart, due check, fleets, partner entry, customer sign-in, phone, language and theme. Prioritise phone and Hindi on small screens. Put remaining destinations in the existing accessible drawer. Keep the full search index for guides and stations. One working search component may have multiple instances with unique DOM IDs.
2. **Hero.** Use the exact road art in §12. Keep warm background and the heading left aligned. Desktop illustration bleeds right. At 390px keep the search visible on the initial screen and use a shorter illustration if text grows. Reserve aspect ratio, avoid layout shift and lazy-load below-fold media. No fabricated facility photos, fake numbers, urgency banners or unverified slogans.
3. **Search and compare.** Put vehicle and quantity beside location. Truck starts at four unless explicitly set by the driver. Car and bus follow existing defaults. Show 1–6 and “7+ / fleet help”. Route larger jobs to the staffed desk. Do not turn the prototype’s Auto filter into an unsupported checkout enum. Map an auto only after operations confirms eligibility, quote and quota semantics. Keep GPS opt-in and the existing fallback.
4. **Results.** Use one structural row with station/town, status, class-specific estimate and action. Provide separate text for “Online booking”, “Enquiry only”, “Confirm renewal” and “No availability for this selection”. Eligibility and availability are different. A single partner is not a reason to hide listed centres. Never rank by a hardcoded ID. Preserve Rewari-first default policy, sponsored disclosure, independent sort, Show all, accessible links and empty-area demand capture.
5. **Details.** Closed by default unless a specific station was requested. At ≥1024px open the current desktop pane on request. Under 1024px expand inline and return focus on close. Show exact address, verified map or directions, station phone vs WhatsApp HSR Desk, fee split, licence, seller, hours, vehicle and length constraints, supported document details, reviews and report-price action. Keep confirmed data visible even if the map fails. Never substitute a name-only map result for verified directions.
6. **No matches and failures.** Offer Clear filters, nearby choices with explanations, call and existing consent-based demand notification. A database failure needs an unavailable state and retry, never “no centres”, a fake zero count or a cached empty success.
7. **Due date.** Keep the real DueDateChecker lookup, assistance, official reference and consent. The demo’s last-date arithmetic can be a labelled optional estimate. It does not establish certificate validity. Distinguish record found, no match, error, multiple cylinders and uncertain dates. Use a small contextual warning when relevant. Preserve required disclosures.
8. **Five steps.** Use inspection-oriented labels, simple line icons and brief outcomes. Retain educational links. Use one ordered list that wraps to 5, 3 or 1 columns. If retaining swipe, include keyboard controls and visible progress. Avoid universal pressure or instant-certificate promises.
9. **Fleet and partner.** Two distinct panels. Fleet asks route, vehicle count, cylinders and visit preference by call or WhatsApp. Station operator sees onboarding and login. Resolve contact links and templates centrally. The public panel cannot expose staff records, pricing approvals or a local quota editor.
10. **FAQs and guides.** Use native details/summary. Preserve answers on interval, documents, pricing, cancellation, failed tests, refilling and certification. Generate policy text from approved sources, never from a demo. Provide four existing EN/HI guides on interval, moisture, plate verification and insurance. The 2025 Rule 35 amendment supports the three-year interval. Check any later amendments before release. No automatic fixed-fine or guaranteed-pass language.
11. **Footer.** Preserve original dark logo, booking and directory links, due check, services, guides, contact, blog, portals, terms, privacy, cancellation, disclaimer, grievance officer, email, desk phone, WhatsApp, configured social links and existing feedback flow. State “HSR coordinates bookings. Participating stations test cylinders and issue certificates.” Do not expose an internal development dashboard in the customer footer.

### Commercial and booking invariants

| Input | Directory display | Checkout and server |
|---|---|---|
| Confirmed rate for selected vehicle | Exact inclusive unit and count total. For 3 × ₹2,950 show ₹8,850 and the unit rate. | Reuse checkoutPrice on the projected class. Server recomputes eligibility and sums. No second GST calculation. |
| Indicative rate or approved user report | Label source and approximation. Do not rank estimates as guaranteed cheaper. | No invented final rate. Preserve existing visibility rules and get confirmation. |
| On request or hidden | “Ask for price” or no amount per tile policy. Avoid price leaks via sorting, HTML, analytics or JSON-LD. | Review the existing approved-report exception at Finder:941–947 before changing policy. No hidden numeric fallback. |
| Different car/truck/bus rates | Exact selected class, never car fallback for unavailable heavy rate. For “All” explicitly label the example class. | Shared TRUCK_BUS capacity does not make every bus price a truck price. |
| Platform fee zero | “₹0 due to HSR” with station amount separately. | Do not require a payment proof for zero. Follow the returned workflow. |
| Positive fee or advance | Show pay-now, payable-at-station, whether adjusted and effective cancellation terms. | Preserve independent station tariff, platform fee and any advance accounting. Do not assume every fee is deductible. Never hardcode ₹500 or ₹1,000. |
| More than six or fleet | Assisted service with HSR phone and WhatsApp. | reserve-slot POST rejects non-desk quantities over six and checks desk scope. A link accepting 7–12 must open assistance. Above 12 goes to planning, not an oversized single request. |

**Proposed single price presenter** in lib/stations-shared.ts or an existing equivalent, consumed by Finder, detail, pricing, checkout summary and any SEO offer. Keep the domain helpers in station-pricing.ts. Treat format, evidence and arithmetic separately. A confirmed row calls checkoutPrice(classRate, count) and checkoutPrice(classRate, 1). Indicative uses its explicit label. Approved report remains visibly a report. Return semantic state and translated text keys instead of the current inline badge colours. Apply visibility before formatting and sorting. Remove the detail header’s independent primaryLabel branch for confirmed prices. Preserve historical booking snapshots.

**Checkout state reset rule:** change station, vehicle, cylinders, date, selected slot, fee or material terms → discard dependent availability/selection and consent, cancel stale requests, request a fresh quote, show changed terms and require acknowledgement again. Preserve unrelated typed information only in authorised ephemeral state. Double clicks, retries and expired holds must not double-allocate. Support return to the original list without losing location and count. Never expose a token in a share link, log or client telemetry.

## 7. Dashboards

**Keep one HSR identity. Change the density and the order of work by role.** A driver needs the next appointment. An operator needs today's vehicles and cylinder load. The owner needs exceptions across stations. Use the same marks, font family, green action colour, surface tokens, focus outlines, labels and error treatment. Reserve the cream landscape and road illustration for discovery pages. Omit them from the operational shell.

### Why the screens feel disconnected

- **Three styling layers overlap.** AdminLayout.astro around line 336 defines a 240px rail, 64px compact rail, 56px bar and local colours including #0a1128, #ea580c and #0284c7. admin.css and page-local declarations add more rules. CustomerLayout.astro around line 39 has its own variables. A token change in the public layout cannot automatically reach all these declarations.
- **Identity varies by entry point.** AdminLayout:32–36 checks business_settings.brand_logo_url and falls back to /images/hsr-gauge-logo.jpg. Customer home around line 122 uses “HSR Technical Services”. Keep a validated configured mark where intentional, use the production light/dark SVG pair as fallback and use “HSR CNG Network” in the product shell. Retain the correct legal entity on records, receipts and contracts. Distinguish the selected station by name, not by replacing the network logo.
- **Navigation is generated in several places.** The registry has 10 Network, 11 Plant and 4 Partner entries, with separate mobile arrays and emoji icons. A workspace, a page and a selected section currently share keys. A preference can be a useful initial choice but cannot establish access. Multiple theme controls need one state and accessible label.
- **The front page mixes incompatible measures.** Today's booking records, cumulative payment values, listing status and new enquiries have different time windows and business meanings. The latest eight records answer “what arrived in the system?” An operator asking “who arrives next?” needs slot ordering. Empty catches conceal outages. The user has to interpret the implementation to decide what to do.

Source inventory for planning. These are text matches including repeated literals, comments or fallbacks, not counts of visible defects or unique colours. Change one owner at a time.

| File | Lines | Inline style matches | Hex matches | !important |
|---|---:|---:|---:|---:|
| src/layouts/BaseLayout.astro | 212 | 0 | 0 | 0 |
| src/layouts/AdminLayout.astro | 1238 | 0 | 106 | 2 |
| src/layouts/CustomerLayout.astro | 453 | 6 | 37 | 0 |
| src/styles/design-tokens.css | 1829 | 0 | 135 | 21 |
| src/styles/admin.css | 1096 | 0 | 226 | 26 |
| src/pages/admin/index.astro | 553 | 0 | 19 | 3 |
| src/pages/admin/stations.astro | 1218 | 19 | 59 | 2 |
| src/pages/partner/index.astro | 611 | 18 | 10 | 0 |
| src/pages/admin/enquiries.astro | 459 | 9 | 30 | 1 |
| src/components/HomePage.astro | 761 | 0 | 22 | 0 |
| src/components/stations/StationFinder.tsx | 1790 | 4 | 0 | 0 |
| src/components/booking/InlineBooking.tsx | 669 | 14 | 8 | 0 |
| src/pages/pricing.astro | 1128 | 0 | 68 | 2 |
| src/pages/login/index.astro | 887 | 9 | 36 | 0 |

### Proposed shell specification

| Element | Desktop | Narrow screen |
|---|---|---|
| Navigation | Retain 240/64px rail. Expanded at ≥1280 by default, compact at 1024–1279. Preserve user override. One monochrome 20px icon family and 44px minimum targets. Selected row has tinted surface, leading rule and text emphasis. | Below 1024 use the existing drawer with focus return. Keep 3–4 permitted high-frequency destinations plus More as needed. Include safe-area inset and matching bottom content padding. Hide the dock when a blocking dialog opens. |
| Header | 56px. Workspace / station, current page, profile, one theme switch. Keep hsr_theme and sidebar preferences. Validate stored choice against current role. | Keep station and day legible, move settings into account menu. No second horizontal toolbar competing with the dock. |
| Body | Proposed 24px gutters, 12-column fluid grid, 16px gap. H1 28/34, section title 18/24, body 15/22, metadata 13/18. Restrict form text width to 68ch. | 16px gutters, H1 23/30, form inputs 16px. Single-column forms. Replace wide routine tables with labelled rows in the same reading order. Give exceptional ledgers a named scroll region. |
| Work rows | 52–60px minimum, time and amount in tabular numerals. One primary action, a labelled overflow menu, text + icon statuses. Sticky headings below the bar. | First row time and action, second vehicle class, load and status. Expand for detail. Allow natural height for Hindi and zoom. Keep the action available by keyboard. |
| Feedback | Inline field errors, error summary with links, retry at the affected panel, announced saved state. Confirm irreversible actions and show scope. | Restore draft on recoverable failures within the current authorised view. Never persist private form data to localStorage. |

**Implementation sequence.** Make shared theme definitions available to all three layouts without importing public hero/reset styles into admin. Alias existing admin and customer surface, ink, line and action variables to the new semantic roles. Keep workspace layout rules local. Move static inline layout declarations into scoped classes. Keep genuinely calculated values in bounded CSS variables. Render one shared shell component for identity and one navigation registry for both presentations. Replace emoji with existing SVG icon primitives where available. Verify keyboard labels in collapsed mode. Remove old declarations only when no consumers remain.

### Navigation repair before visual changes

Run the same resolver for the desktop rail, breadcrumbs, title and phone. Split workspace, permission, page and section. The fragment is unavailable to SSR. Resolve a deterministic default on the server, initialise from location.hash on the client, handle hashchange, back/forward and any explicit History API updates. Preserve native anchor behaviour and scroll margins. Only one visible destination per navigation set should be marked current. Use aria-current="location" for sections and "page" for pages.

| Input | Current isolated result or source | Required result |
|---|---|---|
| Partner /partner/ | workspace partner, key partner, 4 matching rail items, 0 mobile | Today selected once in each presentation |
| #partner-summary-heading / #partner-bookings-section / #partner-schedule-section / #partner-pricing-section | Four rail keys all partner. Check-In and Bookings share a target. | Map to today / bookings / schedule / rates respectively. Make Check in an action on eligible arrivals. Put Rates in More if necessary. Keep existing links working. |
| Receptionist /admin/enquiries/ | Plant, enquiries, 0 rail and 0 mobile matches even though page and API accept that role | Show Enquiries within the allowed staff context, one selection. Build a restricted menu from page permissions. Never grant owner access for a menu fix. |
| Owner /admin/enquiries/ | Network, enquiries, 1 rail and 1 mobile | Retain that result |
| Network mobile Bookings | Currently /partner/ | Label it Partner schedule if retaining that destination. Only label a separate network-wide queue Bookings once it exists and has a scoped server query. |
| Partner asks for another station or staff-only page | Needs integration test | Server rejects unauthorised data before render, independent of hidden navigation or query string. |

Proposed mapping for src/lib/admin-workspaces.ts. Retain legacy page keys where other consumers require them.

```ts
const partnerSections = new Map([
  ['#partner-summary-heading', 'partner-today'],
  ['#partner-bookings-section', 'partner-bookings'],
  ['#partner-schedule-section', 'partner-schedule'],
  ['#partner-pricing-section', 'partner-rates'],
])
export function partnerSection(hash: string) {
  return partnerSections.get(hash) ?? 'partner-today'
}
```

Test the actual registry and layout together. The isolated reproduction counted equality matches in source-derived arrays. It did not inspect a rendered login session.

### Owner screen, in reading order

1. **Network overview** with IST date, scope and “Log a call”. Open the existing enquiry intake with phone channel selected. Preserve validation, privacy notice and backend rules. Do not invent a duplicate CRM.
2. **Three linked counts** for new enquiries, requests to change prices and today's confirmed arrivals. Each opens the same filtered dataset counted above it. Introduce a confirmed-arrival metric only after enumerating the actual eligible workflow states. Until then show the precise current definition below.
3. **Needs attention** in the wider left column. Rows expose issue, station or masked reference, age and the permitted action. Start with unhandled enquiries and pending price changes. Add payment evidence and licence review only once their authorised data sources and freshness are tested. Do not combine unrelated records into an untraceable total.
4. **Today by station** in the right column. Separate vehicles, cylinders, remaining quota and holds. Use the server capacity calculation. A missing allocation reading displays “Unavailable”. Use “View schedule” with selected station preserved. On mobile place this after urgent items.
5. **Recent activity** collapsed or lower down. Show reference, station, service date, workflow status and created time. Mask full registrations in summary lists. Limit identifiable detail to authorised operational need. Move finance trends to Finance. Put Plant setup behind the explicit workspace switch with Draft visible.

| Current admin/index.astro:61–104,193–258 | Accurate immediate label | Next implementation |
|---|---|---|
| activePartners and listed | Active partners and listed centres, separately | Define whether categories overlap. Show bookable as a separate eligibility calculation. |
| Pending quotes | Pending price change requests | Link to a filtered approval list with old/new amounts, proposer, effective date and decision history |
| slot_date today IST excluding CANCELLED and EXPIRED | Today’s records including holds | Split confirmed, held and completed. Count vehicles and sum cylinders separately. Test IST midnight and late cancellations. |
| NEW and customer_mobile != ERASED | New enquiries | Derive outstanding only after agreeing which follow-up statuses count. Apply the same erasure filter to detail and exports. |
| Sum of PAID fees across history | Gross paid fees, all time | Put a period and reconciliation basis on Finance. Distinguish gross, refunds, net and station payments. |
| Latest eight by created_at | Recently created | For upcoming arrivals order by service date, slot start and stable tie-breaker. Exclude ineligible statuses. |
| Caught errors converted to zero or [] | Unavailable · Retry | Use a typed result per query. Show zero only for successful empty results. Log a sanitised request ID and query name server-side. |

### Individual workspaces

- **Enquiries.** Default to pipeline with channel, area, station, assigned person if supported, stage and next follow-up. Keep the operator's filters when closing a detail drawer. Move the manual form to Log a call, leaderboard to Reports and erasure to a separately permissioned action. Retain attribution, referrals, consent and duplicate handling. Never let a lead become a confirmed booking through a cosmetic status change.
- **Station management.** Searchable list with state, district, town, onboarding, booking mode and outstanding issues. In the editor group Identity & map → Service area → Vehicles & capacity → Prices & fees → Licence & publication → Staff. Validate per group and again on save. Review before publishing. Show a diff, especially for clones. Never clone account grants, verification history or booking activation by default. Keep unsaved changes visible.
- **Partner.** Put station and date first, next arrival second, then confirmed vehicles and cylinder load. Place the seven-day grid after today's queue. Keep quotas, blackouts, rate requests and operator management in separate sections with capability checks. Preview affected dates and bookings before changing capacity. A rate request is pending until approved. Preserve assigned-station limits on every read and write. For check-in, display only transitions supported by the current service and re-read on conflict.
- **Customer.** Show the next appointment, station contact, directions and tracking first. Then vehicles, due dates, historical bookings, available documents and help. Test a genuine marketplace-format sb_ fixture and a legacy fixture. A membership in the same vehicle family is insufficient authorisation. Where the association is unverified, retain the existing secure tracking flow. Do not link records by typed registration alone.
- **Plant.** Keep setup, reception, testing, certificate, payments, search, equipment, register, records, reminders and vouchers under their own authorised context. Keep hsr-primary DRAFT / LISTED_ONLY. Display a setup checklist using known checks only. Never create a pass result from a file upload or imply an operational HSR facility.
- **Configuration.** Brand, contact and business identity remain in Owner Settings. Operational platform policy stays in Controls. Fees and reconciliation stay in Finance. Link to the owning page instead of creating a second editable copy.
- **Private review.** Add a dedicated authenticated owner-only route if implementing the weekly review. Use the server role policy and a separately protected read endpoint, private/no-store responses and sanitised aggregates. Test logged-out, customer, partner and receptionist denial. Keep it out of public Sites files, HTML, search, source maps, sitemap and static JSON. Never embed repository findings in public JS behind a PIN.


## 8. Routing

**Keep the production URLs.** The redesign changes presentation and the next action. Do not redirect hsrcng.app to a preview, put it in an iframe, or switch the production frontend to a second domain. Route by customer intent. Keep authentication and every transaction on the production application. If a public information site remains separate, use ordinary links with no session or personal data.

| Entry or action | Destination and behaviour |
|---|---|
| / and /hi/ | Render the same HomePage with the appropriate language. Search in place. Provide a normal /stations/ link for full results with non-sensitive structured filters. |
| Centre name, share or search-engine entry | /stations/[slug]/ with the real slug. Preserve ?lang=hi where supported. Use a real anchor even when enhancing with a preview panel. |
| Book selected station | Keep inline booking and /book/[station]/ fallback for eligible stations. Keep /book/ for unselected intent. Preserve /user/book/ behaviour for signed-in customers. A closed or ineligible selection requires an explicit alternative choice. |
| Price comparison | /pricing/ with supported filters. Link back to the same station and selected class. Derive totals from the same policy as the booking. |
| Already booked | Existing secure /booking-status/[token]/ or authorised customer history. Never expose a private bearer link in a public search, share button or referrer. |
| Partner / staff / customer | Keep /partner/, /admin/ and /user/ behind their existing session guards. Preserve /login/ staff intent and safe relative return destinations. Authorise the destination after sign-in. |
| /hsr-plant/ | Current main source describes setup and licensing review. Retain a truthful coming-soon page and any intentional lead path. Review outdated indexed claims separately. No booking CTA for hsr-primary. |

**Existing legacy handling, src/middleware.ts:10–72.** Preserve /en/... stripping and language cookie, /Searchcng and /search-cng → /stations/, /customer → /user/, /app/... → /user/.../, /portal → /login/, /admin/login → /login/?role=staff and /check-expiry/ → /cng/cylinder-test/?action=check-due-date#retest-checker with the Hindi equivalent. The current /directory/* catch-all loses the suffix. Inventory historical valid station links and map confirmed slug equivalents directly before the catch-all. Do not guess an equivalent for unknown paths. Targets with their own query can also discard incoming context. Test precedence, preserve only explicitly supported parameters and reject external return URLs.

For a genuine permanent move, issue one server redirect to the final equivalent URL. Update internal links, canonical, sitemap and reciprocal hreflang together. Test English/Hindi pairs, trailing slashes, legacy aliases, hashes and valid deep links. Do not generate indexable pages for every filter permutation. Keep useful city pages with meaningful local data. Keep admin, auth, booking status and personal pages outside discovery. Never cache the authenticated shell as public HTML. Review Worker cache keys by language and public station version, including invalidation after a price, status or location edit.

## 9. Delivery

### Implementation order and release gates

Each slice should be reviewable and revertible on its own. The order below reflects risk, not an estimate of engineering days.

| Slice | Work | Evidence required before moving on |
|---|---|---|
| 0 · Freeze the baseline | Record HEAD, branch, local changes, AGENTS.md, actual route list, schema/migration history in source, duplicate component owners and differences from §1. Identify any already merged 2B changes. | Route × role × action inventory. Existing behaviour has a named test or manual acceptance case. No conflicting branch copied over current work. |
| 1 · Correctness | Separate patches for onboarding state, price consistency, explicit station choice, terms parity and unavailable metrics. | Red then green local fixtures for each cause. Existing records untouched. Resolve price policy with owner if intentional rounding differs from §6. |
| 2 · Location and navigation | One shared location parser, serializer and predicate. Fix partner section IDs and receptionist workspace resolution. | Round-trip query tests, local/API parity, permitted navigation matrix and permission-denied tests pass. |
| 3 · Foundations | Add semantic aliases, theme initialisation, mark, controls, field errors and status primitives. Pilot on one station row and one admin row. | Both themes, EN/HI, no duplication of theme state. Baseline route behaviour unchanged. |
| 4 · Public pages | Home and directory first. Then detail, pricing, checkout, due check, account, login, fleet, partner entry, guides and policy pages. | Identical selection, price and action across routes. Keyboard, overlay, locale and mobile checks by independent QA. |
| 5 · Workspaces | Shared shell, operator queue, owner overview, CRM, stations, customer history, finance and plant screens in small patches. | Roles cannot cross station boundaries. Every displayed total reconciles with its drill-down. Draft stays draft. |
| 6 · Independent acceptance | Review screenshots, accessible names, contrast, performance, redirects, deployment mapping and rollback plan. | Release owner signs off separately. This blueprint grants no release authority. |

**Rollback.** Keep new presentation opt-in per surface through a server-selected class or the team's existing release mechanism. Avoid rendering two booking forms at once. Remove the class or revert the layout patch if interaction or hydration fails. Keep independent correctness fixes. Any data cleanup needs a separate reviewed plan with mapping, backups, reconciliation and restoration steps. Never reverse a booking by deleting history. A style rollback cannot repair a data migration.

### Test cases for the implementation PR

| ID | Fixture or action | Required result |
|---|---|---|
| GEO-01 | Create Delhi → South Delhi. Change to Haryana. Edit and clone a Rajasthan record. Submit missing or mismatched parent directly to a local handler. | Clear incompatible children, preserve valid edits, show explicit errors, reject invalid writes. No implicit Haryana. |
| GEO-02 | Use §4 grouped rows, aliases, Hindi input, whitespace, identical town names in two states, no coordinates and denied GPS. | Exact selected geography, explained nearby matches, no false distance. Browser history rehydrates the same filters. |
| FIND-01 | Truck + 4 + bookable only + route, then change district and return from detail. Repeat with server mode and throttled responses. | Same eligible IDs and total in both modes. No stale first request overwriting the second. Keep compatible filters and announce any cleared choice. |
| PRICE-01 | One and three cylinders at the example rate, mixed classes, hidden price, quote expired and admin changes fee during checkout. | Shared inclusive display, no silent station change, new consent on material change, previous snapshot unchanged. |
| BOOK-01 | 1, 4, 6 and 7+, payment disabled/enabled, zero fee, expired hold, duplicate retry, cancellation and two users competing for the last capacity. | Correct assisted path, no impossible payment step, atomic allocation, idempotent retry, released capacity exactly once. Exercise real local persistence and triggers. |
| AUTH-01 | Signed out, customer A/B, partner A/B, receptionist, owner and disabled staff using isolated test identities. | Each handler independently enforces scope. No PII or evidence in unauthorised responses, caches, logs or telemetry. No UI-only security. |
| OPS-01 | Simulate D1 error, successful zero, stale data and partial query failure. Compare metric to filtered details at IST midnight. | Distinct error, empty, stale and loaded outcomes. Other panels still work. |
| NAV-01 | Direct link and back/forward through all four partner fragments. Reload compact rail. Open receptionist enquiries. | One correct selection in each applicable menu, retained access boundaries, labelled focus target visible. |
| A11Y-01 | Type Hindi via IME, navigate suggestions with arrows, Enter/Escape, open drawer, open booking, close and return. Zoom and enlarge text. | Do not submit while composing. Visible focus, labelled dialog and close button, correct focus return, no concealed actions or clipped instructions. |
| SEO-01 | Request representative old URLs, current EN/HI routes, invalid slugs, SSR without JS and service failure. | No loops or irrelevant redirects, valid canonical and language pairs, usable station links and failure states. |
| DATA-01 | Update a station's eligibility, price or area on isolated fixtures. Revisit home, directory, detail, pricing and dashboard. | No stale contradictory price or CTA. Past bookings are unchanged. |
| PRIV-01 | Check private routes, attachment links, sign-out, user switch and analytics payloads with synthetic data. | No cached previous user's private data, private URLs in analytics, public evidence access or sensitive fields in structured data. |

**Where to run.** HSR's repository instructions govern coding work. In Codex use local static checks, isolated fixtures, unit/integration tests and source review. No Playwright or browser checks inside Codex. Save verbose logs under .tmp/. Run npm run verify:quiet once before committing, inspect failures and resolve them locally. Check the current script before relying on its migration, lint, typecheck, Vitest and build coverage. No push, merge, deploy or remote D1 commands. These are acceptance instructions, not claims that the suite ran for this report.

**Separate authorised QA outside Codex.** Capture before/after at 320px, 360×800, 390×844, 768×1024, 1280×800 and 1440×900, plus both sides of 767/768 and 1023/1024. Check EN/HI, light/dark, long station names, large type, reduced motion, phone keyboard, safe areas and fixed controls. Compare the same data and viewport. At 390px inspect the initial search viewport, expanded row, bottom sheet and final footer link. At 1440px inspect hero alignment, row baselines, open detail width, admin rail and table scanning. Capture signed-in states only with synthetic accounts and redact identifiers. Review screenshots manually as well as automated checks.

**Quality targets.** WCAG 2.2 AA, including 4.5:1 ordinary text, 3:1 large text and applicable non-text controls, visible focus and reflow. Use 44px as HSR’s preferred tap target. For field data aim at p75 LCP ≤2.5s, INP ≤200ms and CLS ≤0.1 separately for mobile and desktop. These are targets. Record baseline and final results with sample sizes. Avoid a new global JS library for static artwork, duplicate React islands or loading mapping code before it is needed.

**What to measure after an authorised release.** Compare searches with no match, result → detail, eligible result → reservation, reservation → confirmation, failed quotes, assistance click-through and unfinished follow-ups. Record station-level data only where approved and aggregate small samples. A call click is not an answered call. A WhatsApp click is not a booking. Deduplicate confirmations using the backend event. Collect no free-text queries, phone numbers, RCs, precise GPS, receipt URLs or tokens in analytics.

### Skills and tools

| Use when | Recommended capability | Expected output |
|---|---|---|
| Establishing baseline | GitHub connector and product-design:audit | Source-linked findings, role matrix and ranked defects. Use supplied screenshots or code within repository constraints. |
| Implementing a visual reference | product-design:image-to-code for approved screens, product-design:url-to-code for permitted public references | Compare structure and spacing. Here §12 is more precise than screenshot tracing. Adapt existing components. |
| Checking geography | data-analytics:analyze-data-quality and data-analytics:validate-data | Local synthetic alias fixtures, null report, duplicates and before/after counts. No remote database access. |
| Reviewing runtime boundaries | cloudflare:cloudflare and cloudflare:workers-best-practices | Review bindings, cache isolation, error handling and atomic writes against local source. |
| Independent QA | cloudflare:web-perf in an authorised environment consistent with repository rules | Performance trace, identified causes and comparable retest. |
| Updating the demo only | sites:sites | Isolated visual experiments with synthetic data. Keep account, payment and admin functions in HSR. |

These are capability recommendations. An external agent may use equivalent tools if the named skills are absent. Start with source and tests. Do not install a design framework, migrate databases or enable additional integrations just to use a skill.

## 10. Agent instructions

Copy the block with this file into the coding workspace. Replace the requested slice when continuing. The first run is intentionally limited to an inventory and one vertical fix so its effect can be checked.

```text
Work in DeepakOla/HSR. Read AGENTS.md and HSR_Redesign_Engineering_Blueprint.md.
Requested slice = 0, then 1A (station state and district correctness only).
Inspect HEAD, branch, working tree and current changes. Compare relevant code with 464a71e
and verify whether 0770274 or equivalent changes are already present. Respect local work.
Report conflicts and superseded findings. Do not overwrite another branch or revert unrelated changes.

Before editing, trace UI -> request -> server validation -> persistence -> public output -> cache.
Only for slice 1A, inspect admin/stations, its API, station projections, station-location aliases and fixtures.
Write failing tests for create/edit/clone, non-Haryana state, blank state and incompatible district.
Replace hidden Haryana with visible labelled fields. Preserve existing valid values. Add server
validation using a reviewed source of valid relationships. If coverage is incomplete, support
review of unknown legacy values without inventing a district or silently rewriting stored rows.
Do not restrict all of India to the current eight district labels. Keep existing approval checks.
Prove the resulting public view on local fixtures. No production backfill.

For later slices use the approved visual reference in sections 5 and 12, reuse the original SVG
logos and actual components, and meet the corresponding acceptance rows in section 9.
Preserve EN/HI, theme preferences, SEO, role and station scope, phone/WhatsApp separation,
GST-inclusive display, Rewari-first sorting, dynamic fees, atomic capacity and booking snapshots.
Keep hsr-primary DRAFT / LISTED_ONLY. No static station data, demo JS or hardcoded partner fallback.
Never make owner review data public.

Only local source checks and isolated tests inside Codex. No browser or Playwright in Codex.
No remote D1, push, merge or deploy. Store verbose logs in .tmp/. Follow AGENTS.md verification
before any separately authorised local commit. Stop after the requested slice.
Return current evidence, root cause, changed files, tests with actual results, limitations,
remaining external QA, rollback and next smallest patch. Never mark an unrun test passed.
```

**Follow-up tasks.** Keep the same constraints. Replace the requested slice and the entire 1A-specific paragraph with the relevant task below.

- **1B–1D.** Remove conflicting display rounding. Verify class and quantity parity. Remove automatic substitution for an explicit unavailable station. Reconcile the consent branch and server policy separately. Make dashboard errors distinguishable from zero. Use independent patches.
- **2A.** Implement §4 on the homepage and directory using a shared pure module. Demonstrate local/API equivalence and query round trips. Preserve city pages, service coverage and assisted demand capture.
- **2B navigation.** Implement §7 registry and section resolution. Include a test proving the original four/zero failure and the corrected one/one result. This task label does not refer to the Git branch.
- **3–4.** Extract §12 into an isolated folder. Build the shared theme adapter and a single real results row before applying the rest of §6. Report every remaining hardcoded colour by ownership. Keep demo scripts out of the production bundle.
- **5.** Start with the operator’s next arrival and the owner’s new enquiries. Trace each action to an authorised handler. Refactor the remaining workspaces individually. Do not add new reporting endpoints without explicit scope and tests.
- **6.** Collect independent QA evidence, review unresolved issues and mark each gate pass, fail or unconfirmed. Provide a release recommendation without deploying.


## 11. Sources

The internal code links below require repository access. The pin keeps line references stable. Public pages, the two concept links, supplied files and runtime evidence are described in §1. All design dimensions outside the measured preview are recommendations.

- [AGENTS.md](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/AGENTS.md)
- [src/worker.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/worker.ts)
- [src/middleware.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/middleware.ts)
- [src/layouts/BaseLayout.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/layouts/BaseLayout.astro)
- [src/layouts/AdminLayout.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/layouts/AdminLayout.astro)
- [src/layouts/CustomerLayout.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/layouts/CustomerLayout.astro)
- [src/styles/design-tokens.css](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/styles/design-tokens.css)
- [src/styles/admin.css](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/styles/admin.css)
- [src/pages/admin/index.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/admin/index.astro)
- [src/pages/admin/stations.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/admin/stations.astro)
- [src/pages/partner/index.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/partner/index.astro)
- [src/pages/admin/enquiries.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/admin/enquiries.astro)
- [src/components/HomePage.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/components/HomePage.astro)
- [src/components/stations/StationFinder.tsx](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/components/stations/StationFinder.tsx)
- [src/components/booking/InlineBooking.tsx](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/components/booking/InlineBooking.tsx)
- [src/pages/pricing.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/pricing.astro)
- [src/pages/login/index.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/login/index.astro)
- [src/lib/stations-public.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/lib/stations-public.ts)
- [src/lib/station-pricing.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/lib/station-pricing.ts)
- [src/pages/api/admin/stations.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/api/admin/stations.ts)
- [src/pages/api/booking/reserve-slot.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/api/booking/reserve-slot.ts)
- [src/pages/stations/\[slug\].astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/stations/%5Bslug%5D.astro)
- [src/lib/admin-workspaces.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/lib/admin-workspaces.ts)
- [src/pages/hsr-plant/index.astro](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/hsr-plant/index.astro)
- [src/lib/booking-status.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/lib/booking-status.ts)
- [src/pages/api/partner/schedule.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/api/partner/schedule.ts)
- [src/pages/api/admin/enquiries.ts](https://github.com/DeepakOla/HSR/blob/464a71e895df60b98598d8de717bb9250d5cac10/src/pages/api/admin/enquiries.ts)

### External references and their scope

- [W3C combobox pattern](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/) and [modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) for the location picker, booking sheet and focus return.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for accessible contrast, input, focus and reflow. [Web Vitals](https://web.dev/articles/vitals) for field-performance thresholds.
- [Astro styling](https://docs.astro.build/en/guides/styling/) for scoped components and global token ownership. [D1 database API](https://developers.cloudflare.com/d1/worker-api/d1-database/) for Worker binding behaviour. Neither establishes the deployed commit.
- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) for least privilege and checking authorisation on each request.
- [Google URL moves](https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes) and [localised pages](https://developers.google.com/search/docs/specialty/international/localized-versions) for permanent mappings and alternate language links.
- [PESO published rules, Rule 35](https://www.peso.gov.in/sites/default/files/2025-04/26250%20%281%29.pdf#page=29) for the CNG periodic-testing reference. Verify the applicable current rule, cylinder type and recorded test date before making personalised statements. This does not verify a station licence.

## 12. Copy pack

These five files are the original visual references from the complete preview. The SVGs can be copied as decorative images after review. Proposed destination is public/images/hsr/. Use an image element with empty alt text for decorative art and reserve its aspect ratio. Keep the actual HSR logo assets in production. Use the two stylesheets for comparison in the order base.css then site.css. They contain broad selectors, resets and demo-specific breakpoints. **Do not import them globally.** Port individual rules to their actual owners using §5. Ignore any mock interaction styling that conflicts with the production state machine.

Save the Markdown at the repository root for this optional extraction step. Run the following Python 3 code from that directory in a clean local workspace. It writes only the five allowlisted references to a new .tmp/hsr-reference directory. It stops if that directory already exists or a checksum differs. A rich-text copy may change whitespace. Download the original Markdown.

```python
from pathlib import Path
import hashlib, re

source = Path("HSR_Redesign_Engineering_Blueprint.md").read_bytes()
out = Path(".tmp/hsr-reference")
assets = {}
for name in ("road.svg", "fleet.svg", "station.svg", "base.css", "site.css"):
    marker = b"<!-- HSR-ASSET " + re.escape(name.encode()) + rb" (\d+) ([0-9a-f]{64}) -->\n\x60{3}(?:svg|css)\n"
    found = re.search(marker, source)
    if not found:
        raise ValueError(name)
    data = source[found.end():found.end()+int(found[1])]
    if hashlib.sha256(data).hexdigest().encode() != found[2]:
        raise ValueError("Checksum mismatch " + name)
    assets[name] = data
out.mkdir(parents=True, exist_ok=False)
for name, data in assets.items():
    (out / name).write_bytes(data)
```


### road.svg

<!-- HSR-ASSET road.svg 4440 e33820f2d8d407cc019b013c747f1e566855f864ba1e1e9af034215a73da94bd -->
```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 430">
<defs>
<linearGradient id="fog"><stop stop-color="#f8f6ed"/><stop offset="1" stop-color="#f8f6ed" stop-opacity="0"/></linearGradient>
<linearGradient id="paint" x2="0" y2="1"><stop stop-color="#fffef6"/><stop offset=".54" stop-color="#fffef6"/><stop offset=".55" stop-color="#e8eee6"/><stop offset="1" stop-color="#b4c7be"/></linearGradient>
<linearGradient id="glass" x2=".7" y2="1"><stop stop-color="#51837c"/><stop offset="1" stop-color="#133d38"/></linearGradient>
<g id="wheel"><circle r="37" fill="#102f2e"/><circle r="30" fill="#27433f" stroke="#0c2625" stroke-width="3"/><circle r="23" fill="#adbfba"/><circle r="16" stroke="#25433f" stroke-width="9" stroke-dasharray="6 5.17" fill="#dee1d6"/><circle r="6" fill="#577570"/></g>
<g id="tree"><path d="M0 0l-3-46h7L2 0" fill="#344e3e"/><path d="M-7-23q-31 5-21-19-8-13 8-17 1-21 25-16 15-6 19 16 22 12 5 23 3 19-36 13" fill="#5f865f"/><path d="M-22-41q28 12 48-12 18 34-28 31-20 2-20-19" fill="#396849"/></g>
<g id="post" stroke="#466d5c" stroke-width="2" fill="none"><path d="M0 0 19-141 38 0M8-60h22L5-33h28L8-60 26-87H12l18 27M13-98h-17l16-8h14l16 8H25M15-120H2l16-7h4l14 7H23"/></g>
<pattern id="bar" width="66" height="20" patternUnits="userSpaceOnUse"><path fill="#f2be43" d="M0 0h66v20H0z"/><path fill="#24423b" d="M4 20 16 0h31L35 20z"/></pattern>
</defs>
<circle cx="442" cy="152" r="108" fill="#ffce5b"/>
<path fill="#fffef9" d="M120 145q22-17 58-15 50-55 101-9 43-3 75 24M461 92q23-17 42-12 47-40 82 5l63 7"/>
<g stroke="#36504a" stroke-width="2" fill="none"><path d="M268 65q11 0 16 8 1-9 13-12m-56 36q7-1 12 5 3-7 11-8m43-6q8-2 12 4 2-6 10-8"/></g>
<path fill="#c3d3b8" d="M0 230 154 186 222 201 317 175 429 212 630 153 780 189 820 179V320H0"/>
<g fill="#a1baaa"><path d="M80 244v-46h30v-17h34v46h22v-62h37v51h7v-38h32v33h32v-49h20v54h55v-15h38v30h90v-39h32v10h23v-37h37v71h212v52H80"/></g>
<use href="#post" transform="translate(466 250) scale(.8)"/><use href="#post" transform="translate(745 253) scale(1.25)"/>
<path stroke="#74918a" fill="none" d="M160 134q180 100 308 20 152 53 279-51l100 25M160 150q180 100 303 21 152 60 277-40l100 17"/>
<path fill="#87a66a" d="M0 248q290-44 458-8t362-26v90H0"/>
<use href="#tree" x="733" y="269"/><use href="#tree" transform="translate(793 260) scale(1.65)"/><use href="#tree" x="364" y="280"/><use href="#tree" transform="translate(182 264) scale(.66)"/>
<path stroke="#496158" stroke-width="8" d="M569 132v146M694 132v146"/><rect x="526" y="48" width="212" height="115" rx="6" fill="#125442"/><rect x="531" y="53" width="202" height="105" rx="3" stroke="#fff" stroke-width="2" fill="none"/>
<g font-family="Arial,sans-serif" fill="#fff" font-size="23" font-weight="bold"><text x="549" y="90">Gurugram</text><text x="549" y="141">Rewari</text></g>
<path stroke="#fff" stroke-width="4" fill="none" d="M700 94V67l-10 11m10-11 10 11m-21 63 20-20h-15m15 0v15"/><path stroke="#eee" d="M531 105h202"/>
<path fill="#59716a" d="M0 286 820 262V430H0z"/><path fill="url(#bar)" d="M0 269H820v19H0z"/><path fill="#f3ecce" d="M0 302 820 293v4M0 399l210-9h90l-181 9m286-11 154-7h90l-141 7m191-14 121-6v6z"/>
<ellipse cx="452" cy="365" rx="265" ry="12" fill="#1e413b"/>
<g transform="translate(190 -6)">
<path fill="#102c2b" d="M35 343v-40h443v43l-31 6H58z"/>
<path fill="url(#paint)" stroke="#35564e" stroke-width="2" d="M23 328l3-46 7-14-7-17 60-12 69-44q24-16 140-10 40 1 119 63l76 18q25 6 30 33l3 24-11 20-43 4q-2-54-46-54-46 0-46 55H161q0-55-47-55-46 0-46 54l-42-7z"/>
<path fill="url(#glass)" stroke="#193c37" stroke-width="4" d="M100 242l65-41q13-10 111-8 39 0 109 54z"/>
<path fill="#7ea19a" d="M295 191q30 4 111 58l-18-1zM115 240l54-34 30-8-35 43zM235 241l43-44h10l-45 45z"/>
<path stroke="#193832" stroke-width="11" d="M239 194l-6 51M155 207l-4 35"/>
<path stroke="#819c93" fill="none" d="M155 247q-17 11 24 90h173q12-11 11-83M239 248l9 89m-86-13h190"/>
<path fill="#f6af24" d="M38 277l423 7 5 5-426-5z"/><path fill="#174439" d="M344 246q-21-23 12-18 15 3 12 17l-14 6M160 256h24v5h-24zM254 257h24v5h-24z"/>
<path fill="#be4937" d="M26 270l47 5 13 15-60-7z"/><path fill="#fff" stroke="#819b92" d="M447 272l50 4 14 16-40-4z"/>
<path fill="#1c3936" d="M466 307l55-5-3 26-46 2zM166 341h207v6H166z"/><path fill="#ffbd37" d="M485 312h31v10h-31z"/>
<use href="#wheel" x="114" y="334"/><use href="#wheel" x="423" y="334"/>
</g><path fill="url(#fog)" d="M0 0h262v430H0z"/>
</svg>

```

### fleet.svg

<!-- HSR-ASSET fleet.svg 1287 635f2165a745274049380174e331d633b48709619b07b3432826a6823530c756 -->
```svg
<svg viewBox="0 0 540 130" xmlns="http://www.w3.org/2000/svg">
<defs><g id="w"><circle r="14" fill="#0f2925"/><circle r="8" fill="#a3bab0"/><circle r="4" fill="#193b36"/></g></defs>
<path fill="#226351" d="M0 104V72l40-8 83 18 143-35 121 20 153-37v90z"/><circle cx="461" cy="58" r="39" fill="#ffcc62"/><path fill="#679181" d="M0 90l190-13 130 18 220-29v50H0"/>
<path fill="#102d28" d="M0 109h540v21H0z"/><path stroke-dasharray="54 24" stroke="#fff4cd" stroke-width="2" d="M0 121h540"/>
<g transform="translate(50 96)"><path fill="#df9760" d="M0-79h184V0H0z"/><path stroke="#af6645" stroke-width="69" stroke-dasharray="3 10" d="M8-40h169"/><path d="M190-64h43l21 32V0h-64z" fill="#ffdc8d"/><path fill="#183b35" d="M200-55h29l15 23h-44z"/><path stroke="#233f3a" stroke-width="9" d="M-5 0h261"/><path stroke="#fce8ae" stroke-width="4" d="M0-15h184"/><use href="#w" x="24"/><use href="#w" x="55"/><use href="#w" x="159"/><use href="#w" x="224"/></g>
<g transform="translate(338 100)"><path fill="#f2f1df" d="M0 0v-25l15-8 31-24h64l35 26 34 10 5 21Z"/><path fill="#215248" d="M30-31l20-20h26v20zm52 0v-20h25l24 20z"/><path stroke="#ffbd53" stroke-width="4" d="M2-17h173"/><use href="#w" transform="translate(33 0) scale(.8)"/><use href="#w" transform="translate(146 0) scale(.8)"/></g></svg>

```

### station.svg

<!-- HSR-ASSET station.svg 1040 c43cdd394a392cc9cd0dc5e5aa8c6ad42ede26f079cff71af5ee7fe43a1501e6 -->
```svg
<svg viewBox="0 0 540 130" xmlns="http://www.w3.org/2000/svg"><path fill="#e6d3a6" d="M0 105V65l120-19 160 38 180-21 80-30v80z"/><path fill="#89a67c" d="M0 104V80l240-10 300 18v30z"/>
<g fill="#45755a"><ellipse cx="80" cy="71" rx="19" ry="40"/><ellipse cx="460" cy="63" rx="23" ry="53"/><ellipse cx="501" cy="76" rx="16" ry="32"/><ellipse cx="38" cy="80" rx="16" ry="27"/></g>
<path fill="#fdfbf3" d="M115 34h310v80H115z"/><path fill="#b8c6b7" d="M115 34h72v80h-72z"/><path fill="#147355" d="M101 20h338v24H101z"/><path stroke="#e7aa33" stroke-width="5" d="M101 44h338"/><path fill="#193e37" d="M207 57h88v57h-88zm110 0h88v57h-88z"/><path fill="#608074" d="M207 57h88v17h-88zm110 0h88v17h-88zM127 57h48v27h-48z"/><path stroke="#bacdc0" stroke-width="2" d="M207 63h88m-88 6h88m22-6h88m-88 6h88M151 57v27M127 70h48"/><path fill="#b8b99f" d="M0 108h540v22H0z"/><path fill="#e7e4cd" d="M207 108h198l48 22H151z"/><path fill="#cc6540" d="M185 114l7-22 7 22zm227 0 7-22 7 22z"/><path stroke="white" stroke-width="3" d="M188 105h9m217 0h9"/></svg>

```

### base.css

<!-- HSR-ASSET base.css 6239 2b7ea145e80f2c9aebe2b0386c0181f61915842c078ddc0a2b89fdb0640c7b57 -->
```css
*{box-sizing:border-box}body{margin:0;color:#132f2a;font:16px/1.46 Arial,sans-serif;background:#fff}a,button,select{cursor:pointer;color:inherit}a{text-decoration:none}a:hover{text-decoration:underline}button,input,select{font:inherit;border:0;background:none;padding:0}svg{width:21px;height:21px;flex:none;vertical-align:middle;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}.wrap{width:min(1160px,90%);margin:auto}header,nav,.line,.logo,.action,.bar,summary,footer,.filter{display:flex;align-items:center;gap:12px}header{height:82px;justify-content:space-between}.logo{gap:9px;line-height:1;color:#006047}.logo strong{font:bold italic 38px/.9 Arial;letter-spacing:-3px;transform:skew(-6deg)}.logo span{font-size:12px;letter-spacing:.5px;font-weight:800;border-left:1px solid #bbccc4;padding-left:9px;line-height:1.12}nav{gap:32px;font-weight:600;font-size:15px}.action{border-radius:9px;padding:13px 20px;color:white;background:#006349;font-weight:600;justify-content:center;gap:9px}.action:hover{background:#104334;text-decoration:none}header .action{padding:11px 16px}header button{font-size:17px;font-weight:bold}header .line{gap:24px}.hero{background:#f8f6ed;overflow:hidden}.intro{position:relative;isolation:isolate;padding:65px 0 105px}.road{position:absolute;right:calc((100% - 100vw)/2);bottom:0;z-index:-1;width:62vw;max-width:855px}.eyebrow{color:#006349;font-size:14px;letter-spacing:1.7px;font-weight:700;display:flex;align-items:center;gap:12px}.eyebrow:before{content:"";width:32px;height:3px;background:#dfa422}h1,h2,h3,p{margin:0}h1{font-size:clamp(50px,4.9vw,74px);letter-spacing:-.056em;line-height:1.03;margin:20px 0}h1 em{color:#006349;font-style:normal}.intro p{max-width:min(40%,430px);font-size:19px;color:#455b53}.bar{position:relative;margin-top:-56px;background:white;box-shadow:0 9px 28px #193d3014;border:1px solid #dedfd7;border-radius:16px;padding:22px;gap:0}.bar label{display:flex;align-items:center;gap:15px;flex:1;min-width:0;padding:0 22px;border-left:1px solid #dcded7}.bar label:first-child{flex:1.46;border:none;padding-left:5px}.bar svg{color:#00744f;width:25px;height:25px}.bar label div{width:100%;min-width:0}.bar small{display:block;font-size:14px;color:#65736d;margin-bottom:3px}select,input{width:100%;font-weight:600;color:#152f27;min-width:0}input::placeholder{color:#68766f;font-weight:400}.bar .action{padding:18px 24px}.bar button svg{color:white;width:20px}.results{margin:47px 0 20px;justify-content:space-between}h2{font-size:32px;letter-spacing:-1.2px}.count{color:#68766f;font-size:16px;font-weight:400;letter-spacing:0}#only{accent-color:#006349;width:18px;height:18px}.filter{gap:8px;font-size:15px}.sort{width:auto;font-size:15px;border:1px solid #d7ded7;padding:10px;border-radius:8px}.station{display:grid;grid-template-columns:2fr 1.13fr 1fr 155px;gap:16px;align-items:center;padding:25px 0;border-top:1px solid #dfe4de}.station h3{font-size:21px;letter-spacing:-.55px}.station p,.note{font-size:14px;color:#5c6d65;margin-top:5px}.station b{font-size:20px}.station .action{font-size:15px;padding:12px 8px}.outline{background:white;color:#085e48;border:1px solid #91b8a9}.outline:hover{background:#eef6ef}.status{font-size:14px;color:#526560;font-weight:600}.online{color:#007450}.warn{color:#915a07}.status:before{content:'';display:inline-block;vertical-align:2px;margin-right:7px;border-radius:50%;width:8px;height:8px;background:currentColor}.help{background:#ecf4ee;padding:28px;margin:32px 0;border-radius:12px;justify-content:space-between}.help h3{font-size:22px;letter-spacing:-.5px}.help p{margin-top:5px}.note a,footer a{color:#006349;text-decoration:underline}footer{border-top:1px solid #dde2db;padding:28px 0 42px;justify-content:space-between;flex-wrap:wrap;font-size:15px}html:lang(hi) h1{letter-spacing:-.03em;line-height:1.2;font-size:clamp(44px,4.3vw,66px)}html:lang(hi) h2,html:lang(hi) h3{letter-spacing:0}#reset{color:#006349;text-decoration:underline;margin-left:8px}
@media(min-width:1610px){.road{right:-220px}.hero{max-width:1600px;margin:auto}}
@media(max-width:1100px){.bar label{padding:0 12px;gap:7px}.bar .action{padding:16px}.bar{padding:18px}.intro p{max-width:40%;font-size:17px}nav{gap:16px}.station{grid-template-columns:1.6fr 1fr 1fr 135px}.intro{padding:50px 0 96px}}
@media(max-width:910px){nav{display:none}.bar label svg{display:none}.bar label:first-child{flex:1.2}.bar .action{font-size:15px}.results{align-items:start;flex-direction:column}.station{grid-template-columns:1.5fr 1fr}.station .action{justify-self:end;width:155px}.station>div:nth-child(3){grid-area:1/2;text-align:right}.intro h1{font-size:44px}.road{width:61vw;bottom:26px}.help{align-items:start;flex-direction:column}}
@media(max-width:700px){.wrap{width:calc(100% - 32px)}header{height:66px}header .line{gap:12px}header .action{padding:9px 10px;font-size:14px}.logo strong{font-size:28px}.logo span{font-size:10px;padding-left:5px}.logo{gap:5px}header button{font-size:15px}header button svg{display:none}.intro{padding:28px 0 0}.intro h1,html:lang(hi) h1{font-size:clamp(35px,9.9vw,47px);margin:12px 0}.intro p{font-size:16px;max-width:none}.eyebrow{font-size:12px}.road{width:94%;bottom:0;position:relative;display:block;right:auto;margin:-3px -16px 0 auto}.bar{margin-top:-19px;display:grid;grid-template-columns:1fr 1fr;padding:14px 16px;gap:13px 0}.bar label:first-child,.bar button{grid-column:span 2}.bar label:first-child{border-bottom:1px solid #ddd;padding:0 0 11px}.bar label:nth-child(2){border:none;padding:0 10px 0 0}.bar label:nth-child(3){padding:0 0 0 12px}.bar label:first-child svg{display:block}.bar .action{padding:13px}.results{margin:30px 0 14px}.results .line{justify-content:space-between;width:100%;flex-wrap:wrap}.sort,.filter{font-size:14px}h2{font-size:26px}.station{gap:14px 8px;padding:20px 0;grid-template-columns:1.2fr 1fr}.station .action{width:100%;font-size:14px}.station h3,.station b{font-size:18px}.status,.station p{font-size:13px}.help{padding:20px}.help .line{flex-wrap:wrap}.help .action{padding:11px 12px}.count{font-size:14px}}
@media(max-width:370px){header .action svg{display:none}.bar label:first-child svg{display:none}.station .action{gap:4px}.station svg{width:16px}}

```

### site.css

<!-- HSR-ASSET site.css 9475 1fd9c86255c475014b4d3b6e7f148e34bbfa3bea5cf22895f956c43dabeb1b70 -->
```css
:root{--paper:#fff;--ink:#132f2a;--green:#006349;--line:#dbe3df;--sub:#536860;--tint:#f1f6f2;--cream:#f8f6ed;scroll-padding-top:18px}
.dark{--paper:#112521;--ink:#f3f8f4;--green:#81dfbc;--line:#39524a;--sub:#b6cdc3;--tint:#19342d;--cream:#223b32;color-scheme:dark}
body,.bar,dialog{background:var(--paper);color:var(--ink)}.bar select,input,.filter,select{color:var(--ink)}input::placeholder,.bar small,.station p,.note,.count,.status,.quiet,.lead{color:var(--sub)}.action{color:white}.outline,.note a,.online,.link,.more,.steps b,.textlink,.dark .eyebrow,.dark h1 em{color:var(--green)}.outline,.outline:hover{background:var(--paper)}.outline:hover{background:var(--tint)}.dark .hero,.dark .intro{background:#102a23}.dark .road{mask-image:linear-gradient(90deg,transparent,#000 40%);opacity:.7}.dark .intro p{color:white}.dark .road{filter:brightness(.7)}.warn{color:#95610d}.dark .warn{color:#ffca72}.logo img{width:135px;height:auto}.dark .day,.night{display:none}.dark .night{display:block}
header{gap:16px}header .line{gap:16px}header nav{gap:25px}header button{padding:7px 2px}#theme,#menu{display:grid;place-items:center;min-width:32px;min-height:42px}#menu{display:none}#mobileNav{display:grid;padding:12px 5%;grid-template-columns:1fr 1fr;gap:6px;border-top:1px solid var(--line)}#mobileNav a{padding:10px 0;font-weight:600}[hidden]{display:none!important}
.bar,.bar label,.sort,.station,.intro,.bar label:first-child{border-color:var(--line)}.bar label:first-child{flex:1.55}.road{width:min(62vw,850px)}.bar{margin-top:-51px}.tools,.links,.inline{display:flex;align-items:center;flex-wrap:wrap;gap:20px}.tools{margin-top:18px;font-size:15px;gap:24px}.tools button,.tools a,.link,.more,.textlink{font-weight:600}.tools svg{width:18px;margin-right:5px}.tools a:last-child{margin-left:auto}.tools button:hover,.link:hover,.more:hover{text-decoration:underline}
#advanced{padding:18px;background:var(--tint);margin-top:12px;display:grid;grid-template-columns:1fr 1fr 2fr;gap:20px;border-radius:12px}#advanced select{display:block;background:var(--paper);padding:10px;border-radius:7px;margin-top:5px}#advanced label{min-width:0}
.results{margin:35px 0 16px}.station{padding:21px 0;grid-template-columns:2fr 1fr 1fr 155px}.station h3{font-size:20px}.station .more{font-size:14px}.secondary{font-size:14px;margin-top:4px;color:var(--sub)}.detail{grid-column:1/-1;padding:18px;background:var(--tint);border-radius:10px;font-size:15px}.detail .links{margin-top:10px;font-weight:bold;color:var(--green)}.station .status{display:block}.station .action{min-height:46px}.end{border-top:1px solid var(--line);padding:22px 0 50px}.end .line{justify-content:center;flex-wrap:wrap}.end .note{text-align:center;margin:18px auto 0;max-width:730px}.note{line-height:1.55}.empty{padding:30px 0;border-top:1px solid var(--line)}.empty p{margin:10px 0}
h2{line-height:1.16;letter-spacing:-.04em}h3{line-height:1.25}.block{padding:68px 0}.tinted{background:var(--tint)}.lead{font-size:17px;max-width:550px;line-height:1.55;margin:13px 0 22px}.split{display:grid;grid-template-columns:1fr 1fr;gap:54px;align-items:center}.over{font-size:13px;color:var(--green);text-transform:uppercase;font-weight:700;letter-spacing:1.5px;margin-bottom:15px}.block h2{font-size:clamp(30px,3vw,42px)}.datebox{padding:26px 28px;background:var(--paper);border-radius:15px;border:1px solid var(--line)}.datebox input{border:1px solid var(--line);border-radius:8px;padding:12px;margin:10px 0;background:var(--paper);min-height:46px}.datebox output{display:block;font-size:18px;font-weight:bold;color:var(--green);margin:8px 0}.datebox input{max-width:100%}.steps{display:grid;grid-template-columns:repeat(5,1fr);list-style:none;padding:0;gap:24px;margin:38px 0 0;counter-reset:steps}.steps li{counter-increment:steps;position:relative;border-top:2px solid var(--line);padding-top:22px}.steps li:before{content:'0' counter(steps);position:absolute;right:4px;top:22px;font-weight:bold;color:var(--sub);font-size:14px}.steps svg{width:40px;height:40px;color:var(--green);stroke-width:1.45}.steps h3{margin:16px 0 8px;font-size:19px}.steps p,details p{color:var(--sub);line-height:1.55}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:22px}.tile{background:#0d493b;color:white;position:relative;isolation:isolate;border-radius:18px;padding:36px;overflow:hidden;display:flex;flex-direction:column;align-items:flex-start}.tile h2{font-size:31px}.tile p{max-width:410px;margin:12px 0 20px}.tile img{margin:auto -36px -36px;width:calc(100% + 72px);display:block}.tile .action{background:#fff;color:#0e4739}.tile .inline{font-weight:bold;margin-bottom:20px}.tile+.tile{background:#f9eac7;color:#183c32}.tile+.tile .action{color:white;background:#006349}.faq{grid-template-columns:1fr 1.65fr;align-items:start}details{border-bottom:1px solid var(--line)}details:first-child{border-top:1px solid var(--line)}summary{list-style:none;font-size:18px;font-weight:bold;justify-content:space-between;padding:20px 0;cursor:pointer}summary:after{content:'+';font-size:23px;color:var(--green)}details[open] summary:after{content:'−'}details p{padding:0 32px 20px 0}
.guides{display:grid;grid-template-columns:repeat(2,1fr);gap:0 42px;margin-top:25px}.guides a{display:flex;justify-content:space-between;border-top:1px solid var(--line);padding:19px 0;font-weight:bold;gap:15px}.guides svg{flex:none;color:var(--green)}
footer{display:block;background:#0d302a;color:#fff;border:0;padding:48px 0 22px}footer a{color:#e2eee8;text-decoration:none}footer .cols{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;gap:30px}footer .cols>div{display:flex;flex-direction:column;gap:12px}footer img{width:146px}footer p{color:#c4d8d2;max-width:280px;line-height:1.6}footer b{font-size:17px;margin-bottom:5px}.last{margin-top:38px;border-top:1px solid #40645a;display:flex;justify-content:space-between;padding-top:20px;gap:12px;flex-wrap:wrap;color:#cee1d9}
@media(max-width:1100px){header nav{gap:14px}header .line{gap:10px}.logo img{width:115px}header .action{padding:10px}.station{grid-template-columns:1.55fr 1fr 1fr 140px}.steps{gap:16px}.tile{padding:25px}.tile img{width:calc(100% + 50px);margin:auto -25px -25px}}
@media(max-width:980px){header nav{display:none}#menu{display:grid}.split{gap:28px}.steps{grid-template-columns:repeat(3,1fr)}footer .cols{grid-template-columns:1fr 1fr}.pair{gap:14px}.tools{gap:16px}.tile .inline{font-size:15px}.bar label:first-child{flex:1.25}}
@media(max-width:910px){.station{grid-template-columns:1.6fr 1fr}.road{bottom:12px}.tile .inline{gap:12px}.datebox{padding:18px}.intro p{max-width:47%}.station>div:nth-child(3){text-align:right}.station .action{justify-self:end}}
@media(max-width:700px){.wrap{width:calc(100% - 32px)}header .line{gap:8px}header{gap:4px}.logo img{width:98px}.intro p{max-width:none}.road{width:94%;bottom:0}.bar{margin-top:-18px}.bar label:first-child{padding-bottom:7px}.tools{gap:10px 15px;font-size:14px;margin-top:14px}.tools svg{margin-right:3px}.tools a:last-child{margin:0}.tools a,.tools button{min-height:34px;display:flex;align-items:center}.results{margin:24px 0 14px}.station{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:11px 5px}.station h3{font-size:17px;overflow-wrap:anywhere}.station .action{width:100%;font-size:14px}.detail{padding:13px}.detail .links{gap:15px}.secondary{font-size:13px}.bar input,.bar select{min-height:32px}.split,.pair,.steps,.guides,#advanced{grid-template-columns:1fr}.block{padding:42px 0}.end{padding-bottom:32px}.lead{font-size:16px}.steps{margin-top:24px}.steps li{padding:16px 0 0 56px;border-top-width:1px}.steps svg{position:absolute;left:0;top:17px;width:35px}.steps h3{margin:0 30px 4px 0}.steps li:before{top:16px}.tile h2{font-size:27px}.tile{padding:23px}.tile img{width:calc(100% + 46px);margin:auto -23px -23px}.tile .inline{font-size:14px}.inline{gap:14px}.tile .action{padding:12px}.faq{gap:18px}summary{font-size:17px}.datebox{min-width:0}.split>div{min-width:0}footer .cols{grid-template-columns:1fr 1fr;gap:28px 17px}footer .cols>div:first-child,footer .cols>div:last-child{grid-column:span 2}footer{padding:35px 0 20px}footer p{max-width:100%}.dark .road{mask-image:none}.dark .hero{background:#102a23}.dark .road{opacity:.85}.note{font-size:13px}}
@media(max-width:390px){header .action svg{display:none}header .line{gap:6px}.logo img{width:86px}#theme,#menu{min-width:26px}.tools{gap:5px 12px}.bar .action{min-height:46px}.results .line{gap:7px}select.sort{padding:8px 4px}.filter{gap:4px}.station .action{font-size:13px}}
#menu svg,#theme svg{display:block}
@media(max-width:700px){#menu,#theme{width:32px;min-height:44px}#lang{font-size:14px}header .line{gap:6px}.station .more{padding:6px 0}.tools a,.tools button{min-height:40px}.tools{gap:1px 15px}.intro .eyebrow{letter-spacing:.9px}.bar select{height:38px}.bar label:first-child{flex:1}.pair .tile a{min-height:40px;display:inline-flex;align-items:center}}
@media(max-width:360px){header .line{gap:3px}#menu,#theme{width:25px}header .action{padding:9px 6px;font-size:13px}.logo img{width:77px}}
@media(min-width:701px) and (max-width:920px){.road{bottom:28px}.bar .action{padding:14px 10px}}
@media(min-width:921px) and (max-width:1140px){.road{bottom:15px}}
@media(min-width:701px) and (max-width:1140px){.hero{background:linear-gradient(to bottom,#f8f6ed 0 88%,#f8f6ed 100%)}.dark .hero{background:#102a23}}
#guideMatches{padding:14px 0;color:var(--green);font-weight:bold;display:grid;gap:10px}#guideMatches:empty{display:none}

```
