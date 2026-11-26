# Changelog

All notable changes to HiveRoom are listed here, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-11-26

### Added
- The first public release: 14 seats, the `room` CLI (board, messages, tasks, sessions, spawn, check, read, guard, view, sweep), the git-backed or local board, and Room View with a live message board.
- Ruflo-always and Graphify-only enforcement: board validation, `room check` in the pre-push hook and CI, and Claude Code hook adapters.
- Launcher templates for Claude Code, Codex, Gemini CLI, Aider, OpenCode and a manual launcher.
- Default rules, project rules, and the preloaded room and project-build skills, plus `tool-setup`.
- Vendored third-party skills with their licences and `THIRD-PARTY-NOTICES.md`.
