---
name: plan
description: Write a scoped build plan, have a brainstorm panel attack it, and get the user to check it before any building starts. Use when a request is big, touches several areas, or touches anything risky (auth, user data, database, keys, deploy settings).
---

# Plan

Plan, verify, then build. A plan is short, split into tasks small enough for one team, and checked by two readers: a critique panel and the user.

## Steps
1. **Read the request** with the user's exact words. If a brainstorm exists, start from its recommendation.
2. **Learn the area.** `room read <area or question>` only. Note the files it names. Do not grep code.
3. **Ruflo.** Call `swarm_init`, then `task_create` for the plan itself and for each sub-task. Keep the ids.
4. **Write the plan** to `docs/room/plans/<date>-<slug>.md`:
   - **Goal** (one line) and **Done when** (what the user will see).
   - **Out of scope.**
   - **Tasks.** For each: id, title, team (frontend / backend / AI / other), files it will touch (from `room read`), branch name `room/<id>-<slug>`, size (hours), depends on, test that proves it, Ruflo task id.
   - **Order.** What can run in parallel (different files) and what must be sequenced (same files).
   - **Risks and protected items.** Anything touching a protected resource is marked, with the seat allowed to change it and the user's go needed.
   - **Rollback.** How to undo each task.
   - **Checks.** The commands that must pass (`repoChecks`).
5. **Critique.** Send the plan to the brainstorm seat for a critique (`--stage critique`; outside a room, run the critique job of `brainstorm-team` yourself). It must list what will go wrong: missing cases, wrong order, hidden coupling, security, cost. Answer each point in the plan or change the plan. Repeat until it has no open blocker.
6. **Show the user** a plain summary: goal, tasks in one line each, risks, cost and time guess, and what you need from them. Ask: "Shall I go ahead?" Nothing is built before the user says go.
7. **Hand off** each task through `room-handoff` to the chief of staff / prod manager with `--ruflo`. `room task create ... --lane full --ruflo <id>` for each.

## Checklist
- [ ] Every task has files, a test, a branch, a Ruflo id.
- [ ] Same-file tasks sequenced.
- [ ] Protected items flagged.
- [ ] Critic's blockers closed.
- [ ] User said go.

## Never
- Start building from a plan the user has not checked.
- Plan work in a file you have not seen through `room read`.
- Make a task over about 4 hours: split it.
