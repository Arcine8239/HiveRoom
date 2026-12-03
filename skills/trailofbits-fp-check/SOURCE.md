# Source of trailofbits-fp-check

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/trailofbits/skills
- Commit: 149d7b21f4067765b82e67029730b42d228ef4b4
- Path: plugins/fp-check/skills/fp-check
- Licence: CC-BY-SA-4.0
- Date: 2026-12-03
- Attribution: "trailofbits-fp-check" from https://github.com/trailofbits/skills by Trail of Bits, CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).
- Share-alike: anything adapted from this folder must be shared under CC BY-SA 4.0 (or a compatible licence), with this attribution.

## Local changes

- Dropped: agents
- Dropped: assets
- Skill name prefixed with trailofbits- (SKILL.md)
- Removed the allowed-tools line (a vendored skill does not pre-approve tools) (SKILL.md)
- File links made relative to the skill folder ({baseDir} is a plugin variable) (SKILL.md)
- File links made relative to the references folder ({baseDir} is a plugin variable) (references/deep-verification.md, references/standard-verification.md)
- Pointer to the plugin's own agents replaced (they are not vendored) (SKILL.md)
- Pointer to the plugin's own agents replaced (they are not vendored) (references/deep-verification.md)
- Agents table replaced by a delegation table (the plugin's agents are not vendored) (references/deep-verification.md)

## Review notes

- Read SKILL.md and references/deep-verification.md in full and skimmed the other five files in references/ by heading (3 Dec 2026). Markdown only, no scripts. The plugin's hooks, its three agents and its logo are outside or dropped from this folder and are not vendored.
- For the verification seat: before a suspected security bug is reported or dismissed, prove it either way. It pairs with `trailofbits-vulnerability-triage-brocards` (quick sort) and `trailofbits-differential-review` (finding them). Proof-of-concept code stays in the task branch's scratch area and is never run against the live app.
- "Ask the user for clarification" means ask the seat that reported the finding, or the chief of staff. Subagents get a model and a board row (rules.md rule 7).
- CC BY-SA 4.0: credit Trail of Bits, https://github.com/trailofbits/skills. Share-alike applies to this folder, so keep this SOURCE.md and the LICENSE with it.
