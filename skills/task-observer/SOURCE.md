# Source of task-observer

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/rebelytics/one-skill-to-rule-them-all
- Commit: 3463c7c9cd2a2c2745af09c742100ad0b1465a68
- Path: .
- Licence: CC-BY-4.0
- Date: 2026-10-20
- Attribution: "task-observer" from https://github.com/rebelytics/one-skill-to-rule-them-all by Eoghan Henn and contributors, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).

## Local changes

- Dropped: .github
- Dropped: .claude-plugin
- Dropped: .gitattributes
- Dropped: CODE_OF_CONDUCT.md
- Dropped: CONTRIBUTING.md
- Dropped: SECURITY.md
- Dropped: SUPPORT.md
- Observation-log folder renamed skill-observations -> observations everywhere (text and scripts). With the workspace pinned to docs/room/notes, the log is docs/room/notes/observations/observation-log/ (SKILL.md, README.md, USER-GUIDE.md, references/environments.md, references/migration.md, references/observation-log.md, references/skill-authoring.md, references/starter-principles.md, references/weekly-review.md, scripts/new-observation.sh, scripts/session-start-scan.sh, scripts/skill-load.sh, scripts/validate-skill-bundle.py)
- Workspace anchor set to docs/room/notes under the repo root (same line count as upstream) (SKILL.md)
- User-scope workspace (~/.claude/observations/) replaced by the one repo path docs/room/notes, same line count (SKILL.md)
- User-scope fallback (~/.claude/observations/) replaced by the repo path docs/room/notes (references/environments.md)
- Upstream install command (skills CLI through npx) replaced by a pointer to SOURCE.md (README.md)

## Review notes

- Read SKILL.md in full, and scripts/new-observation.sh, session-start-scan.sh and skill-load.sh in full: local file work only (find, awk, mv, date, printf). No network, no installers, no changes to Claude Code settings. The scripts run only when the skill's steps call them.
- references/environments.md describes optional hook and CLAUDE.md activation recipes for a person to set up. Nothing in the skill runs them. A seat must not follow those recipes without the owner's approval.
- scripts/migrate-log.py and scripts/validate-skill-bundle.py are kept as upstream (dev and migration tools, never run on load). The repo-governance files are dropped.
- Its description asks to be invoked before the first tool call of every session and the core file is 691 lines (about 8,600 lines with references, loaded on demand). Link it only into the front desk seat.
- The workspace pin is not stored in the skill. The front desk's instructions must give [ABSOLUTE PATH] = <repo root>/docs/room/notes as an absolute path.
- CC BY 4.0: credit Eoghan Henn and contributors, https://github.com/rebelytics/one-skill-to-rule-them-all; changes are listed above.
- Fix round 1: the user-scope fallback ~/.claude/observations/ (SKILL.md and references/environments.md) is replaced by the repo path docs/room/notes, so the observer never writes outside the repo; the README install command is replaced.
