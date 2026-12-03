# Maintaining HiveRoom

This file is for whoever runs the official repository. Users of HiveRoom do not need it.

## Who does what
- **Seats and roles.** `docs/ROLES.md` is the design. A change to a seat touches three things together: its `.md` (the words), its `.json` `gate` block (what is checked) and, for a new position, `.room/routes.json`. `node scripts/room/room.mjs seat check` and the tests hold them in step.
- **The maintainer session** (an AI session run from outside any user's room) does the upkeep: it reads the live room for new rules, workstyles and features, generalises them, bumps pinned tools after testing them, checks vendor docs for model names and CLI flags, updates `CHANGELOG.md`, bumps `scripts/room/VERSION` and pushes to `main`.
- **`weekly-update`** (GitHub Actions, Sundays 20:23 UTC, official repo only) runs the tests and `scripts/maintain/drift.mjs` and keeps one open issue, "Updates available", when something drifted. It is only an alarm. It makes no changes and needs no secrets.
- **`release`** (GitHub Actions) tags `vX.Y.Z` and publishes a GitHub release, with the changelog section as notes, whenever `scripts/room/VERSION` changes on `main`. Downloaded copies follow these tags (`room maintain`).

## A maintenance pass
1. Compare the live room's rules, seats, skills and scripts with this repo. Generalise what is a workstyle or feature; strip product names, personal words, dates, keys, hosts, ids.
2. `node scripts/maintain/drift.mjs`. For each newer Ruflo or Graphify: install it in a scratch folder, run what the room uses (`ruflo --version`, `graphify extract --code-only`, `graphify query`), run the tests, then bump every copy of the pin (setup.sh, `.mcp.json`, `skills/room-setup/templates/mcp.snippet.json`, the hook message).
3. Check each vendor's official docs for model names and CLI flags; update `docs/MODELS.md` and `scripts/room/launchers.json`.
4. `node --test 'scripts/**/*.test.mjs'` and the scrub greps (product name, emails, keys, session ids, board URL).
5. Commit, then run `node scripts/maintain/known-hashes.mjs` and commit its output (it lets older copies update the seat files safely).
5a. Add to `CHANGELOG.md` under `[Unreleased]`. To release: move it under `## [x.y.z] - date`, set `scripts/room/VERSION` and `package.json` to x.y.z. The `release` workflow does the tag.
6. Commit as the maintainer account, no AI trailer, normal push (never force).

## One-time repository settings
- **Settings, Actions, General, Workflow permissions:** "Read and write permissions" (the `release` workflow needs it).
- Pin each `uses:` in `.github/workflows/` to a release tag you have checked.

## Vendored skills
A skill behind upstream is updated by hand, never automatically: read its licence, run `node scripts/room/vendor-skill.mjs` (see its header) and update its `SOURCE.md`.
