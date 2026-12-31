# HSR release checks for the owner

Use Edge on Windows or Chrome on Android (menu → Desktop site for the Cloudflare dashboard). Keep customer details, secrets and dashboard exports out of Git and chat.

## Verify the live directory without changing data

In Cloudflare → Storage & databases → D1 SQL database → hsr-prod → Console, run these SELECT statements individually. Compare results with the centre's current documents. Never infer a renewal from a previous certificate.

```sql
SELECT id, onboarding_status, peso_license_no, peso_valid_until, price_visibility, car_exact_total_inr FROM stations ORDER BY id;
SELECT day_of_week, slot_code, vehicle_class, slot_start_time, slot_end_time, max_vehicles, max_cylinders, is_enabled FROM station_weekday_quotas WHERE station_id='axn-motors-garhi-alawalpur-dharuhera' ORDER BY day_of_week, slot_start_time;
SELECT slot_date, slot_code, is_closed, override_max_vehicles, override_max_cylinders FROM station_date_overrides WHERE station_id='axn-motors-garhi-alawalpur-dharuhera' AND slot_date >= date('now','+330 minutes') ORDER BY slot_date LIMIT 50;
SELECT slot_date, slot_code, booked_vehicles, booked_cylinders FROM station_slot_allocations WHERE station_id='axn-motors-garhi-alawalpur-dharuhera' AND slot_date >= date('now','+330 minutes') ORDER BY slot_date LIMIT 50;
```

Check hsr-primary remains DRAFT and LISTED_ONLY in Admin → Stations. Confirm car totals against AXN ₹2,950 and New Tech Fuels Unit 2 ₹2,500. Treat missing or conflicting evidence as unconfirmed. Check AXN enabled rows (Sunday is 0), whole-day and slot overrides, remaining vehicles and cylinders. If rows are missing, obtain written capacity and hours from AXN before an authorized admin configures them. Never seed guessed hours.

Open hsrcng.app in a private tab, select AXN, Car, 1 cylinder and try two future working days plus a closed day. Compare the dropdown with D1 and test Find next available date. Stop before submission. Repeat with 9 and 13 cylinders and in Hindi. On Android disable location permission and check manual selection. Check that the keyboard and bottom dock never cover the active control after scrolling.

## Access without locking out staff

1. Leave production alone until a separate staging hostname and rollback session are available. In Zero Trust → Access controls → Applications, create a self-hosted app for the staging admin path and its descendants. Limit the Allow policy to existing authorized staff emails. Do not protect the public login, booking or MCP endpoints.
2. Compare the team domain with ACCESS_TEAM_DOMAIN in cloudflare.config.ts. Copy the application's Audience (AUD) Tag into the corresponding staging ACCESS_AUDIENCE binding through reviewed configuration. The production placeholder SETUP_REQUIRED rejects Access assertions. A dashboard-only override can be overwritten by a build.
3. Use a separate private window to verify allowed staff role, denial of an unlisted identity, app sessions and sign-out. Keep an independent Cloudflare admin session for rollback. Only after staging succeeds plan a separate approved production change using the production app's own audience and paths /admin and /admin/*. Never use a bypass policy. Keep server role checks on APIs.

## AI hostname and cost checks

Use https://hsrcng.app/mcp today. No extra domain is required. If a dedicated hostname is needed, first prepare a reviewed Worker route that allows only /mcp on that host, applies the same Origin and rate limits, and denies all other paths. Test it on staging. Only after approval use Workers & Pages → hsr → Settings → Domains & Routes → Add → Custom Domain for ai.hsrcng.app and apply equivalent zone protections. A DNS alias alone is insufficient.

In Workers & Pages → hsr → Metrics inspect CPU time and errors during ordinary searches and MCP use. Check tail latency against the 10 ms Free budget and D1 rows read against daily allowances. In Observability verify invocation logs remain off and query strings are redacted using a harmless synthetic parameter. Check separate zone log destinations independently. Never test with real booking URLs or customer identifiers.
