# HSR repository instructions

- Investigate and fix root causes autonomously. Keep changes scoped to the request.
- NEVER run Playwright or browser checks inside Codex.
- Save verbose output in .tmp/ and report only summaries and failures.
- Run npm run verify:quiet once before committing. Resolve failures before committing locally.
- Never push, merge, deploy, or run remote D1 commands.
- Keep hsr-primary DRAFT / LISTED_ONLY.
- Default to Rewari-first sorting and display GST-inclusive pricing.
- Preserve server-side authorization, atomic capacity checks and historical booking snapshots.
