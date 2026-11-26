---
name: fast-lane
description: The small-and-safe test and the fast route for small fixes that skip the full pipeline. Use when deciding whether a change can skip planning and go straight to the efficiency team, and when running that route.
---

# Fast lane

A small fix can skip the plan, the prod manager and verification, but only if it is small and safe, and only if the user says yes.

## The small-and-safe test (all must be true)
- [ ] One area of the code.
- [ ] About an hour or less.
- [ ] No authentication or authorisation.
- [ ] No user data or personal data.
- [ ] No database or schema change.
- [ ] No AI prompts or model settings.
- [ ] No keys, secrets or environment config.
- [ ] No uploads.
- [ ] No deploy or CI settings.
- [ ] No new dependency.
If any box is empty, use the full route: `plan`.

## Route (orchestrator)
1. Say the fix back in one line and the test result. Ask: **"Send this to the efficiency team?"** Only a yes moves it. The user's exact words go in the task.
2. `room task create --id <id> --title "..." --seat efficiency --branch room/fast-<id>-<slug> --lane fast --ruflo <rufloTaskId>`.
3. `room msg send ... --to efficiency --kind handoff ... --ruflo <id>`.

## Efficiency team
1. Ruflo: `swarm_init`, `task_create`, `task_assign`. Keep the id.
2. Branch from `origin/<deployBranch>`: `room/fast-<id>-<slug>`.
3. `room read` the area; use `tdd` for the fix; use `debug` if it is a bug.
4. Run `repoChecks`. All green, output saved.
5. Re-check the small-and-safe test against the actual diff. If the change grew (more files, a risky item), stop and send it to the full route with a plain note.
6. Take the deploy lock (`room board acquire locks/deploy --holder efficiency`). If held, wait 60 seconds and retry.
7. Ship with `room ship merge`. Watch the smoke check (see `deploy-checklist`). On failure `room ship rollback`.
8. Release the lock (`room board release locks/deploy --holder efficiency`).
9. Report to the orchestrator via the chief of staff: what changed, what ran, cost.

## Never
- Skip the user's yes.
- Take the lock without checking it is free, or hold it after smoke.
- Force-push.
