# HSR repository instructions

- Investigate and fix root causes autonomously. Keep changes scoped to the request.
- NEVER run Playwright or browser checks inside Codex.
- Save verbose output in .tmp/ and report only summaries and failures.
- Run npm run verify:quiet once before committing. Resolve failures before committing locally.
- Never run remote D1 commands. Never push directly to main. Merging into main and deploying each require explicit owner approval for that action.
- Keep hsr-primary DRAFT / LISTED_ONLY.
- Default to Rewari-first sorting and display GST-inclusive pricing.
- Preserve server-side authorization, atomic capacity checks and historical booking snapshots.

## Default task and handoff workflow

1. When creating or starting a task, identify the relevant available skills, including those under .agents/skills/. Read and apply the applicable instructions. Name the skills used in the task or handoff.
2. Confirm the DeepakOla/HSR remote, base commit and working tree. Preserve existing work. Use a separate task branch for completed changes.
3. Run focused checks and the required verification above. Review the diff, commit only the intended files and push the completed work to that task branch on GitHub. Never force-push. Respect any explicit task-specific restriction on pushing.
4. Verify the remote branch with git ls-remote and fetch it back. Compare its commit and tree SHAs with the local result. Report any mismatch or failed push clearly.
5. Provide the GitHub branch link, base, verified HEAD and tree SHA, changed files, checks and limitations. Include one self-contained copy-paste Antigravity QA prompt using the verified branch. Use the qa-acceptance skill for feature QA.
6. Follow [the GitHub QA handoff](docs/HSR_QA_HANDOFF.md). When the owner delegates testing to Antigravity, report which checks remain outstanding. Antigravity publishes findings and isolated corrections on a QA branch. Codex checks those branches at the start of each follow-up.
