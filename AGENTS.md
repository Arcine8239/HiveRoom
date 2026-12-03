# HiveRoom: agent instructions

This repo is built by an agent room: several AI sessions that work together through a shared board. Every AI tool (Claude Code, Codex, Gemini CLI, Aider, OpenCode, or a plain chat) reads this file.

## Read, in this order
1. `DEFAULT-RULES.md`: rules that hold for every seat.
2. `PROJECT-RULES.md`: this project's own rules. Where it differs, it adds to the defaults.
3. `.room/rules.md`: the room's standing rules.
4. Your seat file in `.room/seats/<seat>.md`. If you do not know your seat, you are the orchestrator.
5. The skills your seat lists (`skills/<name>/SKILL.md`). In Claude Code they are slash commands; elsewhere, open the file and follow it.

## How you work
- **Play your position.** The room is a team: the orchestrator is the head coach (strategy, the user's contact), the chief of staff is the coach on the field (everyone's first contact), the planner is the sport expert with a researcher and a brainstorm panel, the prod manager is the captain of the build teams. Your seat file says which you are; `docs/ROLES.md` has the whole picture. `room msg send` enforces who may message whom.
- **Your work is checked.** `room msg send` refuses a handoff or report until your proof is on record: skills loaded (`room skill load <name> --agent <id>`), a real Ruflo task and team, code-map reads, your written report, and the steps that come before yours. "Your gate" in your prompt lists yours; `room gate check --task <id> --from <you>` shows what is missing.
- **Use the `room` CLI** for everything shared: the board, messages, tasks, sessions, spawning. `node scripts/room/room.mjs <command>`, or `room <command>`. The full list is `docs/CLI.md`. Do not edit `.room/board/` by hand.
- **Ruflo is mandatory, and work is done by teams.** For each task: a Ruflo swarm, one Ruflo task and one Ruflo agent per part, the parts run at the same time as subagents, each with a row on the board. Use the Ruflo MCP tools (`swarm_init`, `task_create`, `agent_spawn`) or, on any platform, `room ruflo init`, `room ruflo task "<part>" --task <id>`, `room ruflo agent <name>`. The id goes in every handoff and report, and the gate checks it is real.
- **Read the repo only through `room read <path-or-question>`** (the Graphify code map); `room read --impact <file-or-symbol>` shows what depends on something before you change it. Open a file directly only after `room read` named it, and log it: `room event add --agent <id> --kind file_read --detail <path>`. Never run `graphify` yourself, and do not grep or cat code files.
- **Plain English for the user.** Short and direct. Technical shorthand is only for messages between agents.
- **Keys** live in environment variables. Never print, log or commit one.
- **Never** push to the deploy branch except as the integrator or efficiency seat, under the deploy lock, through `room ship`. Never force-push.
- Only the orchestrator talks to the user. Everyone else sends a `question` through the chief of staff.
- Run `room check` before you push. It is also run by the pre-push hook and in CI.

## Start of every session
`git pull`, then `room seat activate <seat>`, then load your skills (`room skill load <name> --agent <id>`) and start Ruflo (`room ruflo init`), then `room task list --mine` and `room msg inbox --to <seat>`.

## No shell?
You are a manual seat. Ask the user to run the `room` commands you need and paste the output, or to paste your prompt into a session that has a shell (`room spawn <seat> --launcher manual` prints it).
