# Source of writing-plans

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b
- Path: skills/writing-plans
- Licence: MIT
- Date: 2026-10-27
- Attribution: "writing-plans" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

- Pointer to the unvendored using-git-worktrees skill replaced (SKILL.md)
- Plan location set to the room's plan folder (SKILL.md)
- Plan header names the vendored skill by its room name; the unvendored executing-plans dropped (SKILL.md)
- Execution Handoff section replaced by the room's hand-off (the original asks the human partner to choose and points at the unvendored executing-plans skill) (SKILL.md)

## Review notes

- Read SKILL.md in full (27 Oct 2026). Plain advice and plan templates. No scripts, no network calls, no agents or tools to start.
- The upstream pointers to superpowers:using-git-worktrees and superpowers:executing-plans (not vendored) are replaced above. The plan-critic and board steps live in the planner seat file, not here.
- Where the skill says "your human partner" it means the user. In the room a seat never asks the user directly: it sends a question to the chief of staff (rules.md, "Asking the user").
