# HSR GitHub handoff

The integration branch for Slices 1–4 is `feat/hsr-slices-1-2` in `DeepakOla/HSR`. Keep its existing history. Codex writes to this branch. Antigravity tests an exact commit and writes to `qa/hsr-<first 12 characters of tested commit>`. This lets both developers work without overwriting one another. Main and production remain owner-controlled.

## Before working

Check the origin URL and working tree. Preserve unrelated edits. In a single-branch checkout explicitly fetch both the feature branch and QA refs.

```sh
git remote get-url origin
git status --short --branch
git fetch origin refs/heads/main:refs/remotes/origin/main refs/heads/feat/hsr-slices-1-2:refs/remotes/origin/feat/hsr-slices-1-2 'refs/heads/qa/hsr-*:refs/remotes/origin/qa/hsr-*'
git branch -r --list 'origin/qa/hsr-*' --sort=-committerdate
```

Use a clean worktree. Fast-forward an existing checkout only. On divergence, inspect both histories and retain both developers’ commits. Never force-push, reset a collaborator’s branch or copy a local database. Before a handoff, compare the branch against current origin/main with `git merge-base --is-ancestor` or a non-mutating conflict check. Report any conflicts without changing main.

## Antigravity

Verify HEAD and tree against the handoff. If the branch moved, use the requested commit only if still in its history and flag newer commits. Create the QA branch from the exact tested SHA. Resume an existing QA branch without discarding earlier work. Use Node 24, locked dependencies, isolated local D1/R2 and synthetic accounts. Never connect to production or submit live data.

Commit a sanitized report to `docs/qa/<short-sha>.md` on the QA branch even when blocked or all checks pass. Include the full commit and tree, environment, commands, outcomes, unrun checks and pass/fail counts. For every issue include severity, route, role, viewport, locale, reproducible steps, expected and actual results, evidence and regression criteria. Exclude secrets, personal data, database files, browser traces and raw logs.

Commit any proposed corrections separately, one issue per commit, with regression coverage. Preserve original failures in the report and record retest results. Push only the QA branch, verify its remote SHA and leave the branch available for review. No merge, deployment or changes to main.

## Codex follow-up

Fetch the QA refs above. Read the report directly with `git show origin/qa/hsr-<short-sha>:docs/qa/<short-sha>.md` and inspect the branch diff against the tested SHA. Confirm each finding against the current integration branch. Review proposed fix commits before selectively applying them, avoid duplicate fixes, and record resolved, outstanding and disputed issues with reasons. Push the updated integration branch, verify the remote HEAD and tree, and request a fresh QA pass on that SHA. A new session or explicit follow-up starts this review. There is no background sync.
