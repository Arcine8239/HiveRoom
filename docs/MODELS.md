# Choosing models for the tiers

HiveRoom never names a model in its rules. Seats ask for a **tier**, and `room.config.json` maps each tier to a model for the launcher you use:

| Tier | Used for | Pick |
|---|---|---|
| `deep` | front desk, planner, brainstorm lead, critical manager | your vendor's most capable model |
| `standard` | everything by default | the mid-size model |
| `light` | narrow, scripted jobs only | the smallest, cheapest model |

Model names change often and vendors disagree with each other's old docs, so prefer a **stable alias** over a dated name when the tool has one, and check the vendor's own list when in doubt. Last checked 26 Nov 2026 against each vendor's docs.

| Launcher | How to see the live list | Notes |
|---|---|---|
| `claude` | `/model` in Claude Code; [model config](https://code.claude.com/docs/en/model-config) | Aliases `opus`, `sonnet`, `haiku` follow the recommended version. Use a full model name only to pin one. |
| `codex` | `/model` in the Codex CLI; [Codex models](https://developers.openai.com/codex/models) | `-m` / `--model`. Names differ between doc pages and change fast: use what `/model` shows. |
| `gemini` | [Gemini CLI model selection](https://geminicli.com/docs/cli/cli-reference) | `-m` / `--model` (default `auto`); `-i` / `--prompt-interactive` runs the prompt and stays interactive. Shorthands like `flash` work. |
| `opencode` | `opencode models` | Format is `provider/model`. |
| `aider` | `aider --list-models <text>` | Pass the model name your provider documents. |

If a tier's model stops existing, the launcher prints an error when a seat starts. Fix the name in `room.config.json`. `room maintain` and the `self-maintain` skill re-check these pages.
