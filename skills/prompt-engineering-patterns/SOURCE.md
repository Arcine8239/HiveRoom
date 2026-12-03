# Source of prompt-engineering-patterns

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/wshobson/agents
- Commit: e66c24f24d475dff3d34cc3042038b4003ced44e
- Path: plugins/llm-application-dev/skills/prompt-engineering-patterns
- Licence: MIT
- Date: 2026-12-03
- Attribution: "prompt-engineering-patterns" from https://github.com/wshobson/agents by Seth Hobson, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: scripts

## Review notes

- Read SKILL.md in full, skimmed the six files in references/ and the two in assets/ by heading, and read the top of scripts/optimize-prompt.py (3 Dec 2026).
- Dropped scripts/optimize-prompt.py: an A/B test harness that needs numpy and an LLM client object and writes a results file. No markdown file in the skill refers to it, so nothing is lost. What is left is markdown and one JSON file of examples: nothing runs.
- Reference notes and code samples in markdown; the samples are examples to adapt, not commands the skill runs. Model, library and version names in it date quickly: check the project's own versions and the official docs before copying a pattern.
- For the information-science seat. Changes to the app's own AI prompts are the user's to approve (rules.md) and are never fast-lane work.
