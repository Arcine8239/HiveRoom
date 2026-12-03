# Source of receiving-code-review

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 22f0b463e7a5e579904dd6211a520321035526f7
- Path: skills/receiving-code-review
- Licence: MIT
- Date: 2026-12-03
- Attribution: "receiving-code-review" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md in full (3 Dec 2026): one markdown file, no scripts, no network calls, nothing to start.
- For a seat that gets findings back from verification, a reviewer subagent or a pull-request comment: check each finding against the code (through `room read`) before changing anything, and push back with evidence when it is wrong.
- Where the skill says "your human partner" or "the user" it means the user. In the room a seat never asks the user directly: it sends a question to the chief of staff (rules.md, "Asking the user"). Its GitHub reply step uses the forge's own tooling; a seat with none says so in its report instead.
