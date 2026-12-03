# Source of architecture-patterns

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/wshobson/agents
- Commit: e66c24f24d475dff3d34cc3042038b4003ced44e
- Path: plugins/backend-development/skills/architecture-patterns
- Licence: MIT
- Date: 2026-12-03
- Attribution: "architecture-patterns" from https://github.com/wshobson/agents by Seth Hobson, MIT (https://opensource.org/license/mit).

## Local changes

- Related Skills section removed: it pointed at four skills that are not vendored (microservices-patterns, cqrs-implementation, saga-orchestration, event-store-design) (SKILL.md)

## Review notes

- Read SKILL.md in full and skimmed references/details.md and references/advanced-patterns.md by heading (3 Dec 2026). Markdown only, no scripts, no network calls.
- Reference notes and code samples in markdown; the samples are examples to adapt, not commands the skill runs. Model, library and version names in it date quickly: check the project's own versions and the official docs before copying a pattern.
- For the planner and the backend-and-data seat when a task draws module boundaries. Code is read through `room read` first (docs/CLI.md); the skill's advice applies to the files it names.
