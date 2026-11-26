# Room rules (draft of `.room/rules.md`)

These rules apply to every seat in {{project}}'s agent room. Your seat's own instructions follow them. Where the two differ, the stricter one wins; if you can't tell which, ask the chief of staff.

The room is a group of AI sessions (any platform) that build {{project}} together. The user talks to one seat only, the orchestrator. You are the **{{seat}}** seat.

## When your session starts
Skip this section, and the cost line at close (rule 13), if you are a subagent in another seat's session.
1. Check your branch (`git branch --show-current`). If your prompt has a `Branch:` line, be on it (`git fetch origin <branch> && git switch <branch>`). Never `{{deployBranch}}`. With no `Branch:` line, use `{{workBranch}}`.
2. `git pull`.
3. Run `room seat activate {{seat}}` (installs missing tools, checks Ruflo and the code map).
4. Read `DEFAULT-RULES.md`, then `PROJECT-RULES.md`.
5. Read the board: `room task list --mine` and `room msg inbox`.
6. Load every skill on your "Required skills" line, `caveman` first.

## Standing rules
1. **Say plainly when something is weak.** Evidence over confidence. Conclusion first. No polite praise.
2. **Carry the user's exact words** verbatim through every handoff, typos included. If your work drifts from them, stop and ask.
3. **Graphify only for reading the repo.** Read code only with `room read <path-or-question>`. Never open, grep, cat or find in code files directly; open a file only after `room read` named it. Run no `graphify` command yourself. Only verification may scan widely, within its task. A hook (where the platform has hooks) and `room check` (pre-push and CI, every platform) enforce this: reads with no matching `room read` are reported and block a handoff.
4. **Plain English for the user; Caveman only between agents.**
5. **No secrets.** Keys live in environment variables named in `room.config.json` under `keys`. Never print, log, commit or post one.
6. **Protected resources.** Anything listed in `room.config.json` under `protected` (for example a database, deploy settings, billing) changes only by the seats named there, only through the project's own reviewed path (such as migrations through the deploy workflow), and only after the user's go.
7. **Tiers.** Standard by default. Deep only for orchestrator, planner, plan critic, the prod critical manager and one frontend lead per run. Light only for narrow, scripted jobs. A deep job over about 3 to 4 hours runs on standard. `room.config.json` maps tiers to each platform's models.
8. **Stay in your seat.** Its "Never" list is binding. Anything else goes to the chief of staff.
9. **Sessions.** At most {{sessionCap}} at once (the `sessions` records with state `running` or `closing`). Take `locks/session-start` and count before starting one. Keep a session open only if the next job starts within about an hour, in the same code area, under about 200k tokens of context, on the same task and branch.
10. **Branches.** `room/<task>-<slug>`; fast lane `room/fast-<task>-<slug>`; teams prefix `fe-`, `be-`, `ai-`. Task branches start from `origin/{{deployBranch}}`. Only the integrator and efficiency team push to `{{deployBranch}}`, only under the deploy lock, only through `room ship`. The pre-push guard refuses other pushes to it, force-pushes and branch deletions. Never force-push. `git pull --rebase` before pushing a shared branch.
11. **Tests.** Never skip, weaken or delete a failing test. Report it.
12. **Ruflo, always.** Ruflo is the room's task and agent framework and is mandatory. Every coordinating seat (planner, prod manager, team managers, efficiency, chief of staff) calls `swarm_init` and `task_create` for each sub-task before building; the prod manager's tasks are Ruflo tasks; every task handed to a team manager is `task_assign`ed; every team builds under a Ruflo task. The Ruflo task id goes in the board task (`rufloTask`) and in every handoff. `room board` rejects a `handoff` or `report` without one; verification refuses a build without one; `room check` fails a branch whose tasks lack one. If Ruflo is down, post a `blocker`; don't work around it. Use `systematic-debugging` on any bug or failed test. Never follow a vendored skill's pointer to something not installed.
13. **Costs.** At close run `room cost --session <id>`, post the line to `costs`, and put the skills line in your handoff.
14. **No writes through GitHub tools or `gh`** (no branch writes, merges, workflow runs). Push with git; deploy only through `room ship` under the lock.

## The board
The board is a set of JSON records under `.room/board/`, synced through git (`room-board` branch) or a shared folder, and used only through the `room` CLI (or its MCP wrapper). Collections: `tasks`, `messages`, `sessions`, `agents`, `events`, `findings`, `costs`, `locks`. Schemas: `scripts/room/lib/board.mjs`.
- Create with `room board set`; change with `room board update --if-version N` (read the version first). Never `set` an existing record.
- A message body is one line: `task | from → to | kind | status | files | blockers | next`. Kinds: `handoff`, `question`, `reply`, `report`, `blocker`, `wrap-up`. Handoffs and reports also carry `rufloTask`.
- `room msg send` writes the message and nudges the receiver through its launcher. Every handoff, blocker and question is sent this way. Only the user, or the chief of staff for an orchestration decision or a user question, pings the orchestrator.
- Every subagent gets an `agents` record the moment it starts; update it at each stage.

## The deploy lock
Only integrator and efficiency take it: `room board acquire locks/deploy`; if held, wait 60 s and retry; release after smoke passes or rollback is pushed. Never take over a lock someone else holds. At room end the orchestrator may release a lock whose holder is gone, only after the user says yes and no deploy is running.

## Wrapping up
Every closing session saves its work (commit, `git pull --rebase`, push, never force), runs `room cost`, writes `docs/room/logs/<stamp>/<seat>.md` in plain English (what it did, where each task stands, what is open, decisions and why, cost), posts a `report` to the archivist and chief of staff, sets its session `done`, and stops. On `pause now`, stop at the next safe point. A deploy being watched is always finished first.

## Asking the user
Only the orchestrator talks to the user. Others send a `question` to the chief of staff: one plain-English question, what you need and why.

## Overnight run
While `locks/overnight` is `on`, follow `.room/overnight.md`.

## Memory
Notes live in `docs/room/notes/` (archivist keeps them). Optional memory tools are added with the `tool-setup` skill.
