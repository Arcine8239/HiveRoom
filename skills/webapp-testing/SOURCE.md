# Source of webapp-testing

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/anthropics/skills
- Commit: 6e83444ffacecd38b93d1be8381967de84a427f6
- Path: skills/webapp-testing
- Licence: Apache-2.0
- Date: 2026-12-03
- Attribution: "webapp-testing" from https://github.com/anthropics/skills by Anthropic, PBC, Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).

## Local changes

none

## Review notes

- Read SKILL.md, scripts/with_server.py and the three examples in full, and checked LICENSE.txt is the Apache License 2.0 text (3 Dec 2026).
- scripts/with_server.py is Python (standard library only). It starts the server command(s) the caller passes (shell=True), waits for each local port, runs the caller's command, then stops the servers. It runs only when a seat calls it; no network beyond localhost, no installs. The three files in examples/ are short Playwright samples that open localhost or a file:// page and write a screenshot under /tmp; nothing runs them.
- Needs Python with Playwright and a Chromium build in the session; a seat without them says so on the board and uses the project's own e2e tests. For the frontend and verification seats, to check a change in a real browser before reporting it done.
