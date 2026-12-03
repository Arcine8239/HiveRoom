# Source of dispatching-parallel-agents

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 22f0b463e7a5e579904dd6211a520321035526f7
- Path: skills/dispatching-parallel-agents
- Licence: MIT
- Date: 2026-12-03
- Attribution: "dispatching-parallel-agents" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md in full (3 Dec 2026): one markdown file, no scripts, no network calls. It tells the seat to start `general-purpose` subagents, a harness built-in.
- Every subagent a seat starts gets a model (rules.md rule 7: standard tier by default) and a row on the board. Work on the same files is still sequenced; separate sessions are the prod manager's call, not this skill's.
