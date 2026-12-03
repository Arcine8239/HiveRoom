# The `room` CLI (the contract every seat, skill and script uses)

`node scripts/room/room.mjs <command>` (also `room <command>` once `npm link` or `npx` is set up). Zero dependencies, Node 22+. Every command prints plain text, or JSON with `--json`. Exit code 0 = ok, 1 = refused or failed (reason on stderr).

## Replaces (platform-specific tool -> room command)
| Old (Claude-only) | New (any AI that can run a shell) |
|---|---|
| `ArtifactData` get/set/update/list/query | `room board get|set|update|list|delete` |
| `ArtifactData` lock steps | `room board acquire|release` |
| `mcp__claude-code-remote__send_message` | `room msg send` |
| `create_session` | `room spawn <seat>` |
| `get_session` | `room session status <id>` |
| `list_events` (read another session's log) | `room session log <id>` |
| `archive_session` | `room session close <id>` |
| `send_later` / scheduled task sweep | `room sweep` (run by cron, a loop, or by hand) |
| `Skill` tool | read `skills/<name>/SKILL.md` and follow it (Claude Code: `/name`) |
| `ToolSearch` for Ruflo | not needed: Ruflo is an MCP server or CLI (`npx ruflo@<pin>`); see AGENTS.md |
| `ROOM_EVENT {json}` lines | `room event add` |
| `mcp__claude-flow__task_create` etc. | unchanged (Ruflo is the room's task framework) |

## Board
`room board get <collection> <id>` -> record `{id, version, data}`.
`room board set <collection> <id> --json '<data>'` (or `--file f.json`) creates; refuses if it exists. Validated against `scripts/room/lib/board.mjs`.
`room board update <collection> <id> --json '<patch>' --if-version N` merges fields; refused if version differs.
`room board list <collection> [--where field=value ...] [--order field] [--desc] [--limit N]`.
`room board delete <collection> <id>`.
`room board acquire locks/<name> --holder <seat> [--branch b]` -> exit 0 if taken, 1 if held (prints holder). `room board release locks/<name> --holder <seat>` (refused if another holds it).
`room board init [--git <remote-url-or-path>]` sets up `.room/board/` (local mode) or a git-synced clone on branch `room-board` (git mode). Mode is stored in `.room/board/.mode`. `room board sync` pulls the latest (git mode).
Collections: tasks, messages, sessions, agents, events, findings, costs, locks. Records are small JSON; max 25,000 per board.

## Messages (one line body)
`room msg send --task t17 --from be1 --to verification --kind handoff --status ready --files a.ts,b.ts --blockers - --next verify --ruflo <rufloTaskId>`
Writes a `messages` record, body `task | from -> to | kind | status | files | blockers | next` (see `formatMessage`), then nudges the receiver through its launcher. `--ruflo` is **required** for kind `handoff` and `report`. `--to` may be a seat or a session id.
`room msg inbox --to <seat-or-session> [--since ISO] [--unread]`; `room msg ack <id>`.

## Tasks, sessions, agents, events
`room task create --id t17 --title "..." --seat prod-backend --branch room/t17-x --lane full|fast --ruflo <rufloTaskId>` (a task cannot leave `queued` without `--ruflo`); `room task list [--mine] [--status s]`; `room task assign <id> --seat s --ruflo <id>`; `room task status <id> <status>`; `room task complete <id>`.
`room session register --id <id> --seat <seat> --task <t> --launcher <name> [--handle <tmux-target>]`; `room session list [--state running]`; `room session status <id>`; `room session log <id> [--tail N]`; `room session close <id>`; `room session count` (running+closing).
`room agent set --id <id> --seat <seat> --model <tier> --session <id> --state working|waiting|resting|done --activity "..." [--parent <id>] [--name role]`.
`room event add --agent <id> --kind map_read|file_read|message|state|deploy --detail "..."`.

## Reading code (Graphify only)
`room read <path-or-question> [--agent <id>]` runs the Graphify code map through `scripts/room/map-read.mjs`, prints the nodes and the "files to open", and records a `map_read` event. A direct read of a code file is allowed only for a file `room read` named, and the agent logs it with `room event add --kind file_read --detail <path>`. Agents never run `graphify` themselves.

## Enforcement
`room check [--branch b] [--all] [--quiet]` fails (exit 1) when: a task past `queued` has no `rufloTask`; a `handoff`/`report` has none; a handoff's files touched are not covered by an earlier `map_read` or `file_read` event by the sender; a required tool is missing from `.room/tools.json`. Runs in the pre-push hook for `room/*` branches and in CI (`.github/workflows/room-check.yml`).

## Launching and viewing
`room spawn <seat> --task t17 --slug x [--create-branch] [--launcher claude|codex|gemini|aider|opencode|manual] [--brief-file f] [--user-words-file f]` builds the seat prompt (seat file + rules + brief), starts it with the launcher in `launchers.json`, registers the session. `manual` prints the prompt to paste into any chat.
`room seat activate|prompt|check|session|link-skills <seat>`, `room ship merge|rollback|sync-work` (deploy lock required), `room view [--port 4747] [--open]` (Room View + message board).
## Proof and the gate

- `room skill load <name> [--agent <id>] [--quiet]`: print a skill and record that the agent loaded it. `room skill list`: the skills in `skills/`.
- `room ruflo init | task "<what>" --task <board task> [--type T] | agent <name> [--type T] | assign <ruflo task> --to <ruflo agent> | status | sync`: the Ruflo CLI for platforms without its MCP tools. Both write `.claude-flow/`, which the gate reads. Ruflo starts its own background daemon for the project on `init` (`ruflo daemon stop` ends it); its runtime files are git-ignored. `sync` posts the counts to the board for the audit.
- `room read --impact <file-or-symbol> [--depth N]` (what depends on it), `--explain <symbol>`, `--path <A> <B>`: the code map's dependency views. A name in several files is asked again as `<path>::<symbol>`.
- `room playbook new <task> [--title T] [--user-words-file F]`: the orchestrator's strategy template; `room task playbook <task> <file>` puts it on the task.
- `room gate check --task <id> --from <agent> [--to <seat>] [--kind handoff|report] [--ruflo <id>] [--stage S] [--files a,b]`: a dry run of the delivery gate.
- `room gate waive --task <id> --seat <seat> --gate <skills|ruflo|team|reads|needs|report> --reason <why> --from <orchestrator agent>`: the orchestrator only; writes a `decision` on the board.
- `room audit [--nudge] [--from <agent>] [--json]`: every running session's proof (skills, Ruflo, team rows, map reads, quiet minutes). Exit 1 when a session is off. `--nudge` messages each one.
- `room msg send` runs the gate for `handoff` and `report` (and the routes for every kind), stores the evidence on the message, and takes `--stage` (brainstorm: `ideas` or `critique`). Kinds: `handoff`, `request`, `report`, `question`, `reply`, `blocker`, `decision`, `nudge`, `wrap-up`. Messages cannot be written with `room board set`.
- Seat gates live in `.room/seats/<seat>.json` under `gate`: `team`, `mapReads`, `impactReads`, `needs` (`research`, `ideas`, `critique`, `plan`, `playbook`), `report` (`dir`, `heads`, `minLinks`). Routes: `.room/routes.json`.

`room maintain` keeps your copy current (`scripts/room/maintain.mjs`). It writes files only, never the board.
- `check [--no-network]`: report newer HiveRoom release, Ruflo/Graphify pins, vendored skills behind upstream; writes `.room/maintain/report-<date>.md`.
- `apply [--room] [--tools] [--dry]`: new branch `room/maintain-<date>`; copies a newer release over files you have not edited (edited ones go to `.room/maintain/incoming/`), bumps the pins; runs `node --test` and `repoChecks`; rolls back on failure. Needs a clean git tree. Never pushes.
- `status`: print the latest report. `watch --every 24h [--once]`: loop. `init`: record the baseline (done on first run).
- Config: `maintain.upstream` (default the official repo), `maintain.auto` (`report` or `apply`).

`room sweep` re-pings stale handoffs/blockers/questions and flags stalled sessions (`watchdog.mjs`).

## Tiers
Seat files use tiers `deep`, `standard`, `light`. `room.config.json` -> `launchers.<name>.models` maps each tier to the platform's model name.
