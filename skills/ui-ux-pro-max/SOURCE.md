# Source of ui-ux-pro-max

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill
- Commit: 56ea9cf174ed86786187daa9de0e6247cb0747e4
- Path: .claude/skills/ui-ux-pro-max
- Licence: MIT
- Date: 2026-10-20
- Attribution: "ui-ux-pro-max" from https://github.com/nextlevelbuilder/ui-ux-pro-max-skill by Next Level Builder, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: scripts/tests
- Dropped: scripts/validate_data.py
- Dropped: data/phosphor-icons-upstream.json
- Dropped: data/google-font-licenses.json
- Every command path (the plugin-root variable form) is now the real repo-relative path .claude/room/skills/ui-ux-pro-max/scripts/search.py, run from the repo root (SKILL.md)

## Review notes

- ON TRIAL: it stays only if it adds to Impeccable (two design skills in one session may conflict).
- Read SKILL.md and references list; scripts/core.py, search.py, design_system.py, reasoning_contract.py use only csv, json, re, os and pathlib: a local search over the CSV data. No network, no installs. Nothing is written unless --persist is passed. The npm packages (ui-ux-pro-max-cli) are not used.
- scripts/tests (fixtures and unit tests), scripts/validate_data.py (a dev check of the data), and the two large upstream catalog dumps data/phosphor-icons-upstream.json and data/google-font-licenses.json (1.3 MB, read only by that check) are dropped to keep the repo small. The search tool does not use them.
