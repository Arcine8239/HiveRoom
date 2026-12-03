# Source of supabase-postgres-best-practices

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/supabase/agent-skills
- Commit: c9be0e931b7930f7d02126d04774d904c381e7d7
- Path: skills/supabase-postgres-best-practices
- Licence: MIT
- Date: 2026-12-03
- Attribution: "supabase-postgres-best-practices" from https://github.com/supabase/agent-skills by Supabase, MIT (https://opensource.org/license/mit).

## Local changes

none

## Review notes

- Read SKILL.md and references/_sections.md in full and skimmed the 33 rule files in references/ by title and by a scan for commands and links (3 Dec 2026). Markdown only: SQL examples (wrong and right), no scripts, nothing runs. Links go to postgresql.org, supabase.com docs and github.com source references.
- Plain Postgres guidance (indexes, RLS, locking, connection pooling, schema, pagination); it does not need a Supabase account or key. For the backend-and-data seat when it writes a migration or a query, and for verification when it reviews one. Database changes still ship only as migrations after the user's go (rules.md).
- Code is read through `room read` first (docs/CLI.md); the skill's advice applies to the files it names.
