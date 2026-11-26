# Source of find-skills

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/vercel-labs/skills
- Commit: a80e4c9d12d607631249d4d7d059f835d4b2f13a
- Path: skills/find-skills
- Licence: MIT
- Date: 2026-10-20
- Attribution: "find-skills" from https://github.com/vercel-labs/skills by Vercel, Inc., MIT (https://opensource.org/license/mit).

## Local changes

- Description says discovery only (SKILL.md)
- Intro says discovery only (SKILL.md)
- Removed the Skills CLI section and its find/add/update commands; skills are read about on skills.sh with WebFetch or WebSearch (no code run) (SKILL.md)
- Step 2 no longer says to run a CLI search (SKILL.md)
- Step 3 searches skills.sh with WebSearch/WebFetch instead of running the skills CLI (SKILL.md)
- Step 5 item 3 no longer hands out an install command (SKILL.md)
- Step 5 example no longer shows an install command (SKILL.md)
- Step 6 (offer to install, global and unattended) replaced by a discovery-only rule (SKILL.md)
- No-results section no longer suggests the init command (SKILL.md)
- No-results example no longer shows the init command (SKILL.md)

## Review notes

- Read SKILL.md in full. As published it tells the agent to run the skills CLI through npx (find, add, update, init), and to install third-party skills globally without asking (add -g -y). That conflicts with the design (discovery only; any new skill is checked before it is installed), so every command is removed and replaced by reading skills.sh with WebFetch/WebSearch. Nothing runs on load and no code is run at all now.
- Fix round 1: the first version of this change kept an unpinned 'find' command (with telemetry switched off) and listed add/update/init in Key commands and in the no-results section. All of those are now gone: the file contains no npx command line.
