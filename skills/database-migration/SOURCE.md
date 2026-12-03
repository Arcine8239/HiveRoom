# Source of database-migration

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/wshobson/agents
- Commit: e66c24f24d475dff3d34cc3042038b4003ced44e
- Path: plugins/framework-migration/skills/database-migration
- Licence: MIT
- Date: 2026-12-03
- Attribution: "database-migration" from https://github.com/wshobson/agents by Seth Hobson, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md in full and references/details.md (3 Dec 2026). Markdown and code samples (Sequelize, TypeORM, Prisma, SQL) only, no scripts. The `npx ... migrate` lines are comments inside samples.
- Reference notes and code samples in markdown; the samples are examples to adapt, not commands the skill runs. Model, library and version names in it date quickly: check the project's own versions and the official docs before copying a pattern.
- For the backend-and-data and integrator seats, the only ones that write and ship migrations. A migration reaches the live database only through the deploy workflow after the user's go (rules.md); nothing in this skill changes that.
