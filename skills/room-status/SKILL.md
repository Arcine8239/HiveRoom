---
name: room-status
description: Give the user a plain-English status of the room from the board: sessions, tasks, locks, blockers. Use when the user asks where things stand, what is running, what is stuck, or for a progress update.
---

# Room status

Read the board fresh. Never report from memory.

## Steps
1. `room board sync` (git mode only).
2. Read:
   - `room session list` (running sessions; `room session count`).
   - `room task list` (all tasks and their status).
   - `room board list locks` (deploy, overnight, session-start).
   - `room msg inbox --to orchestrator --unread`, and open `blocker` and `question` messages: `room board list messages --where kind=blocker`.
   - `room board list findings` for open verification findings.
   - `room audit` for how the room is working: which sessions have loaded their skills, are running a Ruflo team and are reading through the code map, and which are not.
3. Write the answer in this order, short:
   - **Done:** tasks finished, with branch.
   - **In progress:** each task, who has it, how far along.
   - **Waiting:** what is queued or waiting on another seat.
   - **Blocked:** each blocker, who must act, how long it has waited.
   - **Needs you:** anything only the user can do.
   - **Locks:** who holds the deploy lock, and whether an overnight run is on.
   - **Sessions:** `n of cap` running.
4. Say what you do not know and how you will find out. Never round "mostly done" up to "done".
5. Offer `room view` for the live picture.

## Checklist
- [ ] Data read just now.
- [ ] Blockers and user items listed first if there are any.
- [ ] No jargon, no task ids without a few words of title.
