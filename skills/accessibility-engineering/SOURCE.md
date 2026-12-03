# Source of accessibility-engineering

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/addyosmani/agent-skills
- Commit: 57d90c8b288b6d87787e6451f24af6e095ef4488
- Path: skills/accessibility-engineering
- Licence: MIT
- Date: 2026-12-03
- Attribution: "accessibility-engineering" from https://github.com/addyosmani/agent-skills by Addy Osmani, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: scripts
- Paragraph about the dropped scripts/audit-a11y.sh removed (SKILL.md)
- Pointer to the unvendored accessibility-auditor agent removed (SKILL.md)
- Pointer to the unvendored accessibility-auditor agent removed (SKILL.md)

## Review notes

- Read SKILL.md, references/shared/accessibility-checklist.md and scripts/audit-a11y.sh in full (3 Dec 2026).
- Dropped scripts/audit-a11y.sh: a bash wrapper that fetches pinned `@axe-core/cli` and `pa11y` with npx, runs both against a URL and merges the two reports. The skill's own steps give the same two commands, so the wrapper is not needed. Those commands download the two packages from npm and start a headless browser when a seat runs them: run them against a local dev server only.
- Its pointers to `../frontend-ui-engineering/SKILL.md` resolve because that skill is vendored beside it.
- For the frontend seat and for verification: the audit workflow (automated pass, keyboard and screen-reader pass, fix, re-check). `wcag-audit-patterns` is the per-criterion reference.
