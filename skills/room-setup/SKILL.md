---
name: room-setup
description: Set up the agent room in this repo. Asks for the project's settings (name, repo, branches, launchers, board mode, session cap, checks command), writes room.config.json, installs Ruflo and Graphify, starts the board, runs room check and a dry run. Use when the user asks to set up, install or start using the agent room, or types /room-setup.
---

# Set up the room

You set up the room in this repo. Ask one question at a time, in plain English, and say what each answer is for. Never ask for a key. Use `docs/CLI.md` for the commands. Work on a branch called `room/setup`, never on the deploy branch.

## Step 1. Ask for the settings
Ask one at a time. Offer a sensible default where you can read one from the repo (`git remote get-url origin`, `git branch --show-current`, `package.json` scripts).
1. **Project name.**
2. **Repo** (the remote URL).
3. **Branches.** The deploy branch (a push there goes live; often `main`), and the work branch the room's own files and finished work live on (default `room/work`).
4. **Launchers.** Which AI tools do you have? `claude`, `codex`, `gemini`, `aider`, `opencode`, or `manual` (you paste prompts into any chat). One or several. The first is the default.
5. **Board mode.** `local` (a folder on this machine, simplest, one person) or `git` (synced through a `room-board` branch on the remote, for several machines or cloud sessions). Default local.
6. **Session cap.** Most sessions at once. Suggest 6 for a laptop, 12 for a cloud setup.
7. **Repo checks command.** One command that checks the repo (for example `npm test && npm run lint`). If there is none, say checks will be empty and `room check` will only test the room's rules.
8. **Protected things** (optional): anything only certain seats may change, such as a database or deploy settings. Default none.
Read the answers back as a short list and ask: "Is this right?"

## Step 2. Write the config
1. Copy `room.config.example.json` to `room.config.json` and fill it from the answers: `project`, `repoUrl`, `workBranch`, `deployBranch`, `sessionCap`, `repoChecks`, `deployWorkflow` (the CI workflow file name, or `none` if the project has no deploy workflow), `timeZone`, `defaultBranch`, `launchers` (one entry per launcher with its `models` map for the tiers `deep`, `standard`, `light`), `defaultLauncher`, `protected`. Delete keys that do not apply. Never write a secret value; keys are only environment variable names.
2. For each launcher, ask the user for the model name for each tier, or use the launcher's own default for all three if they do not care.
3. Create `PROJECT-RULES.md` if missing (empty, with the one-line header). Add the lines from `templates/gitignore.snippet` to `.gitignore`.
4. Copy `templates/board.md` to `docs/room/board.md`, `templates/notes-README.md` to `docs/room/notes/README.md`, and make `docs/room/logs/`.

## Step 3. Install the tools
1. Run `bash scripts/room/setup.sh`. It installs Ruflo and Graphify at their pinned versions and starts the code map build. Read each `room: <tool> ready|skipped|failed` line.
2. If one is `failed` or `skipped`, show the log (the path the script prints) and ask. Ruflo is mandatory: do not go on without it.
3. Run `room seat link-skills` so the skills are found by each platform. For a platform with MCP config, add Ruflo from `templates/mcp.snippet.json`.
4. Optionally, offer the `tool-setup` skill for extra tools (search, crawler, docs lookup).

## Step 4. Start the board
- Local: `room board init`.
- Git: `room board init --git <remote-url>`.
Then `room board list tasks` should answer with an empty list.

## Step 5. Install the guards
1. Add the pre-push hook: `room hook install`.
2. Copy `.github/workflows/room-check.yml` into place if the repo uses GitHub (it runs `room check --all` in CI). For another CI, tell the user to run `room check --all` on every branch.
3. For each launcher that supports hooks (Claude Code: `templates/settings.snippet.json`), merge the snippet. Others rely on `room check`.

## Step 6. Check and dry run
1. `room check --all`. It must pass. Fix what it names.
2. Dry run: walk a throwaway task through the board, and see the gate work. Nothing is built.
   - `room ruflo init`, then `room ruflo task "dry run" --task t0 --agent be1` (keep the id it prints: `<id>`).
   - `room task create --id t0 --title "dry run" --seat prod-backend --status assigned --branch room/t0-dry --lane fast --ruflo <id>`
   - `room msg send --task t0 --from be1 --to prod-manager --kind handoff --ruflo <id> --status ready`. **It must be refused**, with a numbered list: skills not loaded, no team, no code-map reads. That refusal is the room's enforcement; show it to the user.
   - Now do what it names, the way a real backend session would: `room skill load <each skill it lists> --agent be1 --quiet`; `room ruflo task "part a" --task t0`, `room ruflo task "part b" --task t0`, `room ruflo agent dry-a`, `room ruflo agent dry-b`; `room agent set --id dry-a --seat prod-backend --parent be1 --task t0 --name "part a"` and the same for `dry-b`; `room read README.md --agent be1`, `room read scripts --agent be1`, `room read --impact <any code file the map knows> --agent be1`.
   - `room gate check --task t0 --from be1 --to prod-manager --ruflo <id>` says ok; send the handoff again and it goes through. `room msg inbox --to prod-manager` shows it.
   - `room audit` prints the proof table.
3. If a real launcher is set, run `room spawn chief-of-staff --slug dry` and check `room session list`, then `room session close <id>`.
4. Clean up the dry-run records with `room board delete` (tasks, messages, agents, events for `t0`).
5. Tell the user what the dry run showed, in plain words: every seat is held to its skills, a Ruflo team and the code map before it can hand work on; `docs/ROLES.md` explains who does what.

## Step 7. Land it
1. Commit on `room/setup` with a plain message. Show the user the file list.
2. Ask: "Merge the room's files into the work branch now?" Only on yes: merge to the work branch. Never push to the deploy branch.
3. Tell the user: the room is ready; type `/room-start` (or paste the orchestrator prompt from `room spawn orchestrator --launcher manual`) to open it.

## Never
- Ask for or print a key value.
- Push to the deploy branch.
- Skip Ruflo, or skip the dry run's refused handoff: the user should see the gate work before the room opens.
- Leave dry-run records on the board.
