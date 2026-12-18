---
name: hsr-verification-handoff
description: Verify an HSR branch and hand the exact Git build to Antigravity.
---

Read docs/HSR_CONTRACT.md first.

Follow docs/HSR_QA_HANDOFF.md. Run npm run verify:quiet with output in .tmp/. Inspect every gate and run npm audit --omit=dev for dependency changes.
Review staged paths, git diff --cached --check and git diff --stat origin/main..HEAD. Push only the authorized branch. Fetch its explicit ref and compare git show -s --format='%H %T' locally and remotely.
Report residual risks, migration order, browser cases and actual CI status. Codex does not run browser QA.
