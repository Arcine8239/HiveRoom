# Contributing to HiveRoom

Thanks for helping. HiveRoom is plain Node 22 with no dependencies, so please keep it that way.

## Set up

```bash
git clone https://github.com/Arcine8239/hiveroom.git
cd hiveroom
cp room.config.example.json room.config.json     # fill the placeholders with plain values
node --test 'scripts/**/*.test.mjs'
```

Room View's browser tests run only if Playwright and Chromium are installed. Set `ROOM_PLAYWRIGHT` (path to `playwright-core`) and `ROOM_CHROMIUM` (path to the browser) if they are not found. Without them those tests are skipped, not failed.

## What a good change looks like

- **Tests first.** Add or change a `*.test.mjs` next to the file you touch. Never skip, weaken or delete a failing test to get a pass.
- **Keep the rules intact.** Ruflo task ids on every handoff, and Graphify-only code reads, are core. A change that weakens either needs a strong reason in the pull request.
- **No secrets, no personal data** in code, tests, fixtures or docs. Key names are fine; key values never.
- **Platform-neutral.** Anything a seat needs from the outside world goes through the `room` CLI (`docs/CLI.md`), not a tool only one AI vendor has.
- **Plain English** in docs and in anything a user reads.

## Adding a launcher

Add an entry to `scripts/room/launchers.json` with a `start` command template (using `{model}`, `{promptFile}` and `{systemFile}`) and a `nudge` mode (`tmux` or `none`). Test it with a real session and say which version of the tool you tried. Add the tool to the `launchers` map in `room.config.example.json`.

## Adding a skill

A skill is a folder `skills/<name>/SKILL.md` with `name` and `description` in its front matter. If it comes from another project, keep that project's `LICENSE`, add a `SOURCE.md` (upstream, path, licence, local changes) and list it in `THIRD-PARTY-NOTICES.md`.

## Pull requests

Describe what changed and why, and how you tested it. Keep one change per pull request.
