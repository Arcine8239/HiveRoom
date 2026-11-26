# Source of systematic-debugging

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/obra/superpowers
- Commit: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b
- Path: skills/systematic-debugging
- Licence: MIT
- Date: 2026-10-27
- Attribution: "systematic-debugging" from https://github.com/obra/superpowers by Jesse Vincent, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: find-polluter.sh
- Dropped: condition-based-waiting-example.ts
- Dropped: CREATION-LOG.md
- Dropped: test-academic.md
- Dropped: test-pressure-*.md (3 files)
- Pointer to the dropped find-polluter.sh replaced by the plain steps (root-cause-tracing.md)
- Pointer to the dropped example file removed (condition-based-waiting.md)
- Skill name given the way the room installs it (no superpowers: prefix) (SKILL.md)
- Skill name given the way the room installs it (no superpowers: prefix) (SKILL.md)

## Review notes

- Read SKILL.md, root-cause-tracing.md, defense-in-depth.md and condition-based-waiting.md in full, and every dropped file before dropping it (27 Oct 2026). The kept files are advice and TypeScript samples only: no scripts, no network calls, no agents or tools to start.
- Dropped find-polluter.sh: a bash loop that runs `npm test` once per test file. The repo uses pnpm, and a script that runs the whole test suite in a loop is not something a seat should start by name from a skill. The plain steps replace it.
- Dropped condition-based-waiting-example.ts: sample code from another project's thread manager (imports files this repo does not have). Dropped CREATION-LOG.md, test-academic.md and test-pressure-1/2/3.md: the skill author's own test notes, with paths that do not exist here. SKILL.md does not need any of them.
- Where the skill says "your human partner" it means the owner. In the room a seat never asks the owner directly: it sends a question to the chief of staff (rules.md, "Asking the owner").
