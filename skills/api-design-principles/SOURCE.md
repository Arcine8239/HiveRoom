# Source of api-design-principles

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/wshobson/agents
- Commit: e66c24f24d475dff3d34cc3042038b4003ced44e
- Path: plugins/backend-development/skills/api-design-principles
- Licence: MIT
- Date: 2026-12-03
- Attribution: "api-design-principles" from https://github.com/wshobson/agents by Seth Hobson, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md in full, skimmed references/ (details.md, rest-best-practices.md, graphql-schema-design.md) and assets/api-design-checklist.md by heading, and read assets/rest-api-template.py (3 Dec 2026). No scripts are run by the skill, no network calls.
- assets/rest-api-template.py is a FastAPI sample file (a template to copy from, with example CORS and host settings to change); nothing starts it.
- Reference notes and code samples in markdown; the samples are examples to adapt, not commands the skill runs. Model, library and version names in it date quickly: check the project's own versions and the official docs before copying a pattern.
- For the backend-and-data seat when it designs or reviews an endpoint. Code is read through `room read` first (docs/CLI.md); the skill's advice applies to the files it names.
