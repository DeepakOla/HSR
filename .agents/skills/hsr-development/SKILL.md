---
name: hsr-development
description: Implement HSR marketplace and portal changes safely.
---

Read docs/HSR_CONTRACT.md first.

Trace the route through Worker validation, D1 queries and UI. Reproduce the issue in a local synthetic test. Reuse existing station, tariff and booking helpers.
For writes, check Origin, authorization, tenant scope and idempotency. Recheck state in conditional SQL. Exercise success, rejection and concurrent calls.
For schema changes, append the next migration and test clean and upgrade paths. Keep secrets and production resources out of testing.
