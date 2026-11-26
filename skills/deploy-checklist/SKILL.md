---
name: deploy-checklist
description: The integrator's steps to merge a verified branch and deploy, under the deploy lock, with a smoke check and a rollback. Use when a branch has passed verification and is ready to go live.
---

# Deploy checklist

Only the integrator and the efficiency team deploy. One branch at a time, under the lock.

## Before
- [ ] Verification verdict is `pass` or `pass with notes`, with evidence, and a Ruflo task id.
- [ ] The user said go for this deploy (always for protected resources; for an overnight branch, the morning go).
- [ ] `room check --branch <branch>` passes.
- [ ] No other deploy is running; the deploy lock is free.
- [ ] Migrations or settings changes are named, reviewed and approved. Only the seats allowed in `room.config.json` ship them.

## Steps
1. **Take the lock.** `room board acquire locks/deploy --holder integrator --branch <branch>`. Exit 1 means held: wait 60 seconds and retry. Never take over another holder's lock.
2. **Sync.** `git fetch origin`, rebase the branch on `origin/<deployBranch>`. Conflicts: stop, report, release the lock. Do not resolve a conflict you do not understand.
3. **Checks on the merged result.** Run `repoChecks` on the rebased branch.
4. **Merge and push.** `room ship merge` (fast-forward or merge as the project rule says). Never force-push. The push starts the deploy workflow.
5. **Watch.** Follow the deploy to the end (CI log, or the CI tool your platform offers). Do not leave while it runs.
6. **Smoke.** Against the live address in `room.config.json` (`liveHosts`): the home page answers 200; the one main user path works end to end; no errors in the logs for 5 minutes; anything this change touched works.
7. **Decide.**
   - Smoke passes: release the lock, mark the task `done`, tell the chief of staff (who tells the archivist to log it).
   - Smoke fails: **roll back at once.** `room ship rollback`, which pushes the previous good state (a revert commit, never a force-push). Re-run smoke. Release the lock only when live is healthy again.
8. **Report.** One line to the chief of staff via `room-handoff`: what shipped, smoke result, rollback or not, `room cost`.

## Rollback notes
- Code: revert the merge commit and push.
- Data or migrations: do not auto-revert. Stop, keep the lock, tell the user plainly what state live is in and what each option risks.
- Config: restore the previous value from the deploy record.

## Checklist
- [ ] Lock taken, then released.
- [ ] Smoke run on live, not just CI.
- [ ] Rollback ready before the push.
- [ ] Report sent.

## Never
- Deploy without verification and the user's go.
- Force-push, delete branches, or run the workflow by hand through GitHub tools.
- Release the lock while live is unhealthy.
