# Source of executing-plans

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b
- Path: skills/executing-plans
- Licence: MIT
- Date: 2026-12-03
- Attribution: "executing-plans" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

- Skill names given the way the room installs them (SKILL.md)
- Pointer to the unvendored using-superpowers references removed (SKILL.md)

- Pointer to finishing-a-development-branch replaced with "hand the branch to your manager" (that skill is not vendored: in the room only the integrator merges) (SKILL.md)

## Review notes

- Read SKILL.md and both scripts in full (3 Dec 2026). Vendored from commit 2ce8aa15d05b, the same commit as the room's subagent-driven-development, because its scripts call that skill's scripts (task-brief, sdd-workspace, review-package) by relative path; upstream HEAD calls a newer helper (sdd-repo) the room's copy does not have.
- scripts/task-start and scripts/task-done are bash. They run only when the skill's steps call them. task-start calls ../subagent-driven-development/scripts/task-brief and reads `git rev-parse HEAD`. task-done runs the test command the seat passes it, writes its output to the plan's workspace under <repo>/.superpowers/sdd/ (git-ignored) and appends one line to the ledger there. No network, no installs, no changes to settings. Kept because the skill's steps depend on them.
- The room normally executes a plan with subagent-driven-development or separate prod sessions; this is the inline route for a seat with no subagent tool or a short plan. "Continuous execution" never overrides a room rule (deploy lock, approvals, the cap).
- Its last step points at finishing-a-development-branch: in the room a finished branch is handed to the chief of staff for verification, and only the integrator merges.
- Where the skill says "your human partner" or "the user" it means the user. In the room a seat never asks the user directly: it sends a question to the chief of staff (rules.md, "Asking the user").
