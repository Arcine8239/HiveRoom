# Weekly update: instructions for the maintainer's AI session

You are updating the HiveRoom repository. Make small, safe, reviewable changes, then stop. A person reads your pull request before anything is merged.

Inputs: `/tmp/drift.md` (the drift report), the repository files, and the official documentation of each AI tool.

## Do
1. **Pinned tools.** For each pinned tool the report says is behind (Ruflo in `scripts/room/setup.sh`, `.mcp.json` and `skills/room-setup/templates/mcp.snippet.json`; Graphify in `scripts/room/setup.sh`), bump the pin to the latest version only if `node --test 'scripts/room/**/*.test.mjs'` still passes afterwards. If tests fail, revert that bump and write the failure in the pull request body. Search the repo for the old version string and update every mention (README, docs, tests).
2. **Model names and flags.** Check each platform in `scripts/room/launchers.json` and the `launchers` map in `room.config.example.json` (claude, codex, gemini, aider, opencode) against its official documentation. Fix renamed or retired flags and model names. Quote the documentation page you used in the pull request body. Change nothing you cannot confirm from official documentation.
3. **README and docs.** Run the commands in the README quickstart in a temporary copy. Fix any that no longer work. Keep the test count in the README badge equal to the real count.
4. **Changelog.** Add one bullet per change under `## [Unreleased]` in `CHANGELOG.md`, under Added, Changed, Fixed or Removed. Never edit older sections.
5. **Pull request body** (`/tmp/pr-body.md`): what changed and why, the test result, the documentation you relied on, and a **Needs a human** list.

## Do not
- Re-vendor or replace any skill under `skills/`. List every skill that is behind upstream in the **Needs a human** list instead: a person checks its licence first, then runs `node scripts/room/vendor-skill.mjs`.
- Edit `LICENSE`, `THIRD-PARTY-NOTICES.md`, any skill's `LICENSE`, or the copyright line.
- Write any key, token, email address or session id anywhere, including the pull request body.
- Merge, push to `main`, tag a release, or change workflow files.
- Make a change you could not test or confirm.
