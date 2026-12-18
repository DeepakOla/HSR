# GitHub handoff for HSR

## Codex
Use relevant skills, rg and parallel reads. Keep logs in .tmp/. Never run browser QA or Playwright.
Verify origin is DeepakOla/HSR, preserve existing work and use only the owner-approved development branch.
Fetch explicit development and main refs. Check ancestry and inspect divergence without rewriting history.
Read only explicitly authorized QA reports. Never fetch deleted branches.
Run npm run verify:quiet until migrations, lint, typecheck, vitest and build pass with zero errors.
Before pushing review git diff --stat origin/main..HEAD. Push only the development branch without force.
Fetch it back and compare commit and tree SHAs. Send both to Antigravity.

## Antigravity
QA only. Fetch the exact development branch, confirm its HEAD and tree match the handoff and create a fresh
qa/hsr-<shortsha> branch from that HEAD (first 12 characters). If the branch moved, request the latest verified build.
Use Node 24, locked dependencies, synthetic fixtures and isolated local D1/R2. Check EN and HI in light and
dark modes at 360, 1024 and 1440 CSS pixels. Include keyboard, mobile touch, accessibility and regression checks.
Record full HEAD, tree, commands, pass/fail/blocked/unrun counts and sanitized evidence. For every issue give
severity, route, role, locale, width, steps, expected and observed results and regression criteria.
Commit ONLY docs/qa/<shortsha>.md and push only that fresh QA branch. Verify its remote SHA and share the report URL.
No code or test edits, raw logs, screenshots, personal data, force pushes or PRs from qa/*.

Neither developer may merge to main, deploy, edit secrets or run --remote D1. Keep hsr-primary DRAFT / LISTED_ONLY.
