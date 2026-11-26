# Source of requesting-code-review

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b
- Path: skills/requesting-code-review
- Licence: MIT
- Date: 2026-10-27
- Attribution: "requesting-code-review" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md and code-reviewer.md in full (27 Oct 2026). No scripts, no network calls. It tells the seat to start a `general-purpose` reviewer subagent from the template, which is a Claude Code built-in and needs nothing vendored.
- The reviewer subagent runs on the model the seat names for that role (rules.md rule 7: Sonnet by default). The skill does not pick a model, so the seat must pass one. The subagent gets a row on the board like any other.
- "Before merge to main" in the skill is the room's verification gate, not a merge: only the integrator merges and deploys.
