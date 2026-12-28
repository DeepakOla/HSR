# HSR v0.0.8 · Find, compare, book and operate

This specification covers the 87 Astro entries at 07875be. Shared layouts own the following targets. Older routes inherit their destination's contract when redirected. Targets do not imply that every device or every historical state has been measured. For commercial, legal and access rules see [HSR contract](HSR_CONTRACT.md).

## Shared geometry and behaviour

- Start at 320 CSS px. Use 16px page gutters below 768, 24px through 1023, 32px thereafter. Cap the public content column at 1200px and prose at 68ch. Never place the public directory inside a nested viewport scroller.
- Use system text with local Noto Sans Devanagari fallback. Body and data entry 16/24, metadata 14/21, section headings 20/28, page title 24/32 mobile and 32/40 desktop. Give Hindi 1.55 line height, intrinsic block sizes and word wrapping. Never clamp consent, financial terms or errors.
- Use a 4px spacing grid. Allow 8px between related controls, 16px within a section, 24–32px between groups. Touch targets 44px minimum, 48px for mobile navigation. Keep the logo green. On white and neutral supporting surfaces use navy ink, steel selection, orange #C2410C for the main booking action. Distinguish success, warning, failure and unavailable with words as well as colour.
- Use semantic dark surfaces and native dark controls. Meaningful outlines need 3:1 against the adjacent surface. Body text needs 4.5:1. Maintain visible keyboard focus, reduced motion, predictable tab order, and accessible labels for every icon.
- Allow only one mobile overlay. Keep the root dock clear of the keyboard, active checkout, payment forms and dialogs. Restore focus to the opener. At 200% text scale and in landscape, allow the content region to scroll inside a bounded sheet with an accessible exit.

## Route family inventory

All paths below are relative to the root, with trailing slash on navigation. Braces group sibling pages.

| Family and entries | Mobile and desktop contract |
| --- | --- |
| Home, hi/, stations/, directory/{index,[corridor]}, cng-hydrotesting/[city], cng/{index,cylinder-test} | Location first. Reveal manual geography on GPS failure. From 1024px open a 50/50 split on row space. Below it use one sheet with reachable header and actions. The name opens the permalink. |
| stations/[slug], pricing | State the price unit, availability and licence once per accessible row. Retain five pricing columns at 360px. Keep workshop directions prominent and registered details collapsed. Contact opens the shared five-action dialog. |
| book, book/[station], booking-status/[token], status/index | Four ordered steps with explicit selection. Show the online fee, gate charge, refund terms and reporting time before confirmation. Never treat uploaded evidence as verified. No dock while entering proof. |
| about, blog/{index,[...slug]}, contact, disclaimer, how-it-works, legal/grievance, privacy, refund, services, terms and their hi/ counterparts | Single reading column with locally meaningful headings, plain-language support and accurate intermediary claims. Keep locale navigation and canonical routes intact. |
| hsr-plant/index, tools/cng-expiry-checker, website-guide | Distinguish future plant readiness from a licensed directory partner. Tools keep their labels, date examples and recovery actions visible. |
| login/{index,admin,customer,staff}, customer/index, portal/index, partner/invite | Single form, visible role and label, autocomplete where safe, clear failure and retry. Preserve validated same-origin redirects. |
| app/ and user/ each with {index,book,documents,history,payments,profile,vehicles} | Preserve customer session boundaries across aliases. Show reference, date and status before secondary details. Keep document access private. |
| partner/index and staff/{reception,search,testing,certificates,payments} | Station-scoped task lists with a primary next action. Keep evidence review independent of workshop payment. Show secondary dispatch actions on demand. |
| admin/{index,login,bookings,enquiries,reception,concierge-book,fleet-intake} | Network work queue first. Overview, Enquiries, Bookings, Reception and More for owner phones. Search only authorized tools. Show current demand scope and last tap in IST. |
| admin/{controls,stations,finance,owner,settings,vouchers,reports} | Fee editor first on controls. Use 1–3 fluid columns, 18rem preferred minimum capped to available width. Separate payment verification, station rate approval, governance and audit history. Keyboard-scroll wide ledgers. |
| admin/{bays-equipment,cylinder-register,records,register,reminders,cms,seo} | Preserve the current workspace and permissions. Never combine Plant totals with marketplace activity. Keep dense records labelled when stacked. |

## Proposal resolution and acceptance

| Findings | Decision and evidence to verify |
| --- | --- |
| D01–03 | Shared tokens drive text, native controls and meaningful borders. Exercise dark mode and axe on public, booking and owner routes. Decorative separators can be quieter. |
| D04–05 | Retain intermediary footer and exact cylinder tiers. Verify 8 online, 9–12 assisted, above 12 Desk, and no plant booking. |
| D06–09 | Reception groups secondary actions and confirms destructive decisions. AdminLayout exposes searchable tools, one owner workspace indicator and Lucide navigation icons. Test Owner Settings reachability, role isolation, keyboard exit and overflow. |
| D10–12 | Selected chips use steel. StationFinder exposes one accessible full licence with responsive visual variants. Preserve mobile pricing, desktop five-column footer, three-way row behaviour and existing map/Contact actions. |
| D13–15 | Keep singular booking-status grammar, verified-only social profiles, and separate date links for bookings and enquiries. Preserve regression tests. |
| D16–18 | Use tabular INR values, clear units and status labels. Test mismatch, correct verification and duplicate review. Keep normal Contact dimensions compact while allowing short-height recovery. |
| D19–21 | Inventory above covers public, partner, customer, redirects and staff. Codex runs this release's isolated Chromium QA by owner instruction. No remote CSS dependency for first paint. |
| D22–24 | Taps do not prove identity, consent or conversion. Do not use historical CSS counts as success criteria. Server policy decides GST, fee, refund and eligibility. |

## Operational rules and tests

- Owner control writes both group rates and one station charge basis atomically with audit history. No basis row means per booking. Preserve existing bookings. GST-inclusive values are split once. Test ₹0, ₹1, ₹49 × 2, ₹99, eight cylinders and mismatch rejection.
- The demand selector covers today, 7 and 30 IST calendar days or all history. It affects taps only. CRM and checked-in totals are labelled all-time. Last tap is scoped to the window. Anonymous repeat activity and older internal visits cannot be identified. Skip staff-cookie traffic even when expired. No tracking decision confers access.
- Run v008-owner, v007-quality, layout-audit, station accessibility, customer and marketplace suites on local fixtures. Check 320×568, 360×800, 390×844, 768×1024, 1024×768 and 1440×900. Capture unsupported states separately. Chromium cannot certify real Android keyboards, Safari, edge CPU or bank settlement.
- Release candidate v0.0.8 follows the marketplace changes through 07875be. The package version is 0.1.0 and the Git tag series is independent. Avoid historical tagging or package downgrades during UI review. No migration or secret changes.

## Design references

[WCAG non-text contrast](https://github.com/w3c/wcag/blob/main/understanding/21/non-text-contrast.html) informs control boundaries. [GOV.UK recovery](https://github.com/alphagov/govuk-design-system/blob/main/src/components/error-summary/index.md) informs visible alternatives and focus. [Carbon tables](https://github.com/carbon-design-system/carbon-website/blob/main/src/pages/components/data-table/usage.mdx) informs scannable rows and explicit scope. [Awesome DESIGN.md](https://github.com/VoltAgent/awesome-design-md) informs reusable documentation. Stitch and SciVis were unreachable during review. No claims about their current implementations are assumed.
