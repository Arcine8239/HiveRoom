# Changelog

All notable changes to HiveRoom are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.0] - 2026-12-03

The room is now run like a sports team, and each position is enforced. See `docs/ROLES.md`.

### Added
- **The gate.** `room msg send` refuses a handoff or report until the proof is on record: the seat's skills were loaded, its Ruflo task is real, a team seat has a Ruflo swarm with enough agents and tagged sub-tasks and a board row per subagent, it read the code through the code map, its written report has every section, and the steps before it happened. Works on every AI tool. `room gate check` shows a seat what is missing; only the orchestrator can waive a gate (`room gate waive`), on the record.
- **Routes.** `.room/routes.json` and `room msg send` enforce who may message whom. Only the chief of staff reaches the orchestrator; prod teams go to the prod manager.
- **`room audit`** for the chief of staff: every running session's skills, Ruflo team, board rows and code-map reads, with `--nudge` to tell the ones that are off.
- **Playbooks.** The orchestrator writes the strategy for each request (`room playbook new`); a full-lane task cannot be handed over without one.
- **`room skill load`**, **`room ruflo init | task | agent`** (Ruflo on platforms without its MCP tools), and **`room read --impact | --explain | --path`** (what depends on a change, and how parts connect).
- **The brainstorm panel and the research team.** `brainstorm-team` (a lead and at least four lens agents; ideas and critique) and `research-dig` (a lead and at least three scouts; at least eight dated sources; keeps digging until the answer stops changing).
- **33 more vendored skills** so each team has expert knowledge (frontend, backend and data, information science, verification, planning). See `THIRD-PARTY-NOTICES.md`.
- `docs/ROLES.md`; new message kinds `request`, `decision`, `nudge`.

### Changed
- **Orchestrator** is the head coach: it sets the strategy (the playbook), rules on what comes back to it, talks to the user, and messages only the chief of staff. **Chief of staff** is the coach on the field: every seat's first contact, runs the route, audits tool use. **Planner** always goes research, then brainstorm, then the plan, then a critique.
- Every prod session, verification and the researcher and brainstorm seats work as a Ruflo team of subagents; a task handed to a session can be larger.
- The **AI layer** team is now **information science** (`prod-info`): AI features, search, data pipelines, analytics. The **plan critic** seat is folded into the brainstorm seat's critique job. `room maintain apply` renames these in an older `room.config.json` and now also updates seat files you have not edited.
- A plain-question `room read` no longer forces the first word as the starting point.

### Upgrade notes
- **From 0.2.x, update once by hand** (the 0.2 updater does not know about the seat files; from 0.3.0 on, every release is applied by its own updater): `git clone --depth 1 --branch v0.3.0 https://github.com/Arcine8239/HiveRoom.git /tmp/hiveroom-0.3 && ROOM_ROOT="$PWD" node /tmp/hiveroom-0.3/scripts/room/maintain.mjs apply --room` from your project, on a clean working tree. It works on its own branch, runs your tests and rolls back if they fail, as always. If you run `room maintain apply` from 0.2.x instead, it fails its tests and rolls back: nothing breaks.
- A room running during the upgrade should be closed first (`/room-end`): the seat list and the message rules change.
- Messages can no longer be written with `room board set`; use `room msg send`.

## [0.2.1] - 2026-11-26

### Fixed
- The `room-self-maintain` workflow was rejected by GitHub (`hashFiles` is not allowed in a job-level `if`). It now checks for `room.config.json` in a step.

## [0.2.0] - 2026-11-26

### Added
- Self-maintenance for downloaded copies: `room maintain check | apply | status | watch`, a daily `room-self-maintain` workflow that opens a pull request, and the `self-maintain` skill for model names and CLI flags. Updates run on their own branch, keep your edits, and roll back if your tests fail.

### Changed
- Ruflo 3.56.7 to 3.80.8 and Graphify 0.9.92 to 0.9.120 (installed fresh and tested: `ruflo --version`, `graphify extract --code-only`, `graphify query`, and the full test suite).
- `room maintain apply` now bumps every copy of a pinned version (MCP config, hook messages), not just `setup.sh`.
- `docs/MODELS.md`: how to map the deep, standard and light tiers to each vendor's models, with where to check the live list.
- Releases are tagged and published automatically from `scripts/room/VERSION`. The weekly job now only keeps one "Updates available" issue; the optional AI pull-request job was removed.
- Clone URLs now use the repository's new name, `HiveRoom`.

## [0.1.0] - 2026-11-26

### Added
- The first public release: 14 seats, the `room` CLI (board, messages, tasks, sessions, spawn, check, read, guard, view, sweep), the git-backed or local board, and Room View with a live message board.
- Ruflo-always and Graphify-only enforcement: board validation, `room check` in the pre-push hook and CI, and Claude Code hook adapters.
- Launcher templates for Claude Code, Codex, Gemini CLI, Aider, OpenCode and a manual launcher.
- Default rules, project rules, and the preloaded room and project-build skills, plus `tool-setup`.
- Vendored third-party skills with their licences and `THIRD-PARTY-NOTICES.md`.
