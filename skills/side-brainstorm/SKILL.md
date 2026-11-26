---
name: side-brainstorm
description: Run a quick brainstorm or council in a side session, on a topic unrelated to the current project's build. Use when the user wants perspectives or ideas on something outside the current work and does not want it to touch the project's tasks or branches.
---

# Side brainstorm

A short council in its own session. It has no task branch and writes no code. The result comes back as a plain-English note.

## Steps
1. **Frame it in one line.** Ask the user for the question if it is not clear. Copy their exact words; they travel with the request.
2. **Check room.** `room session count`. If at the cap, say so and offer to wait.
3. **Write the brief** to a file in `.room/local/` (git-ignored), for example `.room/local/side-brainstorm-<slug>.md`:
   - The question, the user's exact words, what a good answer looks like.
   - Say plainly: "This is a side topic. Do not read or change the project. Do not push anything."
   - Ask for 3 to 5 independent views, then a ranking, then one recommendation with the main risk.
4. **Start it.** `room spawn brainstorm --slug side-<slug> --brief-file .room/local/side-brainstorm-<slug>.md` (no `--task`, no `--create-branch`). Add `--launcher <name>` if the user prefers one.
5. **Wait.** `room session status <id>`; read progress with `room session log <id> --tail 30`.
6. **Deliver the note.** When it reports, read the result and give the user a plain note: the question, the options, the pick and why, what could go wrong. Short. Save it to `docs/room/notes/side-<slug>.md` only if the user asks.
7. **Close.** `room session close <id>`.

## Checklist
- [ ] No task id, no branch.
- [ ] Brief says "do not touch the project".
- [ ] Session closed after the note.
- [ ] Note is plain English, conclusion first.

## Never
- Let the side session push or edit repo files.
- Treat the result as a decision. The user decides.
