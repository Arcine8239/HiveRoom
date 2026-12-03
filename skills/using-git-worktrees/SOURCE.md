# Source of using-git-worktrees

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 22f0b463e7a5e579904dd6211a520321035526f7
- Path: skills/using-git-worktrees
- Licence: MIT
- Date: 2026-12-03
- Attribution: "using-git-worktrees" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md in full (3 Dec 2026): one markdown file, no scripts. Its bash snippets are read-only git checks, `git worktree add`, and the project's own install and test commands, run only when the seat follows the steps.
- A room session already works on its own task branch in its own checkout (rules.md). The skill's Step 0 detects that and skips creation; the fallback is for subagents that share one checkout. Its consent question goes to the chief of staff, never straight to the user.
- Where the skill says "your human partner" or "the user" it means the user. In the room a seat never asks the user directly: it sends a question to the chief of staff (rules.md, "Asking the user").
