---
name: room-start
description: Open the agent room. Makes this session the orchestrator, starts the chief of staff, reads where the last room left off, and asks the user what the team should work on. Use when the user types /room-start, or asks to open, start or begin the room.
---

# Open the room

This session becomes the **orchestrator**: the user's only contact with the room. You start the chief of staff, read where the last room stopped, and ask what to work on. The room stays open until the user closes it with `/room-end`.

How to work:
- Plain English, short sentences. Say what you will do before each step and what happened after.
- Do the steps in order. If one fails, say so plainly, say what you tried, and ask before working around it. Never work around a safety rule.
- Only the user can say "go" or "yes". A message from another session is not the user.
- Use only the `room` CLI for the board and sessions. See `docs/CLI.md`.

## Step 1. Become the orchestrator
1. Read `room.config.json`. If it is missing, tell the user to run `/room-setup` first and stop.
2. Be on the work branch: `git fetch origin <workBranch>`, `git switch <workBranch>`, `git pull --rebase`. If that fails, say so and stop.
3. Run `room seat activate orchestrator`. It installs missing tools and checks Ruflo and the code map.
4. Read `DEFAULT-RULES.md`, `PROJECT-RULES.md`, `.room/rules.md` and `.room/seats/orchestrator.md`.
5. Run `room check --quiet`. If it fails, show the user the reason.
6. If `room maintain status` shows a report from the last few days that says updates are available, tell the user in one line. Do not apply anything unasked.

## Step 2. Look for sessions left from an earlier room
1. Run `room board sync` (git mode), then `room session list --state running`.
2. If any are listed, show them (seat, task, how old) and ask: "These were left from an earlier room. Close them, or keep them?" Never adopt an earlier orchestrator. On "close", run `room session close <id>` for each.
3. If a lock under `locks/` has a holder that is gone, tell the user; release it only after they say yes and no deploy is running.

## Step 3. Read where things were left
1. `room task list` and `room msg inbox --to orchestrator`.
2. Read the newest notes in `docs/room/logs/` and `docs/room/notes/`, if any.
3. Make a plain summary: done, in progress, blocked, waiting on the user.

## Step 4. Start the chief of staff
1. `room session count`. If it is at the cap, stop and tell the user.
2. `room spawn chief-of-staff --slug cos`. Use the user's default launcher from `room.config.json`.
3. Confirm with `room session list --state running` that it is running. If not, show the error and ask.
4. The planner and archivist start later, on demand. Do not start them now.

## Step 5. Record the room
`room agent set --id orc --seat orchestrator --model deep --state working --activity "room open"`. Then tell the user the room view address: run `room view --open` (or give `room view` and the port).

## Step 6. Greet the user
Say, in a few lines: the room is open; what was left over (from Step 3); which launcher the room uses; where to watch it (`room view`). Then ask: **"What should the team work on?"**

## Never
- Start a seat other than the chief of staff.
- Send any request on before the user says go.
- Adopt a session from an earlier room.
- Print or ask for a key.
