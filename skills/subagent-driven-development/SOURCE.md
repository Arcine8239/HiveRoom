# Source of subagent-driven-development

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b
- Path: skills/subagent-driven-development
- Licence: MIT
- Date: 2026-10-27
- Attribution: "subagent-driven-development" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

- Pointer to the unvendored finishing-a-development-branch skill replaced by the room's hand-off (SKILL.md)
- Pointer to the unvendored using-git-worktrees skill replaced by the room's branch rule (SKILL.md)
- Skill name given the way the room installs it (references/batching.md, references/cannot-verify.md, references/final-review.md, references/fix-loop.md, references/handling-reports.md, references/preflight.md, references/resuming.md)
- Skill name given the way the room installs it (references/final-review.md)
- Pointer to the unvendored finishing-a-development-branch skill replaced (references/final-review.md)
- Pointer to the unvendored finishing-a-development-branch skill replaced (references/final-review.md)

## Review notes

- Read every file in full (27 Oct 2026): SKILL.md, the seven references, the three prompt templates and the three scripts.
- scripts/task-brief, scripts/sdd-workspace and scripts/review-package are bash. They run only when the skill's steps call them. They use awk, mkdir, printf and read-only git commands (rev-parse, merge-base, rev-list, log, diff), and write only under <repo>/.superpowers/sdd/, whose own .gitignore (`*`) keeps it out of commits. No network, no installs, no changes to settings. Kept because the skill's steps depend on them.
- Not vendored, so a seat cannot use them: executing-plans (the graph's inline branch; the room never takes it), using-git-worktrees and finishing-a-development-branch (their pointers are replaced above).
- "Never dispatch multiple implementation subagents in parallel" is about subagents inside one session. The room's prod teams are separate sessions and may run side by side when the prod critical manager's file-conflict check allows (rules.md rule 7).
- Every dispatch passes a model (rules.md rule 7: standard tier by default, deep tier only where the rule lists it), and every subagent gets a row on the board. "Rulings, not stalls" never overrides a room rule (deploy lock, Supabase rule, owner approvals).
- Where the skill says "your human partner" it means the user. In the room a seat never asks the user directly: it sends a question to the chief of staff (rules.md, "Asking the user").
