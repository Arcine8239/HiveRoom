# Maintaining HiveRoom

This file is for the people who run the official repository. Users of HiveRoom do not need it.

## The weekly update
Every Sunday (20:23 UTC) `.github/workflows/weekly-update.yml` runs on GitHub, with nothing of anyone's room involved:

1. It runs the tests and `scripts/maintain/drift.mjs`, which reports newer Ruflo and Graphify versions and vendored skills that are behind upstream.
2. **No AI key set:** it opens a "Weekly update" issue with that report.
3. **AI key set:** a fresh AI session follows `.github/maintainer/weekly-update.md`, makes the safe updates (pinned versions that still pass the tests, model names and flags confirmed from official documentation, README commands that no longer work) and adds an entry to `CHANGELOG.md`. A pull request is opened. It never merges and never re-vendors a skill: skills that are behind are listed under **Needs a human**.

The job runs only when the repository is `Arcine8239/HiveRoom`, so forks, template copies and downloads do not run it. Run it by hand from the Actions tab (**weekly-update**, **Run workflow**).

## One-time setup (in the repository's Settings)
1. **Secrets and variables, Actions:** add a repository secret `ANTHROPIC_API_KEY` (your own key; one weekly run uses a few minutes of work). Skip this to get the issue-only report.
2. **Actions, General, Workflow permissions:** choose "Read and write permissions" and tick "Allow GitHub Actions to create and approve pull requests".
3. **Branches:** protect `main` (require a pull request) so nothing merges without you.
4. In `.github/workflows/weekly-update.yml`, pin each `uses:` to a release tag you have checked, and compare `anthropics/claude-code-action`'s README with the inputs used here (it has not been run yet).

## Reviewing the weekly pull request
- Read the **Needs a human** list. For each skill behind upstream: read its licence, then `node scripts/room/vendor-skill.mjs` (see its header) and update its `SOURCE.md`.
- Check the changelog entry reads well, then merge.

## Releasing
0. **Downloaders update from your tags.** `room maintain` follows the newest `vX.Y.Z` tag, so a release only reaches them once you tag it. Set `scripts/room/VERSION` to the new version.
1. Move the `[Unreleased]` entries in `CHANGELOG.md` under a new `## [x.y.z] - date` heading, and bump `version` in `package.json`.
2. Merge, then tag: `git tag vX.Y.Z && git push origin vX.Y.Z`, and create a GitHub release from the tag using the changelog section as its notes.
