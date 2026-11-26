# Changelog

All notable changes to HiveRoom are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.1] - 2026-11-26

### Fixed
- The `room-self-maintain` workflow was rejected by GitHub (`hashFiles` is not allowed in a job-level `if`). It now checks for `room.config.json` in a step.

## [0.2.0] - 2026-11-26

### Added
- Self-maintenance for downloaded copies: `room maintain check | apply | status | watch`, a daily `room-self-maintain` workflow that opens a pull request, and the `self-maintain` skill for model names and CLI flags. Updates run on their own branch, keep your edits, and roll back if your tests fail.

### Changed
- Ruflo 3.56.7 to 3.80.8 and Graphify 0.9.92 to 0.9.120 (installed fresh and tested: `ruflo --version`, `graphify extract --code-only`, `graphify query`, and the full test suite).
- `room maintain apply` now bumps every copy of a pinned version (MCP config, hook messages), not just `setup.sh`.
- `docs/MODELS.md`: how to map the deep, standard and light tiers to each vendor's models, with where to check the live list.
- Releases are tagged and published automatically from `scripts/room/VERSION`. The weekly job now only keeps one "Updates available" issue; the optional AI pull-request job was removed.
- Clone URLs now use the repository's new name, `HiveRoom`.

## [0.1.0] - 2026-11-26

### Added
- The first public release: 14 seats, the `room` CLI (board, messages, tasks, sessions, spawn, check, read, guard, view, sweep), the git-backed or local board, and Room View with a live message board.
- Ruflo-always and Graphify-only enforcement: board validation, `room check` in the pre-push hook and CI, and Claude Code hook adapters.
- Launcher templates for Claude Code, Codex, Gemini CLI, Aider, OpenCode and a manual launcher.
- Default rules, project rules, and the preloaded room and project-build skills, plus `tool-setup`.
- Vendored third-party skills with their licences and `THIRD-PARTY-NOTICES.md`.
