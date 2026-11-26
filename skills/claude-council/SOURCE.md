# Source of claude-council

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/amgadelgamal/claude-council
- Commit: 819c1d07aace94b4bd0c43ccc316e864ec62962a
- Path: .
- Licence: MIT
- Date: 2026-10-20
- Attribution: "claude-council" from https://github.com/amgadelgamal/claude-council by Amgad El Gamal, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: .gitignore
- Architect member model Opus -> Sonnet (SKILL.md)
- Skeptic member model Opus -> Sonnet (SKILL.md)
- Pragmatist member model Opus -> Sonnet (SKILL.md)
- Researcher member model Opus -> Sonnet (SKILL.md)
- Table footnote rewritten: members sonnet, chairman opus (the main session, Brainstorm seat) (SKILL.md)
- Fallback for an invalid or missing member model Opus -> Sonnet (text) (SKILL.md)
- The four DEFAULT_MEMBERS models opus -> sonnet (council-workflow.js)
- Fallback for an invalid or missing member model opus -> sonnet (code) (council-workflow.js)
- Comment updated to match (council-workflow.js)
- Custom-members example shows model sonnet (members are Sonnet, the chair is Opus) (SKILL.md)

## Review notes

- Read SKILL.md and council-workflow.js (191 lines) in full: the script uses only the Workflow tool's agent(), parallel(), phase() and log(); no fetch, no require, no process.env, no file or network access. It runs only when the Workflow tool is called.
- The chair is the calling session and cannot be set inside the script. The Brainstorm seat is an Opus session, which is what 'chair opus' means here.
- README.md is kept as upstream.
