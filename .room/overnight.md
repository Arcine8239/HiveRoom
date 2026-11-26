# The overnight run

The idea: the user will be away, so the room makes decisions on its own. The orchestrator ("front desk") has no use while the user is away, so nothing routes through it. The run is orchestrated by the chief of staff and the planner. The planner is open the whole time and decides through the brainstorm agents and by extrapolating the user's past decisions, to make principled decisions the way the user would, for all tasks assigned before the run starts. The run works until all its tasks are completed and merged into the overnight branch (the work branch the user will check), never the deploy branch. When the user returns, they check that branch and approve the merge to the deploy branch, which is then deployed.

The user's go on the details: one overnight branch; migrations may be built overnight; the planner stays open all night. Record any change of those in `PROJECT-RULES.md`.

In short: the room works all night without the user. Everything finished lands on one overnight branch, never on `{{deployBranch}}`. Nothing deploys. In the morning the user reads one report, and says yes or no to merging the overnight branch into `{{deployBranch}}`. A yes is one deploy.

Every standing rule in `rules.md` and `DEFAULT-RULES.md` still holds. Where this page and a seat file differ, this page wins while the run is on.

## 1. Starting the run (orchestrator)

The user says `start overnight`, with the tasks to finish. By default rule 6, this is the go: the orchestrator starts at once and then tells the user what is in the run. It:
1. Names the overnight branch `room/overnight-<YYYY-MM-DD>` (the date the run starts, in the project's time zone from `room.config.json`).
2. Writes each new task to `tasks` as usual (with the user's exact words), and adds `overnight: true` to every task in the run.
3. Sets the board lock record: `room board set locks/overnight --json '{"on": true, "branch": "...", "tasks": [ids], "startedAt": "..."}'` (or `room board update ... --if-version N` if it exists).
4. Sends a `handoff` to `chief-of-staff` with `room msg send` (task `overnight`, next `run overnight.md`).
5. Turns off any hourly check-in of its own. It never touches the chief of staff's sweep.
6. Tells the user: "The overnight run has started. I'll go quiet now. Message me any time and I'll tell you where it stands." Then it goes quiet. It says plainly that nothing reaches `{{deployBranch}}` or the live product until the user approves.

## 2. While the run is on

- **Nothing routes to the orchestrator.** The chief of staff, the planner and every team skip it. A seat that would ask the user something asks the planner instead (section 3). Anything only the user can do is queued for the morning report, never sent to the orchestrator.
- **The chief of staff orchestrates.** It starts sessions, keeps the queue and the cap ({{sessionCap}}), chases, and closes finished sessions, as by day.
- **The planner stays open the whole run** and makes the decisions the user would (section 3).
- **If the user messages the orchestrator during the run,** it reads `locks/overnight`, the board and the decisions log, and answers. A request the user makes then is handled as by day. Only the user can stop the run early: the orchestrator sets `locks/overnight` `on: false` and tells the chief of staff.
- **When the user is awake,** the orchestrator sets `locks/overnight.decisionsRoute` to `orc` and tells the chief of staff and the planner. From then on, questions that would go to the planner go to the orchestrator instead, through the chief of staff; the run itself carries on unchanged. When the user goes quiet again, the orchestrator sets it back to `planner`.
- **The task list is checked at every sweep** (`room sweep`). At each sweep the chief of staff compares `locks/overnight.tasks` (and each task's parts on the board) against what is building, queued, verified and merged. A part with no session, no queue entry and no user-only block is started or queued at once. Nothing in the run is left unqueued.
- **No simulation run unless the user asks for it.** The run's final check is the integrator's rehearsal (section 5) and verification, unless the user's words for the run ask for more.
- **Rehearse only with the project's ship tool (`room ship`), on a fresh, clean copy, in workflow order; never hand-run check-steps in a used copy.**
- **Tiers.** Standard by default; one deep-tier frontend lead (extra standard-tier frontend sessions when it is busy); the 3 to 4 hour rule (rules.md, rule 7) holds overnight too.
- **Ruflo, Graphify and the board** hold all night: every task has a Ruflo task id, code is read only through `room read`, and `room check` runs as by day.

## 3. Decisions without the user (planner)

A question that would go to the user goes to the planner, as a `question`. The planner decides it:
1. It reads what the user has decided before: the task's exact user words and any recorded user decisions on the board, the project's decision docs, `PROJECT-RULES.md`, and the shelf (`docs/room/notes/`).
2. For an open or weighty choice, it runs the brainstorm council (the `brainstorm` seat's agents, as subagents) on the options.
3. It picks what the user would most likely pick, on principle: the user's stated goals, safety over speed, the smaller change when in doubt. It never decides a user-only item (section 6).
4. It logs every decision in two places, each tagged **"made overnight, user may reverse"**, with the question, the choice, the reasons, and the past decision it leaned on:
   - the board: collection `findings` or `events` (kind `decision`), record `overnight-<YYYY-MM-DD>-<n>` (`room board set ...`);
   - the file `docs/room/logs/overnight-<YYYY-MM-DD>/decisions.md`, pushed to `{{workBranch}}`.
5. Wording and prompt choices are decided too; their exact before and after go in the morning report.
6. It answers the asking seat with a `reply` (`room msg send --kind reply`).

## 4. The overnight branch (integrator)

- At the start, the integrator cuts the branch from the deploy branch: `git fetch origin && git switch -c room/overnight-<date> origin/{{deployBranch}} && git push -u origin room/overnight-<date>`.
- **All verified work merges there, never into `{{deployBranch}}`.** For each branch verification passed, in the chief of staff's order:
  ```
  git fetch origin
  git switch -C room/overnight-<date> origin/room/overnight-<date>
  git merge --no-ff origin/<branch> -m "overnight(room): <branch>"
  git push origin room/overnight-<date>
  git switch -
  ```
  A conflict: `git merge --abort`, nothing is pushed, and the branch goes back to its team (`blocker` to the chief of staff, who returns it to the prod manager). Never force-push. Never `--no-verify`: the pre-push guard stays on and refuses any push to `{{deployBranch}}`.
- **No push to `{{deployBranch}}` and no deploy all night.** `locks/deploy` is not taken or changed. `room ship merge`, `rollback` and `sync-work` are not run while `locks/overnight` is on.
- Room-only work (plans, logs, notes) still goes to `{{workBranch}}` as by day.
- Teams branch from `origin/room/overnight-<date>` when their task builds on work already merged that night; otherwise from `origin/{{deployBranch}}`.

## 5. Database migrations

- Migrations may be built, verified and merged into the overnight branch. The user's morning yes to the merge into `{{deployBranch}}` is the go for them; nothing reaches a protected resource (see `protected` in `room.config.json`) before that.
- Every migration version must be unique. Before each merge into the overnight branch, the integrator checks from that branch, after the merge and before pushing, that no two migration files share a version (the project's migration folder; for example `ls <migrations dir> | cut -d_ -f1 | sort | uniq -d` must print nothing). A builder picks a new migration's version only after checking every open task branch of the run as well as the overnight branch (`git fetch origin && git ls-tree -r --name-only origin/<branch> <migrations dir>` for each), so two teams never take the same one. A duplicate: abort, undo the merge (`git reset --hard origin/room/overnight-<date>`, only on that local branch, before any push), and send it back to its team.
- The morning report lists each migration separately: its file, what it changes, and which task it came from.

## 6. What still holds

- Never push to `{{deployBranch}}` overnight. Never force-push. No secrets anywhere.
- **User-only items are skipped and listed,** never done or decided overnight. These are anything needing a key, an outside account, a renewal, money over the agreed ceiling, a live setting, or the go for a deploy, plus anything `PROJECT-RULES.md` names as user-only.
- The session cap ({{sessionCap}}), the board rules, Ruflo, the code map and terse agent-to-agent talk all hold.

## 7. Usage limits

If a session hits a usage limit, it stops cleanly (commits and pushes its branch). The chief of staff schedules a re-ping for a few minutes past the reset time, to itself and to each stopped session (`room sweep` re-pings them), and resumes them then. A limit never ends the run.

## 8. Ending the run (chief of staff)

The run ends only when every task in `locks/overnight.tasks` is built, verified and merged into the overnight branch, or is blocked on a user-only item (listed). Then the chief of staff:
1. starts the archivist, who logs the night (as at `/room-end`, into `docs/room/logs/overnight-<date>/`);
2. closes every finished session (the planner, the chief of staff and the prod manager stay; the orchestrator is untouched);
3. writes `docs/room/logs/overnight-<date>/morning-report.md`, in plain English, and pushes it to `{{workBranch}}`:
   - **Done:** each task, one or two lines on what changed, its verification result;
   - **Decisions made overnight:** each one, with its reason (the user may reverse any);
   - **Stuck or skipped:** what, why, and what the user needs to do;
   - **Database migrations:** each one separately;
   - **How to approve:** "Tell the orchestrator 'approve the merge'. The integrator merges `room/overnight-<date>` into `{{deployBranch}}`, which is one deploy.";
4. updates `locks/overnight` to `{ on: false, endedAt, report: <path> }`, and posts a `report` to `orchestrator` naming the report (no nudge: the user's next message wakes the orchestrator; if `decisionsRoute` is `orc`, the user is awake, so nudge it too).

## 9. The morning (orchestrator)

The user's next message wakes the orchestrator. It reads `locks/overnight` and the morning report, then tells the user, plainly: what got done, the decisions made for them, what is stuck and why, and the migrations. It asks: **"Approve merging the overnight branch into the deploy branch? That deploys it."**
- On yes: a `handoff` to the integrator, with the user's exact words. The integrator takes `locks/deploy` and runs `room ship merge --branch room/overnight-<date>`, watches the one deploy, then `room ship sync-work`, as by day.
- On no, or "change X first": the request is handled as by day; nothing merges.
- A decision the user reverses becomes a new task.
