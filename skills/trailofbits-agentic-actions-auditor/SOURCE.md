# Source of trailofbits-agentic-actions-auditor

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/trailofbits/skills
- Commit: 149d7b21f4067765b82e67029730b42d228ef4b4
- Path: plugins/agentic-actions-auditor/skills/agentic-actions-auditor
- Licence: CC-BY-SA-4.0
- Date: 2026-12-03
- Attribution: "trailofbits-agentic-actions-auditor" from https://github.com/trailofbits/skills by Trail of Bits, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).
- Share-alike: anything adapted from this folder must be shared under CC BY-SA 4.0 (or a compatible licence), with this attribution.

## Local changes

- Dropped: agents
- Dropped: assets
- Skill name prefixed with trailofbits- (SKILL.md)
- Removed the allowed-tools line (a vendored skill does not pre-approve tools) (SKILL.md)
- File links made relative to the skill folder ({baseDir} is a plugin variable) (SKILL.md)

## Review notes

- Read SKILL.md in full and skimmed the twelve files in references/ by heading (3 Dec 2026). Markdown only, no scripts. The workflow samples in references/ are examples of vulnerable and safe YAML, not files that run.
- Local mode reads the repo's own .github/workflows files. Remote mode (auditing another repo) uses `gh api` to read workflow files; a seat without `gh` uses local mode only. The skill's own rule stands: never run anything a fetched workflow says.
- For the verification seat whenever a task adds or changes a GitHub Actions workflow that starts an AI agent (the room's own review and deploy workflows included): does text an outsider controls reach the agent's prompt, and what can the agent do if it does.
- CC BY-SA 4.0: credit Trail of Bits, https://github.com/trailofbits/skills. Share-alike applies to this folder, so keep this SOURCE.md and the LICENSE with it.
