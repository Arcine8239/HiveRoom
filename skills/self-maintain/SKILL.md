---
name: self-maintain
description: Keep this room up to date with the latest world: new HiveRoom releases, newer Ruflo and Graphify, current model names and CLI flags for the launchers in use. Use when the user says update the room, keep it current, check for updates, or when a maintain report says updates are available.
---

# Self-maintain

The room keeps itself current in two layers. The script layer is safe and automatic; this skill is the thinking layer for the parts a script cannot know (what the model names are today).

## 1. Script layer (no AI needed)
1. `room maintain check` writes `.room/maintain/report-<date>.md`: your HiveRoom version against the latest release, Ruflo and Graphify pins against npm and PyPI, vendored skills against their upstream.
2. If it says updates are available: `room maintain apply` (add `--dry` to preview). It works on a new branch `room/maintain-<date>`, runs `node --test` and your `repoChecks`, and rolls back if anything fails. It never pushes and never touches your default branch.
3. Files you edited are never overwritten. HiveRoom's new copy is put in `.room/maintain/incoming/<path>`; merge those by hand or ask for a merge.

## 2. Thinking layer (this skill)
Do this on the `room/maintain-<date>` branch (create it if `apply` did not), as a normal room task with a Ruflo task id. Read repo files only through Graphify (`room read`).
1. **Models.** For each launcher in `room.config.json` `launchers.*.models`, look up that vendor's current model list in their official docs. Tiers: `deep` = largest, `standard` = mid-size, `light` = smallest. Fix names that no longer exist or are clearly superseded. Say what you changed and why, with the doc link.
2. **CLI flags.** For each launcher in `scripts/room/launchers.json`, check the vendor's CLI docs for renamed or removed flags the start command uses. Update the template; keep the change minimal.
3. **Tools.** Read the incoming release notes (`CHANGELOG.md` upstream) and the drift section of the report. Bump only what the changelog or the report supports.
4. **Verify.** `node --test 'scripts/**/*.test.mjs'`, your `repoChecks`, then `room check`. Do not report success until they pass.
5. **Hand over.** Write what changed in plain English in `docs/self-maintain-<date>.md` (items, files, links). The user reviews and merges. Do not merge, push to the default branch or edit `.room/board` for this.

## Rules
- Official vendor docs only for model names and flags. If you cannot confirm a name, leave it and list it under "needs a human".
- Never write a key, token, email or session id into any file.
- Never edit `LICENSE`, a vendored skill's `SOURCE.md` or its licence file.
- Do not wake the room: no board messages for routine maintenance. Tell only the user.
