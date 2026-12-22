# HSR — CNG Testing Network Design System (`DESIGN.md`)

Single source of truth for UI tokens, typography, spacing, Light/Dark themes, bilingual English/Hindi rules, and component primitives across `DeepakOla/HSR`.

> Anchored to the approved zero-scroll 5-action **Contact modal**, desktop 50/50 split **StationFinder**, 5-tab mobile dock, and clean **HSR Network vs. HSR Plant** operations hierarchy.

---

## 1. Two Density Modes

| Mode | Audience & Routes | Characteristics |
| --- | --- | --- |
| **Consumer** | `/`, `/hi/`, `/pricing/`, `/stations/`, `/stations/[slug]/`, `/book/`, `/cng/*`, `/blog/*`, `/booking-status/[token]/` | Generous whitespace, single primary orange action (`--color-action`), min `48px` primary CTA / `44px` tap targets, clear statutory disclosures before checkout. |
| **Operations** | `/admin/*`, `/staff/*`, `/partner/*` | Compact tables & KPI grids, `tabular-nums`, sticky headers, explicit workspace isolation (`HSR Network` vs `HSR Plant · DRAFT`), plain-English copy (no raw table/enum jargon). |

---

## 2. Core Tokens (No Hardcoded `#ffffff` or `!important`)

Always consume semantic variables from `src/styles/design-tokens.css`:

| Role | Variable | Light Value | Dark Value (`html.dark`) |
| --- | --- | --- | --- |
| App canvas | `--bg-app` | `#ffffff` | `#0b1120` |
| Elevated surface / card | `--bg-surface` | `#ffffff` | `#131b2e` |
| Subtle surface / input fill | `--bg-surface-subtle` | `#f1f5f9` | `#1e293b` |
| Primary text | `--text-main` | `#0f172a` | `#f8fafc` |
| Secondary / muted text | `--text-muted` | `#475569` | `#cbd5e1` |
| Brand / heading text | `--text-brand` | `#0a1128` | `#f8fafc` |
| Default border | `--border-default` | `#cbd5e1` | `#334155` |
| Subtle divider | `--border-subtle` | `#e2e8f0` | `#1e293b` |
| Primary action (AA `>= 4.5:1` w/ `#fff`) | `--color-action` | `#c2410c` | `#c2410c` |
| Primary action hover | `--color-action-hover` | `#9a3412` | `#9a3412` |
| Focus ring | `--focus-ring` | `#1d4ed8` | `#60a5fa` |
| Success status | `--hsr-status-green-bg` / `-fg` | `#ecfdf5` / `#065f46` | translucent green / `#86efac` |
| Warning / Pending | `--hsr-status-amber-bg` / `-fg` | `#fffbeb` / `#92400e` | translucent amber / `#fde68a` |
| Error / Terminal | `--hsr-status-red-bg` / `-fg` | `#fef2f2` / `#991b1b` | translucent red / `#fecaca` |

### Hard CSS Rules
- **Never** write inline `style="background: #ffffff"` or hardcoded dark `#0a1128` text inside JSX/Astro templates (breaks `html.dark` contrast).
- **Never** add `!important` overrides in page-scoped styles except `display: none !important` for `[hidden]` on flex/grid containers.
- Contrast floor: **>= 4.5:1** for body text & interactive labels in both Light and Dark modes.

---

## 3. Shared Opt-In Primitives (`src/styles/ui-primitives.css`)

- `.hsr-chip`: Unified quick-filter button / toggle chip (`min-height: 44px`, pill/md radius, subtle border, clear `[aria-pressed="true"]` state, identical on `/` and `/pricing/`).
- `.hsr-results-bar`: Shared count + `"Book online only"` toggle bar (`display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem 1rem;`).
- `.hsr-field-input`: Shared input/select baseline (`min-height: 44px`, `font-size: max(16px, 1em)` on mobile to prevent iOS auto-zoom, semantic `--bg-surface` / `--text-main`).
- `.hsr-btn-primary-token` / `.hsr-btn-secondary-token`: Consistent action buttons without `!important` conflicts.

---

## 4. Typography & Bilingual English / Hindi (`देवनागरी`)

- **English:** `Plus Jakarta Sans` (headings), `Inter` (UI/body), `JetBrains Mono` (booking IDs, UTRs, PESO licences, RC plates, `tabular-nums`).
- **Hindi (`/hi/`):** Load `Noto Sans Devanagari` alongside `Inter` and `Plus Jakarta Sans`. Use generous line-height (`>= 1.5` on body, `>= 1.25` on headings) so Devanagari *matras* never clip.
- **Dates & Money:** Human Indian date format (`20 Dec 2026`, via `formatIndianDate()`) in UI; ISO `YYYY-MM-DD` only inside API payloads and `<input type="date">`. Format INR with `toLocaleString('en-IN')`.

---

## 5. Responsive & Protected Geometry

- Supported QA viewports: `360×800`, `390×844`, `768×1024`, `1024×768`, `1280×800`, `1440×900`.
- **Protected surfaces (do not regress):**
  - Zero-scroll 5-action **Contact modal** (`StationContact`).
  - **StationFinder** 3-click row contract & desktop 50/50 split.
  - **5-tab mobile dock** (`MobileDock` on public, `AdminLayout` mobile bottom bar on ops).
- **Hero clearance (`1280×800`):** `.road-scene` reserves full vertical clearance so the NH-48 signboard SVG never clips under `#hero { overflow: hidden }`.
- **FAB clearance (`<= 768px`):** Hide or lift `.hsr-floating-contact` when the mobile dock or station finder action bar is active so buttons never overlap.
- **Admin header (`360px`):** Workspace `<select>` uses concise labels (`HSR Network`, `HSR Plant (DRAFT)`) and responsive width so text never truncates mid-word.
- **Admin sidebar:** Group `HSR Network` links into `Daily Ops`, `Network & Money`, and `System`.
- **Paid checkout disclosure (G.S.R. 789(E)):** Always show legal entity, PESO licence, GSTIN (when present), separate gate tariff vs HSR Slot Pass fee, GST inclusive CGST/SGST split, upfront UPI QR + manual verification note, reciprocal station-cancellation 100% refund term (5–7 business days), next open Mon–Fri default date, and a clear reason hint whenever submit is disabled.

## Functional acceptance

Check WCAG 2.2 AA in EN/HI and Light/Dark. Use at least 3:1 against adjacent colors for borders required to identify controls, meaningful graphics and state indicators. Decorative dividers do not identify controls. Use 4.5:1 for ordinary text and 3:1 for large text. Verify visible, unobscured keyboard focus, accessible names, non-color error cues, Hindi reflow and 200% zoom. HSR targets 44px touch areas.
