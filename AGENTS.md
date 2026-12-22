# HSR development

- Read DESIGN.md, docs/HSR_CONTRACT.md, docs/HSR_QA_HANDOFF.md and only relevant .agents/skills/.
- Apply [.agents/rules/hsr-marketplace-guardrails.md](.agents/rules/hsr-marketplace-guardrails.md) to all specialist guidance.
- Canonical skills live under .agents/skills/ in hsr-development, hsr-station-data, hsr-ui-ux and hsr-verification-handoff. Other skill roots are compatibility aliases.
- Follow DESIGN.md semantic Light/Dark tokens and src/styles/ui-primitives.css; avoid inline #ffffff backgrounds and !important overrides.
- Verify origin, refs and clean state. Use the owner-approved development branch and preserve existing work.
- Use rg and parallel reads. Keep verbose logs in .tmp/. Use local synthetic D1/R2 only.
- Codex never runs Playwright or browser QA. Add regression tests and pass npm run verify:quiet before push.
- Review explicit staged paths, git diff --check and git diff --stat origin/main..HEAD. Verify remote commit and tree.
- Antigravity owns browser QA and pushes only a sanitized report on a fresh QA branch.
- Never merge main, force-push, deploy, edit secrets or use remote D1.
- Keep hsr-primary DRAFT / LISTED_ONLY.
