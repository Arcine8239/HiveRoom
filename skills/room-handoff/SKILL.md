---
name: room-handoff
description: Write a correct one-line handoff to the next seat, with the Ruflo task id and files covered by room read. Use whenever a seat finishes work and passes it on, or reports.
---

# Handoff

`room check` and the board refuse a handoff that is missing its Ruflo task or lists files you did not read through the code map. Get it right the first time.

## Before you send
1. **Ruflo task.** Find the id (`task_status`, or the board task's `rufloTask`). No id: create one with Ruflo `task_create` and `task_assign` first. Without it the handoff is refused.
2. **Files.** List only the files you changed or relied on. Each must have a matching `map_read` (from `room read`) or `file_read` event by you. For any that does not: run `room read <path>` now, or log `room event add --agent <id> --kind file_read --detail <path>` for a file `room read` named.
3. **State.** Tests and checks you ran, and their result. Evidence, not "should work".
4. **User's words.** Make sure the task still carries them unchanged.
5. **Costs.** Run `room cost --session <id>` at close.

## Send
```
room msg send --task t17 --from be1 --to verification --kind handoff --status ready \
  --files a.ts,b.ts --blockers - --next "verify" --ruflo <rufloTaskId>
```
- `--kind`: `handoff`, `question`, `reply`, `report`, `blocker`, `wrap-up`. `handoff` and `report` need `--ruflo`.
- `--blockers -` and `--files -` mean none.
- The body becomes one line: `task | from -> to | kind | status | files | blockers | next`. Keep each part short and plain.

## After
- `room task status <task> <status>` to match.
- `room msg inbox --to <you>` for the reply.

## Checklist
- [ ] `--ruflo` present.
- [ ] Every file in `--files` covered by `room read` or a logged `file_read`.
- [ ] One line, no secrets.
- [ ] `--next` says what the receiver should do.
