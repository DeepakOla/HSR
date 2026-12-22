# HSR CNG Network

[HSR](https://hsrcng.app/) helps drivers find CNG cylinder testing centres, compare charges and reserve partner slots in English or Hindi. One Astro 7 site serves the public marketplace and authenticated portals. React islands handle interactive flows. The Cloudflare Worker uses D1 for operational records and private R2 for files.

## Local development

Use Node 24 with the committed lockfile. The package minimum is 22.19.0. Cloudflare configuration lives in `cloudflare.config.ts` with `cf` 1.2.0 and `@astrojs/cloudflare` 15.

```sh
git clone https://github.com/DeepakOla/HSR.git
cd HSR
git switch main
npm ci
npm run db:migrate:local
npm run dev
```

Use local D1/R2 and synthetic accounts. Keep credentials and personal information out of Git and logs. Staff access requires an authenticated, active account with the appropriate role and station assignments.

## Journeys and data

- Search on `/` and `/pricing/` by locality, PIN, station or Form GCT licence. The station name opens a permalink. Row space opens details. Contact and booking retain the selected vehicle and cylinder count.
- A single vehicle can reserve 1–8 cylinders online. The 8+ option requires the exact quantity. HSR Desk assists with 9–12 and handles larger requests directly. Fleets have multiple vehicles.
- `/api/booking/reserve-slot/` validates partner consent, licence, vehicle, time and capacity. A reservation uses one vehicle and the exact cylinder count. Station charges and HSR fees are separate. Staff verify payment independently.
- `/admin/` is the owner’s Network dashboard. Its seven-day chart links to the booking queue by appointment date and to enquiries by receipt date, in IST. Reception handles partner dispatch. Partner accounts stay within assigned stations.
- `/admin/?workspace=plant` separates setup, prelaunch enquiries and historical records. HSR Plant remains `DRAFT / LISTED_ONLY`. It cannot accept public bookings or issue certificates.
- Fleet callbacks require consent. D1 holds the enquiry. Optional production Zoho export runs in the background after the write.

## Verification and release

```sh
npm run verify:quiet
npm audit --omit=dev
```

The five gates cover local migrations, lint, typechecking, Vitest and the production build. See `.tmp/verify.log` for details. CI and Antigravity run browser QA on the exact reviewed commit. The owner controls merge and release.

Read the [product contract](docs/HSR_CONTRACT.md), [QA handoff](docs/HSR_QA_HANDOFF.md) and [roadmap](docs/ROADMAP_2027.md).
