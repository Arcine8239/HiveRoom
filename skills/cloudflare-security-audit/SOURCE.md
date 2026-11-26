# Source of cloudflare-security-audit

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/cloudflare/security-audit-skill
- Commit: c1c8a8c1471069fb0e188eeaff69b8e8db6564a8
- Path: skills/security-audit
- Licence: MIT
- Date: 2026-10-20
- Attribution: "cloudflare-security-audit" from https://github.com/cloudflare/security-audit-skill by Cloudflare, Inc., MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: validate-coverage-ledger.test.cjs
- Dropped: validate-findings.test.cjs
- Skill name prefixed with cloudflare- (SKILL.md)

## Review notes

- Read SKILL.md in full and grepped every .md and .cjs file: the two validators (validate-findings.cjs, validate-coverage-ledger.cjs) use only fs, path and util; no network, no child_process. It states that target code runs only inside an OS sandbox with no network, and otherwise not at all.
- It is guidance by default; the full audit workflow runs only on an explicit audit request and spawns many subagents (expensive). Its test files are dropped.
- This is cloudflare/security-audit-skill, not cloudflare/skills and not the community lookalike of the same name.
