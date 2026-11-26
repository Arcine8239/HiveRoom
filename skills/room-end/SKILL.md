---
name: room-end
description: Close the agent room, from the orchestrator session. Asks every session to wrap up and save, waits for every log, has the archivist log the room, then ends every session. Use when the user types /room-end, or asks to close, end or wrap up the room. If you are not the orchestrator and got a wrap-up message, follow "Wrapping up" in .room/rules.md instead.
---

# Close the room

You are the orchestrator and the user asked to close the room. Plain English, in order. A deploy being watched is always finished first.

## Step 1. Ask everyone to wrap up
1. `room session list --state running`. Show the user how many are open.
2. If a deploy lock is held (`room board get locks deploy`), say so and wait for it to be released before going on.
3. Send the wrap-up to the chief of staff: `room msg send --task room-end --from orc --to chief-of-staff --kind wrap-up --status ready --files - --blockers - --next "wrap up every session"`.
4. The chief of staff passes it on. Each session commits, pulls with rebase, pushes (never force), runs `room cost`, writes its log in `docs/room/logs/<stamp>/<seat>.md`, posts a report, sets its session done and stops.
5. If the user says "pause now", tell the chief of staff to stop sessions at their next safe point.

## Step 2. Wait and keep the user informed
1. Check `room msg inbox --to orchestrator --unread` about every few minutes. Tell the user progress in one line ("9 of 12 logs in").
2. The chief of staff tells you once when all logs are in.
3. If a session has not answered after 15 minutes, run `room session log <id> --tail 40`, say what it is stuck on, and ask the user whether to wait or force-close it.

## Step 3. The archivist logs everything
1. Ask the chief of staff to start the archivist: `room msg send --task room-end --from orc --to chief-of-staff --kind question --status open --files - --blockers - --next "start archivist"`.
2. The archivist writes `docs/room/logs/<stamp>/` (one file per seat plus a summary) and updates `docs/room/notes/`. It closes itself.
3. Read the summary. Give the user a short plain version: what shipped, what is open, what is waiting on the user, total cost.

## Step 4. Close
1. `room session list --state running`. For every session that is left, `room session close <id>`.
2. Release any lock whose holder is gone, only after the user says yes and no deploy is running.
3. Make sure the logs are on the work branch: `git status`, then `git pull --rebase && git push`.
4. Set your own state: `room agent set --id orc --seat orchestrator --state done --activity "room closed"`; run `room cost --session <your id>`.
5. Tell the user: the room is closed, where the logs are, what is open for next time, and that `/room-start` opens it again.

## Never
- Close a session mid-deploy.
- Force-push, or delete branches.
- Skip the archivist.
- Release a lock someone still holds.
