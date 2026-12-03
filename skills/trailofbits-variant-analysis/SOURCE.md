# Source of trailofbits-variant-analysis

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/trailofbits/skills
- Commit: 149d7b21f4067765b82e67029730b42d228ef4b4
- Path: plugins/variant-analysis/skills/variant-analysis
- Licence: CC-BY-SA-4.0
- Date: 2026-12-03
- Attribution: "trailofbits-variant-analysis" from https://github.com/trailofbits/skills by Trail of Bits, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).
- Share-alike: anything adapted from this folder must be shared under CC BY-SA 4.0 (or a compatible licence), with this attribution.

## Local changes

- Dropped: agents
- Dropped: assets
- Skill name prefixed with trailofbits- (SKILL.md)
- Pointer to the unvendored audit-context-building skill replaced (SKILL.md)
- Pointer to the unvendored issue-writer skill removed (SKILL.md)
- Pointer to the unvendored audit-context-building skill replaced (SKILL.md)
- Workflow section replaced: the plugin's /variant-analysis:variants command is not vendored (SKILL.md)

## Review notes

- Read SKILL.md in full, skimmed the four files in references/ and the report template by heading, and looked through the ten query templates in resources/ (3 Dec 2026). No scripts. resources/codeql/*.ql and resources/semgrep/*.yaml are query templates: they do nothing unless a seat runs CodeQL or Semgrep on them, and neither tool is needed for the method (ripgrep is its first rung).
- For the verification seat: after one bug is confirmed, find the others like it before the fix is called done. Code is read through `room read` first (docs/CLI.md); the skill's advice applies to the files it names.
- CC BY-SA 4.0: credit Trail of Bits, https://github.com/trailofbits/skills. Share-alike applies to this folder, so keep this SOURCE.md and the LICENSE with it.
