# Source of brainstorming

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 22f0b463e7a5e579904dd6211a520321035526f7
- Path: skills/brainstorming
- Licence: MIT
- Date: 2026-12-03
- Attribution: "brainstorming" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: scripts
- Dropped: visual-companion.md
- Skill name given the way the room installs it (SKILL.md)
- Design doc location set to the room's plan folder (SKILL.md)
- Visual Companion section replaced: the local browser server it starts is not vendored (SKILL.md)

## Review notes

- Read SKILL.md, builder-check-prompt.md and visual-companion.md in full, and skimmed the five files under scripts/ (3 Dec 2026). Upstream's scripts/ (start-server.sh, stop-server.sh, server.cjs, helper.js, frame-template.html) start a local HTTP server that shows mockups in the user's browser. A room seat has no browser tab the user can see and should not open a listener, so scripts/ and visual-companion.md are dropped and the section that points at them is replaced. What is left is markdown only: nothing runs.
- The builder check starts a fresh subagent from builder-check-prompt.md: a harness built-in, nothing vendored. It gets a model and a board row like any other subagent (rules.md rule 7).
- Not the same as the room's own `brainstorm` skill (a council plus a plan critic). This one is the one-to-one conversation that finds out what the user wants; the planner or brainstorm seat uses it when a request is thin. Its hard gate (no building before the design doc is approved) is the room's plan approval: the approval comes from the user through the chief of staff and the orchestrator.
- Where the skill says "your human partner" or "the user" it means the user. In the room a seat never asks the user directly: it sends a question to the chief of staff (rules.md, "Asking the user"). The skill's questions to the user go the same way, one at a time.
- Its description says to use it before any creative work. In the room the seat file decides when a skill is required; a clear request skips it.
