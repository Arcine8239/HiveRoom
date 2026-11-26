# Source of trailofbits-sharp-edges

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/trailofbits/skills
- Commit: 5c99c03fb8a9ea568432ecbcba5d86e9f4ac2bf0
- Path: plugins/sharp-edges/skills/sharp-edges
- Licence: CC-BY-SA-4.0
- Date: 2026-10-20
- Attribution: "trailofbits-sharp-edges" from https://github.com/trailofbits/skills by Trail of Bits, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).
- Share-alike: anything adapted from this folder must be shared under CC BY-SA 4.0 (or a compatible licence), with this attribution.

## Local changes

- Dropped: agents
- Dropped: assets
- Skill name prefixed with trailofbits- (SKILL.md)
- Removed the allowed-tools line (a vendored skill does not pre-approve tools) (SKILL.md)

## Review notes

- Read SKILL.md and its references list: markdown guidance only (language notes include JavaScript). Its allowed-tools line (read-only tools) is removed. Its sharp-edges-analyzer agent belongs to the plugin and is not vendored.
- CC BY-SA 4.0: credit Trail of Bits, https://github.com/trailofbits/skills. Share-alike applies to this folder, so keep this SOURCE.md and the LICENSE with it. The plugin's own agents, commands and workflows are not vendored.
