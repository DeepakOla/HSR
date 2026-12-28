# HSR platform readiness · v0.0.7

This extends the [release sequence](ROADMAP_2027.md). Branch checks establish local behavior. Owner release, account entitlements and external integrations require separate confirmation.

## What ships on the branch

- Public Streamable HTTP at `/mcp` uses the stateless Agents handler and MCP server v2. Tools are `search_stations`, `get_station_details`, `get_price_quote` and `check_availability`. No account access, mutations, Durable Objects, new tables or payment collection. Use the returned first-party handoff link. Availability is a snapshot. Checkout revalidates dates, prices, refund policy and capacity.
- Only public directory fields are returned. Staff notes, contact numbers, test records and the draft HSR plant stay out. One vehicle with 1–8 cylinders can proceed online when eligible. 9–12 need assistance and larger quantities go to the Desk. Unknown pricing stays null.
- Missing Origin is valid for machine clients. Present Origin must match exactly. Requests are limited to 16 KiB. The MCP_LIMIT binding and bounded isolate fallback limit requests per connecting IP to 30 per minute each. Neither is a global quota. Shared egress can throttle unrelated users. Check response rates, CPU and D1 usage before wider distribution. If the public directory approaches 100 rows, replace bounded discovery with indexed pagination before adding more centres.
- CI checks new commits with checksum-pinned Gitleaks. The sole ignored fingerprint identifies a historical synthetic preview fixture in commit 24c2825. Chromium checks the booked vehicle handoff and serious/critical axe findings at 360, 390, 768, 1024 and 1440 pixels.

## Optional owner operations

Off by default. After release approval, set production build variable `HSR_TELEGRAM_ENABLED=1` and provision these **production-only Worker secrets** through Cloudflare's secret controls before enabling the webhook.

- `TELEGRAM_BOT_TOKEN` from BotFather.
- `TELEGRAM_WEBHOOK_SECRET` as an independent random URL-safe secret, 32 or more characters recommended (letters, digits, underscore and hyphen).
- `TELEGRAM_ALLOWED_CHAT_IDS` as comma-separated positive private chat IDs for the owner and selected central staff only, maximum ten. Remove departing staff immediately. Every recipient gets the same limited data.

Opt-in builds disable subrequest tracing because Telegram includes the credential in its API path. Verify tracing is off, invocation logging remains off and preview has no bot credentials. Have each recipient start the bot privately. Register Telegram setWebhook for `https://hsrcng.app/api/webhooks/telegram` with matching secret_token and only message updates. Never paste credentials into logs, source or chat. Confirm a denied sender, then check /today, /enquiries, /status with a booking reference and /admin. The Web App link still requires HSR authentication.

Alerts for marketplace bookings, enquiries and payment evidence run after accepted writes. No mobile, vehicle, receipt, UTR, access link or customer name is sent. waitUntil acknowledges commands before delivery. Duplicate update IDs are suppressed **best effort per isolate** for ten minutes (1,024 entries). Isolate restarts, eviction and cross-isolate retries can duplicate messages. Outages can lose replies. D1 remains authoritative. Disable the webhook and remove opt-in on rollback. Require durable idempotency before introducing operational writes.

## Release checks and next decisions

| Decision | Evidence required |
| --- | --- |
| Workers Free | A prebuilt dry run checks config, not production limits. Check the account's actual CPU, D1, rate-limit binding and request quotas. Measure cold and warm calls including tool discovery in a preview with synthetic data. Target p95 below 8 ms CPU on a 10 ms budget. Pause expansion on sustained throttling or CPU failures. |
| Client acceptance | Test initialisation and all tools with independent MCP clients. Verify Hindi/PIN results, unknown tariffs, a blackout, handoff and keyboard navigation. Listing or approval by an external AI platform is unverified. |
| Future authenticated MCP writes | Only after demonstrated handoff demand and explicit review. Require OAuth 2.1 with PKCE, audience and scope checks, revocation, short-lived offers, explicit user confirmation, idempotency and atomic capacity. Keep UPI and evidence on HSR. |
| Tariff range | Migration 0031 currently limits base rates to ₹1,000–₹5,000 and inclusive totals to ₹1,000–₹5,900. These are storage limits, not recommended station prices. If a verified independent quote is blocked, request legal and owner review, then test an append-only change preserving historic snapshots. Migrations remain 0001–0039. |
| Zoho | Production fleet export is conditional on credentials, asynchronous and timed out per fetch. Check D1 against actual delivery before relying on it. Add consent-aware bounded retry only for measured losses. |
| Dependency risk | Track the Astro/SVGO css-what advisories and re-audit on a compatible patch. Do not force a framework downgrade. |

## Release follow-up

See [owner-only Telegram activation](TELEGRAM_OPS_SETUP.md). No activation is part of the code release.

Local EXPLAIN QUERY PLAN on the migrated SQLite store covered 371 distinct SQL statements exercised in the final Vitest run. Indexed station/date lookups now cover the Network queue, daily chat counts and directory capacity. The latest approved report uses the station/status/time index. The weekly trend and dated CRM filters narrow UTC candidates before exact IST conversion. The leaderboard aggregates outbound clicks once.

Remaining scans include small station lists, grouped results, lifetime CRM totals and reception substring searches. A SCAN plan alone does not measure rows billed. Monitor actual D1 rows read and request CPU by route. If dated lookups dominate, evaluate date-first indexes on station_bookings(slot_date, station_id, status) and enquiries(created_at). If CRM history dominates, evaluate bounded summaries and a station/channel index. For registration search prefer an indexed exact lookup before adding a substring index. Require representative EXPLAIN plans, measured savings, write-cost assessment and owner approval before any migration.

A local Node 24 CPU comparison used 20 warmups then 100 timed HTTP handler calls per tool with synthetic SQLite data. Search p95 fell from 7.882 to 4.024 ms. This includes Node process work and excludes network/D1 latency. Confirm real Worker CPU from Cloudflare metrics before scaling. A successful HTTP response does not prove 10 ms compliance.
