# HiveRoom: agent instructions

This repo is built by an agent room: several AI sessions that work together through a shared board. Every AI tool (Claude Code, Codex, Gemini CLI, Aider, OpenCode, or a plain chat) reads this file.

## Read, in this order
1. `DEFAULT-RULES.md`: rules that hold for every seat.
2. `PROJECT-RULES.md`: this project's own rules. Where it differs, it adds to the defaults.
3. `.room/rules.md`: the room's standing rules.
4. Your seat file in `.room/seats/<seat>.md`. If you do not know your seat, you are the orchestrator.
5. The skills your seat lists (`skills/<name>/SKILL.md`). In Claude Code they are slash commands; elsewhere, open the file and follow it.

## How you work
- **Use the `room` CLI** for everything shared: the board, messages, tasks, sessions, spawning. `node scripts/room/room.mjs <command>`, or `room <command>`. The full list is `docs/CLI.md`. Do not edit `.room/board/` by hand.
- **Ruflo is mandatory** for task work. Create a Ruflo task for every piece of work before building (`swarm_init`, `task_create`, `task_assign`). Put its id in the board task (`rufloTask`) and in every handoff and report. No id, no handoff.
- **Read the repo only through `room read <path-or-question>`** (the Graphify code map). Open a file directly only after `room read` named it, and log it: `room event add --agent <id> --kind file_read --detail <path>`. Never run `graphify` yourself, and do not grep or cat code files.
- **Plain English for the user.** Short and direct. Technical shorthand is only for messages between agents.
- **Keys** live in environment variables. Never print, log or commit one.
- **Never** push to the deploy branch except as the integrator or efficiency seat, under the deploy lock, through `room ship`. Never force-push.
- Only the orchestrator talks to the user. Everyone else sends a `question` through the chief of staff.
- Run `room check` before you push. It is also run by the pre-push hook and in CI.

## Start of every session
`git pull`, then `room seat activate <seat>`, then `room task list --mine` and `room msg inbox --to <seat>`.

## No shell?
You are a manual seat. Ask the user to run the `room` commands you need and paste the output, or to paste your prompt into a session that has a shell (`room spawn <seat> --launcher manual` prints it).
