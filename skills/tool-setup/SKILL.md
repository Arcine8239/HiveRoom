---
name: tool-setup
description: Add a tool the room should use (web crawler, search API, docs lookup, database tool, MCP server, CLI). Interviews the user one question at a time, registers it in .room/tools.json, adds key names to .env.example, points the affected seats at it, and runs room check. Use when the user wants the room to use a new tool, or asks to add, register or require a tool.
---

# Tool setup

The room ships with only Ruflo, Graphify, git and Node. Everything else is added here. You register the tool; the user sets any keys themselves.

## Interview
Ask **one question at a time**, wait for the answer, and keep plain English. Skip a question the user already answered.
1. **Purpose.** "What is this tool for?" (one sentence).
2. **When.** "When should the room use it?" (for example "when a seat needs fresh web pages", "when checking a library's API").
3. **Source and install.** "What is the repo, package or URL, and how is it installed or run?" Get: the command to install it, the command to run or MCP config, or the API address. Ask for a `check` command that proves it works (for example `tool --version`). If the user does not know, offer to look at the tool's own docs and propose it for their approval.
4. **Mode.** "Should the room use it **when available** (optional), or **must** every relevant seat use it (mandatory)?" Explain: mandatory tools are checked by `room check`, and a missing one blocks pushes.
5. **Keys.** "Does it need a key? Give me only the variable **names**, never the values." Then: "Is there a monthly budget for it?" (a number and unit, or none). Paid tools are a last resort after free ones.
6. **Seats.** "Which seats should use it?" Suggest from `.room/seats/` (for example researcher for a crawler). Empty means all.

## Register
1. Read `.room/tools.json`. Add an entry; keep the file valid JSON and names unique:
```json
{ "name": "crawler", "purpose": "...", "invokeWhen": "...",
  "source": "https://...", "install": "...", "check": "...",
  "mode": "optional", "keys": ["CRAWLER_API_KEY"], "budget": "20 USD per month",
  "seats": ["researcher"] }
```
2. For each key name, add a line `NAME=` to `.env.example` (create it if missing) with a comment. Never a value. Make sure `.env` is in `.gitignore`.
3. For each seat in `seats`, open `.room/seats/<seat>.md` and under a section `## Tools` (create it at the end) add one line: `- <name>: <purpose>. Use when: <invokeWhen>. <Mandatory.|Optional.> Check: <check>`.
4. If `budget` is set, copy it to `room.config.json` under `budgets.<name>`.
5. Run the install command only if the user says go. Then run `check` and show the result.
6. Run `room check`. It must pass (mandatory tools must be installed and pass their `check`). Fix or report what it names.

## Tell the user
Plain English, short:
- What was registered, and whether the room must or may use it.
- What **they** must set: each key variable (where to get it, set it in their shell or secret store, never paste in chat), and any account or billing step.
- How to remove it: delete the entry from `.room/tools.json` and the seat lines.

## Checklist
- [ ] One question at a time, all six answered.
- [ ] `.room/tools.json` valid, entry complete.
- [ ] Key names in `.env.example`, no values anywhere.
- [ ] Seat files point at it.
- [ ] `room check` passes.

## Never
- Ask for, print or store a key value.
- Mark a tool mandatory without the user saying so.
- Install without the user's yes.
