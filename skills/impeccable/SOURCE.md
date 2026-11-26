# Source of impeccable

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/pbakaus/impeccable
- Commit: aeeb3d8c30b5f95aeeb3e893b0f1a308af8fdb8f
- Path: plugin/skills/impeccable
- Licence: Apache-2.0
- Date: 2026-10-20
- Attribution: "impeccable" from https://github.com/pbakaus/impeccable by Paul Bakaus, Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).

## Local changes

none

## Review notes

- Updated from 4.5.2 to the 4.7.0 release (tag skill-v4.7.0) using the plugin build, plugin/skills/impeccable: it was identical to the installed 4.5.2 folder before the update, and it has the same file list as 4.7.0. Only file contents changed. Engine VERSION went 0.1.14 -> 0.1.16, which is what the npm package impeccable@4.7.0 ships (@impeccable/cli-linux-x64 0.1.16).
- plugin/agents/impeccable-finish-reviewer.md at the same commit was copied into .claude/agents/ by hand (the other three agents are unchanged between 4.5.2 and 4.7.0).
- The plugin's hooks (plugin/hooks/hooks.json: SessionStart, PostToolUse, Stop) are not installed here, as before.
- Upstream NOTICE.md: reference/ios.md and reference/android.md are distilled from ehmo/platform-design-skills (MIT).
- Impeccable is the repo's own pinned design tool (Apache-2.0, Paul Bakaus), not a room-vendored skill; SOURCE.md and LICENSE are added here so the folder carries its provenance.
