# Source of caveman

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/JuliusBrussee/caveman
- Commit: bad48a0e1df55e05e3f52249afa35ecc1909ee76
- Path: skills/caveman
- Licence: Apache-2.0
- Date: 2026-10-20
- Attribution: "caveman" from https://github.com/JuliusBrussee/caveman by Julius Brussee, Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).

## Local changes

none

## Review notes

- Read skills/caveman/SKILL.md and README.md in full: instructions to the model only. No scripts, no network, no installer, no settings changes.
- Only the skill folder is vendored. The CLI, proxy, installer, middleware, engine and Caveman Cloud in the same repo are not.
- Per its own rules it drops back to plain sentences for security warnings, irreversible actions and anything written to files. Link it only into seats for agent-to-agent traffic.
- The licence is Apache-2.0 (LICENSING.md: Copyright 2026 Julius Brussee); the repo also keeps LICENSE-MIT for older contributions. Caveman is a trademark of its author: the name is used here only to identify the skill.
