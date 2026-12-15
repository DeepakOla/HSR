# HSR CNG Network — Evidence-Based Product, UX, Data, Security and Engineering Redesign Blueprint

## Executive diagnosis and the correct starting point

The main problem is **not that HSR needs a prettier website**. The deeper problem is that the product currently expresses several competing identities at once: a CNG-testing marketplace/network, a booking platform, a compliance information site, and an apparent HSR-owned physical testing plant. The live homepage describes HSR as a network for comparing PESO-authorized centres, while `/hsr-plant/`, `/en/book/`, `/en/contact/`, the disclaimer and some footer material present “HSR Green Energy Testing Station”, “Flagship Plant”, “Precision Hydro Test Station”, a Rewari facility and direct certification/testing language. citeturn873649search2turn873649search1turn422647search2turn873649search12turn422647search3

That identity conflict should be fixed **before a large UI redesign**, because otherwise every new screen, dashboard, database table, SEO page and AI-generated component will encode the same ambiguity more attractively. Your stated business model is clearer: **HSR is the discovery, booking and coordination network; testing and certification are performed by participating testing stations holding appropriate PESO permission.** Your supplied project baseline also requires `hsr-primary` to remain `DRAFT / LISTED_ONLY`. I would therefore make that boundary an architectural invariant, not just marketing copy.

The live public product already contains several useful elements worth retaining. The station directory clearly distinguishes booking-enabled centres from listings, exposes location/vehicle/cylinder filters, and now labels the fallback contact action as **“WhatsApp HSR Desk”** rather than pretending that the user is messaging the station. That previously identified UX ambiguity appears corrected on the public directory. citeturn873649search0turn422647search4 The site also already has meaningful Hindi coverage: `/hi/` and `?lang=hi` station pages are crawlable and contain substantial translated content, rather than only translated navigation. citeturn422647search0turn873649search5

The most important live problem is still the marketplace/plant contradiction. For example, the network homepage says users compare authorised centres, while `/hsr-plant/` says **“Flagship Plant”** and advertises “instant digital Form C certification”; `/en/book/` brands itself as “HSR Green Energy Testing Station” and later “HSR Green Energy Precision Hydro Test Station”. citeturn873649search2turn873649search1turn422647search2 This is not a cosmetic inconsistency. It creates legal-claim risk, SEO entity confusion, customer uncertainty over who performs the service, and data-model confusion over whether HSR is a platform tenant or an operating station.

My starting sequence would therefore be:

| Order | What is fixed | Why it comes first |
|---|---|---|
| **P0-A** | Product truth and domain boundaries | Prevents every later screen and schema from encoding the wrong business |
| **P0-B** | D1 data ownership and CRM model | Prevents duplicate contacts/leads/bookings and new Zoho dependency |
| **P0-C** | User journeys + information architecture | Prevents random screen growth and dashboard overcrowding |
| **P0-D** | Design system + responsive/localisation contract | Prevents recurring mobile/desktop and Hindi/English mismatch |
| **P0-E** | Auth/RBAC/API/security gates | Prevents multi-station data leakage as partner usage grows |
| **P1** | Public UI rebuild incrementally on existing routes/components | Improves customer experience without rewriting working infrastructure |
| **P1** | Partner/staff operations shell and CRM UI | Turns D1 into an operational system rather than only backend storage |
| **P1** | SEO/local landing architecture | Builds search acquisition on top of stable product truth |
| **P2** | Telegram automation, general WhatsApp inbox, queues, telephony | Add only after core workflows are stable |
| **Deferred** | AI voice agents, advanced automation, new CRMs, elaborate integrations | They increase surface area before the core operating model is proven |

The recommendation is therefore **incremental refactor, not a clean-sheet rebuild**. The current live site already has station discovery, content, Hindi pages, booking UI, policies and searchable station data. A rewrite would create unnecessary regression risk in SEO, routing, booking and deployment while failing to solve the underlying domain ambiguity. Google explicitly recommends maintaining mobile/desktop parity and carefully handling redirects, canonicals and sitemaps during site changes, which makes an incremental path safer for an already indexed property. citeturn557761search3turn557761search5

### Access and verification limits

I could inspect the **current publicly crawlable live site**, official Google, PESO, MeitY, Cloudflare, OWASP and OpenAI documentation. I could not obtain authenticated access in this research session to your GitHub repository, private branch contents, Cloudflare dashboard, production D1 rows, Worker bindings, R2 bucket, GitHub Actions logs or deployment history. The public GitHub repository/file URLs also did not resolve through the available research interface, so I cannot honestly certify that `b1113238f5aaeb94433f75c2f11576d5f7d05683` remains the feature-branch HEAD, nor independently reread `CURRENT_STATUS.md`, `DECISIONS.md`, `architecture.md`, `deployment.md` or `security.md` today. The branch/commit/A4 state in your supplied baseline should therefore be treated as the **last known verified repository state**, not as a fresh verification.

Likewise, this environment cannot take arbitrary live-browser screenshots of normal webpages, so I cannot perform a defensible pixel-level mobile-versus-desktop screenshot comparison. The UX findings below are based on current crawl-rendered page structure, copy, interaction inventory and route behaviour. Visual breakpoint, tap-target, clipping, scrolling and motion checks belong in the first implementation sprint using Playwright screenshots at fixed device widths.

## Product architecture, user journeys and dashboards

HSR should become **one product with one identity, one source of truth and one application shell**, but with sharply separated workspaces. I would not create two applications called “HSR CNG Testing Network” and “HSR Plant.” That almost guarantees duplicate data, competing navigation, duplicated auth and future reconciliation work.

The product model should instead be:

**HSR Network**
→ public discovery / education / lead capture / booking coordination  
→ **Participating station**
→ performs physical test, records outcome and issues its authorised documentation  
→ **HSR operations**
→ coordinates enquiries, bookings, partner data quality, support and exceptions.

If HSR later legally operates a licensed plant, that facility should simply become a normal `station` tenant in the marketplace with its own verified licence and booking state. Until then, the special “HSR Plant” concept should not exist as a production business entity. Your explicit `hsr-primary = DRAFT / LISTED_ONLY` rule should be enforced server-side and protected by tests.

The current public site already contains the right top-level customer jobs: find a testing centre, understand the three-year test requirement, compare price, check due date, book, call, WhatsApp and obtain fleet support. citeturn873649search2turn873649search0turn873649search11 The problem is that these jobs are spread through pages carrying different entity identities.

I would replace the current public information architecture with this conceptual flow:

```text
Google / WhatsApp / Direct
        │
        ▼
HSR Network Home
        │
        ├── Find a testing centre ──► Search/filters ──► Station detail
        │                                  │
        │                                  ├─ Booking enabled ─► Choose slot
        │                                  │                    ├─ contact/vehicle
        │                                  │                    ├─ consent
        │                                  │                    └─ booking confirmation
        │                                  │
        │                                  └─ Directory only ──► Call Station
        │                                                       WhatsApp Station (if known)
        │                                                       WhatsApp HSR Desk
        │                                                       Request callback
        │
        ├── Check due date ─────────► Result / explanation / find station
        │
        ├── Fleet testing ──────────► Fleet enquiry
        │
        ├── How testing works ──────► Education / safety / rules
        │
        └── Partner with HSR ───────► Station onboarding

Customer support channels
WhatsApp / Phone / Telegram
        │
        ▼
HSR enquiry/contact record in D1
        │
        └── booking / follow-up / partner assignment
```

Direct contact must remain a **channel**, not a CRM. A `tel:` or `wa.me` click does not give D1 the caller's or sender's phone number. The site may record an anonymous outbound-contact intent event, but the number only becomes HSR data when the customer explicitly supplies it through a booking/callback/support interaction or HSR receives it through an appropriate channel. That design prevents misleading attribution and unnecessary personal-data collection.

### One shell, three scoped workspaces

The internal application should use one authenticated shell with role-based navigation rather than two independent dashboards:

| Workspace | Typical users | What appears |
|---|---|---|
| **My Station** | station owner/manager/operator | today's bookings, capacity, arrivals, result entry, certificates, station profile, tariff, staff |
| **HSR Operations** | HSR support/ops | enquiries, bookings across stations, callbacks, partner onboarding, exceptions, complaints, data-quality queue |
| **Platform Admin** | very limited HSR admins | users/roles, station access, licence controls, configuration, audit/security, migration/admin tools |

Users should not see cards for functions they cannot perform. The shell should compute navigation from permission claims, not hide controls only in React. OWASP specifically recommends enforcing access control in the trusted service layer and performing object-level authorisation for every API request that accesses a record by ID. citeturn921993search1turn921993search3

A station employee authenticated for station A must never be able to submit `stationId=B` and retrieve bookings for station B. Tenant context must be established from server-verified membership rather than a client-supplied ID. OWASP's current multi-tenant guidance explicitly warns against treating tenant IDs from headers, URLs or request bodies as authorisation proof. citeturn921993search4

### Dashboard density rule

The dashboard should not be an icon grid containing every capability. The first screen answers **“What needs my attention now?”**

For a station:

```text
Header: Station name | Today | Language | Profile

TODAY
Bookings today       Vehicles waiting       Slots remaining
     8                     2                      6

Needs attention
• 2 bookings awaiting arrival confirmation
• 1 test result awaiting completion
• Licence data review due in 23 days

Next arrivals
09:20  HR26••1234   Car / 2 cyl     Confirm arrival
09:40  DL01••7788   LCV / 3 cyl     View booking

Primary nav:
Today | Bookings | Testing | Customers | Station | More
```

For HSR staff:

```text
TODAY
New enquiries      Callbacks due      Booking exceptions
     11                 4                    2

Work queue
Customer / source / station / next action / owner

Primary nav:
Inbox | Enquiries | Bookings | Stations | Partners | Reports
```

Desktop expands this into a side navigation and wider tables; mobile retains the same information hierarchy rather than becoming a different product. Google uses the mobile version of a site's content for indexing and strongly recommends responsive design with equivalent content and metadata across devices. citeturn557761search3

## D1 as the single source of truth and CRM

Do **not** install another CRM first. D1 should become the canonical operational datastore and every channel should map into it.

Your supplied baseline says the repository already contains `customers`, `parties`, `pilot_fleet_leads`, `station_bookings`, `retest_reminders` and `crm_sync_queue`, with legacy Zoho integration code. The first database task is therefore **schema reconciliation**, not “create CRM tables.” Determine which existing tables represent identity, customer, lead and booking concepts and which are abandoned experiments.

The target domain should separate these concepts:

```text
identity
  users
  roles
  user_station_memberships

network
  stations
  station_licences
  station_contacts
  station_capabilities
  station_tariffs
  station_operating_hours
  station_booking_settings

crm
  contacts
  organisations
  enquiries
  enquiry_assignments
  enquiry_events
  consents

booking
  station_bookings
  booking_cylinders
  booking_status_history
  slot_capacity
  payments/refunds (only where HSR actually handles money)

testing
  tests
  test_cylinders
  test_results
  certificate_documents

communication
  communication_threads
  communication_events
  channel_identities
  outbound_contact_events

governance
  audit_events
  webhook_events
  idempotency_keys
  data_retention_jobs
```

The important distinction is **contact ≠ enquiry ≠ booking ≠ communication**. A person can contact HSR three times before booking. A booking may be made for a fleet organisation by a driver whose phone differs from the registered owner. A WhatsApp interaction is an event attached to an enquiry; it is not itself the customer record.

I would not blindly merge your existing `customers`, `parties` and `pilot_fleet_leads`. Build a migration map first:

| Existing concept | Target handling |
|---|---|
| `customers` | inspect fields/usage; likely person/contact source |
| `parties` | inspect whether this represents customer organisations, suppliers or accounting counterparties |
| `pilot_fleet_leads` | migrate to `enquiries` + organisation/contact relationship |
| `station_bookings` | retain as authoritative booking aggregate; evolve rather than replace |
| `retest_reminders` | retain, but link to contact/vehicle and explicit reminder consent |
| `crm_sync_queue` | freeze new Zoho expansion; audit pending/success rows before retirement |

No Zoho deletion should occur until queued or remotely-created records are reconciled. But there is no reason to expand it: doing so would create a second source of truth.

### D1 migration discipline

Cloudflare D1 provides migrations, automatically records applied migrations in its migration table, and supports point-in-time recovery through Time Travel: seven days on Workers Free and thirty days on Workers Paid. citeturn434436search1turn434436search0 Cloudflare also recommends batched transactional statements for related writes and guarded atomic updates for conditional state transitions. citeturn434436search4

For HSR, every production migration should therefore follow:

```text
schema proposal
→ migration SQL
→ apply to fresh local DB
→ migrate realistic fixture DB
→ run API/unit/E2E tests
→ staging deploy
→ D1 Time Travel bookmark / recovery checkpoint
→ production migration
→ production smoke test
→ deploy compatible app
```

Avoid migrations where old code immediately stops understanding the schema. Prefer expand → migrate/backfill → switch reads/writes → later contract.

D1's current free allowance is large enough for an early HSR marketplace—five million rows read/day, 100,000 rows written/day and 5 GB total included storage—but indexing and query shape still matter because D1 bills/counts by rows read/written rather than server time. citeturn434436search2 That is another reason to avoid event models that duplicate every customer field in JSON blobs.

### CRM screen to build first

The first new internal feature I would actually implement is `/admin/enquiries`, not another analytics dashboard.

Its minimum row should show:

```text
Customer/contact
Source: WEBSITE | PHONE | WHATSAPP | TELEGRAM | STATION
Reason: booking | callback | fleet | due-date | partner | complaint
Requested station/area
Vehicle class
Cylinder count
Status
Assigned staff
Next follow-up
Last communication
```

Opening an enquiry should display timeline + contact + consent + related booking. Staff can manually log a phone call or a WhatsApp Business App conversation until channel APIs are automated.

That gives HSR an operational CRM immediately without forcing WhatsApp Cloud API, Telegram automation or call tracking into the first sprint.

## Design system, responsive behaviour and localisation

“Make it like CRED” should mean **discipline, polish and confidence**, not copying CRED's dark theme or interaction patterns.

HSR's user population includes drivers, taxi operators, fleet owners and station staff who may be outdoors, using inexpensive Android devices, in bright light, on slow networks and sometimes more comfortable with Hindi than English. The design therefore needs higher information clarity than a financial lifestyle product.

The visual system I would create has four layers:

```text
Foundation
type scale / spacing / grid / radii / elevation / icon rules / motion

Semantic tokens
surface / text / muted / success / warning / danger / focus / border

Components
Button / Input / Select / Card / Badge / Alert / Sheet / Dialog /
Table / Tabs / Search / StationCard / BookingStep / EmptyState

Domain patterns
Station search / booking / licence status / enquiry timeline /
test workflow / slot capacity / partner dashboard
```

No page should invent its own button radius, colour, shadow, spacing or status chip.

A premium HSR style can use restrained neutral surfaces, strong typography, highly legible cards, deliberate micro-animation and polished bottom sheets. But accessibility wins over visual novelty. The “legal warning” modal currently injected across several crawlable pages is especially heavy: it presents risk, mandatory testing, pump refusal and penalty messaging on top of the primary experience. citeturn239897search1turn873649search0 I would demote that into a persistent, non-blocking safety callout and reserve modal interruption for actual booking/security errors.

### Responsive contract

Do not ask AI to “make it responsive.” Define measurable rules.

| Width | Required behaviour |
|---|---|
| `320–479px` | single-column; 16px page inset; bottom primary action where relevant; no horizontal document scrolling |
| `480–767px` | larger phone; filters in bottom sheet; station cards remain single-column |
| `768–1023px` | tablet; two-column discovery where useful |
| `1024–1439px` | desktop shell; side navigation; table/card hybrid |
| `1440px+` | max content width; no uncontrolled stretching |

Every PR altering public UI should capture Playwright screenshots at at least `360×800`, `390×844`, `768×1024`, `1280×800`, and `1440×900`. Tests should cover English and Hindi at the smallest width because Hindi strings regularly expand beyond English dimensions.

### Hindi and English need one localisation architecture

The current site exposes both `/hi/` and parameter-based language URLs such as `/stations/?lang=hi`, while English appears as `/`, `?lang=en`, and `/en/book/`. citeturn422647search0turn422647search1turn422647search2 That mixed routing deserves consolidation because it complicates canonicalisation, analytics, testing and future programmatic SEO.

Google recommends distinct URLs for each language version and reciprocal `hreflang` annotations rather than relying on runtime language switching. citeturn557761search1

I would standardise:

```text
English canonical:
/stations/
/stations/new-tech-fuels-kherki-daula/
/book/
/guides/...

Hindi canonical:
/hi/stations/
/hi/stations/new-tech-fuels-kherki-daula/
/hi/book/
/hi/guides/...
```

Legacy `?lang=hi`, `/en/*` and other duplicate paths should either redirect to the canonical locale URL or be deliberately canonicalised during a controlled migration. Google treats redirects and `rel=canonical` as strong canonical signals and sitemap inclusion as a weaker supporting signal. citeturn557761search0

Translation files should contain keys such as:

```text
station.actions.callStation
station.actions.whatsappStation
station.actions.whatsappHsr
booking.vehicle.car
booking.slot.unavailable
licence.status.expired
```

not embedded English strings spread across components. Station names, licence numbers and addresses remain data, not translated application copy.

## SEO, claims, accessibility, privacy and security

The SEO opportunity is good because HSR has a naturally structured search domain: town × station × CNG hydrotesting × vehicle/fleet × corridor. But programmatic SEO should be generated only where HSR has useful factual data. Publishing hundreds of thin “CNG test centre near X” pages would add noise.

The ideal indexable structure is:

```text
/
 /stations/
 /stations/{station-slug}/
 /locations/gurugram/
 /locations/rewari/
 /locations/faridabad/
 /routes/nh-48-delhi-jaipur/
 /pricing/
 /guides/cng-cylinder-test-due-date/
 /guides/cng-hydrotesting-process/
 /fleet/
 /partner/
 /hi/...
```

Each station page should derive its title, H1, address, opening hours, vehicle support, booking state, licence status and price freshness from D1 rather than manually duplicated page copy.

Use `LocalBusiness` structured data only for actual independently operating stations whose details HSR can substantiate. Google supports LocalBusiness markup for business details but does not guarantee enhanced search presentation. citeturn557761search2 HSR itself should use appropriate organisation/web-site markup; it should not mark itself as a testing facility while it is functioning as the marketplace.

Sitemaps should contain only canonical, indexable URLs. Google explicitly describes sitemap URLs as preferred canonical URLs and recommends automatically generated sitemaps for sites with more than a few dozen pages. citeturn557761search6

Performance acceptance criteria should use Google's current good-Core-Web-Vitals thresholds: LCP ≤ 2.5 s, INP < 200 ms and CLS < 0.1 at the 75th percentile. citeturn557761search4

### PESO and statutory claims need a claim registry

This is one of the most important non-visual changes.

The three-year CNG cylinder testing requirement itself has strong official support. PESO's Gas Cylinders Rules material states Rule 35 requires periodic hydrostatic/hydrostatic-stretch examination, and the 2025 amendment explicitly inserted a proviso requiring CNG cylinders to undergo the specified tests every three years. citeturn461841search10turn461841search11 PESO also lists a July 8, 2026 circular on verification of CNG cylinder test-certificate validity before filling CNG. citeturn461841search6

However, the live site's repeated statement that the customer faces a **“₹10,000 Fine under MVA Sec 190(2)”** is too absolute. Section 190(2) concerns vehicles violating prescribed road-safety, noise and air-pollution standards and says the fine **may extend to ₹10,000**; it does not itself say “expired CNG hydro-test plate automatically equals ₹10,000 fine.” citeturn880016search3 I would change this to legally conservative language reviewed against the exact applicable rule, for example: “Non-compliance may attract enforcement under applicable motor-vehicle and gas-cylinder safety rules; penalties depend on the offence and authority.”

Similarly, avoid “PESO Certified Station” unless “certified” is actually the legal status represented by the station's approval. PESO's own material refers to testing stations being **approved/recognised/permitted** under Rule 35. citeturn461841search10

Create `docs/CLAIMS_REGISTER.md` containing every regulatory claim, the precise source, source date, approved wording, where it appears and its review date. AI should not invent compliance copy outside that registry.

### DPDP

The current DPDP regime is phased rather than simply “fully effective.” The November 13, 2025 commencement notification brought specified provisions into force immediately, additional provisions after one year, and a substantial set after eighteen months. citeturn461841search8 The DPDP Rules similarly phase commencement: Rules 1, 2 and 17–21 immediately, Rule 4 after one year, and Rules 3, 5–16, 22 and 23 after eighteen months. citeturn461841search9

As of December 15, 2026, the one-year phase has passed, while the eighteen-month tranche is not yet at its May 2027 effective point. That does **not** justify waiting. Build the CRM now for data minimisation, stated purpose, consent evidence where applicable, withdrawal, retention and deletion so the system does not require a redesign when later provisions commence.

Do not collect phone numbers merely because somebody clicked “Call” or “WhatsApp.” Callback forms should explicitly say that HSR will use the number to respond to that request.

### Threat model

The critical HSR threats are not exotic:

```text
Cross-station booking access
Partner modifies another station's tariff/capacity
Forged or replayed webhook
Booking-status token enumeration
Public directory failure leaks internal state
Certificate released without valid completed test records
Admin privilege escalation
R2 certificate/document URL leakage
Secret committed to repo/logs
Duplicate webhook creates duplicate booking/action
D1 migration corrupts production
AI coding agent changes security invariant unintentionally
```

Your supplied baseline says the feature branch already addressed several A4 items including token-only booking-status lookup, real test PASS requirements, fail-closed lockout, fail-closed webhook deduplication and CI migration/E2E checks. Those should remain **protected invariants**, not be reopened or rewritten during the redesign.

For new development, use OWASP ASVS 5 as the security acceptance baseline; OWASP describes ASVS specifically as a framework for designing and verifying web-application security controls. citeturn921993search0

Webhook endpoints should verify signatures, use constant-time comparison, deduplicate event IDs, limit payload size and remain idempotent. OWASP's current webhook guidance specifically identifies HMAC-SHA256 verification, replay controls and event-ID deduplication as key controls. citeturn921993search2

Cloudflare secrets must remain secret bindings rather than plaintext Wrangler variables; Cloudflare explicitly warns not to put sensitive values in `vars`. citeturn434436search6turn434436search7 R2 objects containing certificates/customer documents should never rely only on obscurity of object keys; Cloudflare supports Access for protected buckets and presigned URLs for controlled anonymous access, and encrypts R2 objects at rest and in transit. citeturn434436search8turn434436search9

## AI development model, ChatGPT Sites and the concrete delivery roadmap

AI can now build almost all of the implementation work, but only if **the repository becomes the durable specification**. The failure mode to avoid is giving an AI one enormous prompt saying “redesign HSR like CRED and fix everything.” That produces visual drift, rewrites working code, forgets past decisions and makes security regressions hard to detect.

The repo should become the instruction hierarchy:

```text
AGENTS.md
docs/
  PRODUCT.md
  DOMAIN_MODEL.md
  USER_FLOWS.md
  INFORMATION_ARCHITECTURE.md
  DESIGN_SYSTEM.md
  LOCALISATION.md
  DATA_MODEL.md
  API_CONTRACTS.md
  SECURITY.md
  SEO.md
  TESTING.md
  DEPLOYMENT.md
  CLAIMS_REGISTER.md
  CURRENT_STATUS.md
  DECISIONS.md
```

`CURRENT_STATUS.md` records what exists today. `DECISIONS.md` records choices that AI must not silently reverse. Product/domain files define what HSR is. Design-system documentation prevents every agent session from creating a new visual style.

### Where ChatGPT fits today

OpenAI currently provides three relevant product paths.

**ChatGPT with the GitHub connection** can retrieve and analyse authorised repository content, but the GitHub app itself is read-only; OpenAI directs users to Codex for editing and pushing code. citeturn224957search1

**Codex** is intended to write, review and ship code, and Codex Cloud can run tasks in isolated prepared environments tied to repositories. OpenAI explicitly recommends reviewing changes and test results before using them and committing important work to source control. citeturn224957search4turn224957search6

**ChatGPT Work** can handle longer multi-step tasks and can use a cloud browser or connected services where permitted; the cloud browser can navigate signed-in sites, but websites may block it and OpenAI recommends secure sign-in rather than putting passwords or codes into chat. citeturn224957search0turn224957search2

**ChatGPT Sites** now lets users create, preview, deploy and share interactive sites and lightweight apps inside ChatGPT; OpenAI describes a private-preview-and-refine workflow and notes that building/editing counts against Codex usage. citeturn224957search3

For HSR, ChatGPT Sites is useful for **rapid UX prototypes**: redesign the station card, test a mobile booking flow, demonstrate partner dashboards, or compare two information architectures. It is not where I would move the production HSR system of record. Your production requirements include existing DNS/domain authority, Git history, Cloudflare Worker/D1/R2 integration, D1 migrations, security tests, rollback, PESO claim governance and SEO continuity. The official Sites documentation describes its own hosted site/database model; it does not make it a drop-in continuation of an existing Cloudflare/GitHub production architecture. citeturn224957search3

So the efficient workflow is:

**ChatGPT/Deep Research → product/design specification**  
**ChatGPT Sites → disposable interactive prototype where useful**  
**Codex → small changes in the real Git repository**  
**GitHub PR → tests/review**  
**Cloudflare staging → visual/E2E/security validation**  
**production → controlled release**.

### Delivery roadmap

| Priority | Deliverable | Acceptance gate |
|---|---|---|
| **P0** | Freeze business identity: HSR Network, not operating plant | No public route claims HSR performs testing unless a real approved station record authorises it |
| **P0** | Audit branch/docs/schema/production bindings | Current branch SHA, D1 migration state, production Worker version and CI state recorded in `CURRENT_STATUS.md` |
| **P0** | Remove/rewrite `/hsr-plant/` and `/en/book/` plant identity | Booking page uses station selected from D1; `hsr-primary` remains non-bookable |
| **P0** | Data model reconciliation | Every existing contact/lead/booking table classified retain/migrate/deprecate |
| **P0** | CRM enquiry foundation | website callback, staff phone log and WhatsApp log create one D1 enquiry model |
| **P0** | RBAC/tenant test suite | station-A credential cannot read/write station-B resources across every protected endpoint |
| **P0** | Design tokens/component inventory | no new page-level one-off primitives |
| **P0** | Mobile/Hindi screenshot matrix | required widths and locales pass without clipping/overflow |
| **P1** | New public station discovery UI | search → station → contact/book path achievable in minimal steps |
| **P1** | Unified booking | mobile required server-side if business rule requires it; verification status represented separately |
| **P1** | HSR operations dashboard | enquiries/callbacks/bookings/stations work queue |
| **P1** | Partner workspace | station-scoped bookings, capacity, test results, profile/tariff |
| **P1** | Locale URL consolidation | reciprocal English/Hindi locale URLs, canonical, hreflang, redirects, sitemap |
| **P1** | Structured-data/claim audit | structured data reflects actual entities; statutory wording tied to claims register |
| **P1** | Performance/a11y gates | CWV targets and keyboard/touch/accessibility checks |
| **P1** | Backup/recovery drill | successful D1 point-in-time restore procedure documented and tested outside production |
| **P2** | General WhatsApp Cloud API inbox | inbound events → communication thread → enquiry; verified webhook + dedup |
| **P2** | Telegram partner bot | station-scoped alerts/links only; D1 remains authoritative |
| **P2** | Queue-based notifications | retry/outbox after genuine operational volume requires it |
| **P2** | Call tracking | only if attribution value justifies recurring telephony cost |

### The first sprint I would run

The first sprint should **not redesign the homepage**. It should establish the truth layer that makes the redesign safe.

The repository work, once current files are reverified, should concentrate around the existing documentation, station domain, booking domain, SEO/layout layer, D1 migrations and admin area. From your last known branch layout, likely touch points include `docs/CURRENT_STATUS.md`, `docs/DECISIONS.md`, `docs/architecture.md`, `docs/deployment.md`, `docs/security.md`, `src/components/stations/StationFinder.tsx`, `src/components/stations/BookingBottomSheet.tsx`, `src/pages/api/booking/reserve-slot.ts`, `src/pages/api/public/station-demand.ts`, `src/pages/api/webhooks/whatsapp.ts`, `src/lib/seo.ts`, `src/layouts/BaseLayout.astro`, `src/pages/stations/[slug].astro` and `src/pages/hsr-plant/index.astro`. These paths come from your supplied last-known repository baseline and must be revalidated before editing.

The sprint's definition of done is concrete:

```text
Business
✓ HSR Network role written as an invariant
✓ hsr-primary still DRAFT / LISTED_ONLY
✓ no misleading own-plant public identity
✓ station is clearly the testing/certifying party

Data
✓ current D1 schema inventory checked against migrations
✓ customers / parties / pilot_fleet_leads / bookings / reminders mapped
✓ Zoho sync queue reconciled before any retirement
✓ enquiry/contact/consent target schema approved

UX
✓ final public IA
✓ final customer flows for partner and directory-only station
✓ final internal workspace map
✓ design-token baseline
✓ 360/390/768/1280/1440 screenshot tests in EN + HI

Engineering
✓ branch and migration state verified
✓ deployment docs match current branch/release process
✓ fresh-DB migration test
✓ upgrade-from-production-schema test
✓ booking/contact/API contract tests

Security
✓ server-side station membership enforcement
✓ cross-tenant negative tests
✓ webhook signature/dedup tests remain green
✓ A4 invariants remain green
✓ secrets/bindings audit without exposing values

SEO
✓ locale URL policy decided
✓ canonical/hreflang/sitemap contract documented
✓ entity/schema strategy documented
✓ regulatory claims registry created
```

Only after that gate should the AI be instructed to rebuild the public experience component by component.

The key rule for the entire project is: **AI may optimise implementation, but it may not redefine product truth.** Product boundaries, database ownership, security invariants, regulatory claims, design tokens, locale rules and acceptance tests live in the repository and are reviewed before code merges. That is how you use AI to move much faster without repeatedly recreating the same UI, dashboard, branding and architecture problems.