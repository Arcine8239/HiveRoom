---
name: side-task
description: Run a small off-project task in a side session, in the fast style (a lookup, a draft, a one-off script, a quick check). Use when the user asks for something that is not part of the project's build. No repo writes unless the user says so.
---

# Side task

For a small job outside the project. One session, one result, then it closes.

## Steps
1. **Say it back** in one line and ask: "Run this as a side task?" Their exact words go in the brief.
2. **Small and safe?** It must be about an hour or less, one area, and touch no auth, user data, database, keys or deploy settings. If not, tell the user it needs the full route (`plan`) instead.
3. **Writes?** Default is **no repo writes**. The result is a note or a file in `.room/local/`. Only if the user says "yes, change the repo" start it with a branch: add `--task <id> --slug <slug> --create-branch` and follow the `fast-lane` skill.
4. **Room for it?** `room session count`.
5. **Start.** Write the brief to `.room/local/side-task-<slug>.md` (the job, the user's words, "no repo writes" or the branch, "report back in plain English"). Run `room spawn efficiency --slug side-<slug> --brief-file <file>`.
6. **Check in.** `room session status <id>`; `room session log <id> --tail 30`.
7. **Deliver.** Give the user the result in plain English, with any file path. If the job involved a task, run `room cost --session <id>` and mention the cost.
8. `room session close <id>`.

## Checklist
- [ ] User said yes to starting it.
- [ ] Small-and-safe test passed.
- [ ] No repo writes unless the user said so.
- [ ] Result delivered, session closed.

## Never
- Push to the deploy branch.
- Use a key the user did not already provide through the environment.
