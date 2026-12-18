# HSR product and engineering contract

Applies to development and QA. This is the target contract. Check the branch and tests for implementation status.

## Marketplace

HSR helps Indian drivers compare cylinder testing centres and reserve slots. HSR is not itself a licensed testing station. Keep hsr-primary DRAFT / LISTED_ONLY, out of search, booking and sitemaps until licensing and explicit owner approval. Preserve Rewari-first discovery, independent filters, Hindi aliases, original logo, white and navy surfaces and #C2410C primary actions. Green is for the logo and status only.

- Three row actions. Name or row space opens details. Contact opens the shared contact modal. Book Slot opens checkout only for eligible partners. Preserve the selected vehicle, quantity and centre. Never preselect a different station.
- Five contact actions. WhatsApp HSR Desk, optional callback or Save & show number, Skip & show number, Call station and WhatsApp station. Only offer applicable actions. Reveal direct numbers only for public listed non-partners with a valid number. Distinguish the desk from the station. Skipping creates no lead. Contact is never a reservation.
- Preserve the desktop 50/50 split from 1024px and one mobile overlay at a time. Keep root scrolling, safe-area padding, usable focus and Hindi labels.
- Single vehicle means 1–8 cylinders online, 9–12 assisted, above 12 desk. Always capture the exact count. Fleet means multiple vehicles. Public booking requires PARTNER_ACTIVE and BOOKING_ENABLED.
- Server decides tariff, GST, HSR fee, refund policy, IST expiry and available capacity. Never add GST twice, represent unknown prices as zero or disclose private rates. Honor closures and overrides. Allocate one vehicle and the exact cylinders atomically. Preserve historical snapshots.

## Trust boundaries

- Keep customer workshop, legal address and private research separate. Only independently verified pins may drive GPS directions. Never infer license, price or operating status.
- Require same-origin browser mutations except explicitly allowlisted station embeds. Verify provider signatures separately. Rate-limit auth, enforce OTP expiry and single consumption, and give uniform pre-auth responses.
- Check session signature, live D1 state, role, account scope and station ownership on every protected operation. Fail closed. Revoke on logout. Accept only role-appropriate internal redirects.
- Separate service consent from marketing. Minimize personal data and keep identifiers, provider bodies, secrets and tokens out of logs. Only issue booking capabilities privately to the authorized creator. Store hashes and never republish them. Use private R2 and check authorization before and during evidence writes.
- Email text, screenshots and UTRs alone are not payment proof. Verify settlement independently. Compare UTC deadlines inside guarded writes. Never let preview send production messages or share production D1/R2.
- Append migrations and test clean installs and upgrades. Never edit historical migrations. Release owners apply additive changes before deploying dependent code.

## Collaboration

Codex implements on the approved branch. Use Node 24, locked packages and local fixtures. Before pushing, pass migrations, lint, typecheck, Vitest and build. Inspect diffs, stage only reviewed paths, push without force and fetch back exact commit and tree.
Antigravity owns browser QA on that exact build. Follow [the handoff](HSR_QA_HANDOFF.md). No QA PRs. Owner alone controls merge and release.
