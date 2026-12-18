# HSR development

- Read relevant skills and docs/HSR_QA_HANDOFF.md. Check origin, branch, HEAD and existing work first.
- Codex uses rg, parallel reads and .tmp/ for logs. Never run Playwright or browser QA in Codex.
- Work and push only on feat/hsr-slices-1-2. Fetch explicit refs only. Never force-push.
- Before pushing, npm run verify:quiet MUST pass migrations, lint, typecheck, vitest and build with zero errors.
- Review git diff --stat origin/main..HEAD before pushing. Fetch back and verify remote HEAD and tree.
- Antigravity is QA-only. Branch fresh from verified dev HEAD and commit only docs/qa/<shortsha>.md.
- Default QA widths are 360, 1024 and 1440. Never open PRs from qa/*.
- Never merge to main, deploy, edit secrets or run --remote D1. Use local synthetic fixtures.
- Keep hsr-primary DRAFT / LISTED_ONLY. Preserve authorization, atomic capacity, booking snapshots and refund terms.
- Keep Rewari-first sorting, GST-inclusive pricing and the original HSR brand.
