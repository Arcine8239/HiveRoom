<div align="center">

# HiveRoom

**A team of AI coding agents that build your project together, while you talk to just one of them.**

Works with Claude Code, Codex, Gemini CLI, Aider, OpenCode, or any chat you can paste into.

![License: MIT](https://img.shields.io/badge/license-MIT-blue)
![Node 22+](https://img.shields.io/badge/node-%E2%89%A522-339933)
![Dependencies: none](https://img.shields.io/badge/dependencies-none-brightgreen)
![Tests: 399 passing](https://img.shields.io/badge/tests-399%20passing-brightgreen)

<img src="docs/images/room-view.png" alt="The HiveRoom Room View: a pixel-art office where every agent sits at its team's desk, with a live message board underneath" width="860">

*The Room View: who is working on what, live, with the message board underneath.*

</div>

---

## What is HiveRoom?

HiveRoom turns one AI assistant into a small software team. You describe what you want in plain English to a single **orchestrator**. Behind it, specialist **seats** work like a sports team: a head coach who sets the strategy, a coach on the field who keeps everyone on it, a planner with a researcher and a brainstorm panel, a captain running frontend, backend and information-science teams, a verifier and an integrator. They plan the work, build it in parallel on separate git branches, test it, and ship it through one safe route.

The seats coordinate through a shared **board** (tasks, messages, locks) and a small command-line tool, `room`. You can watch everything happen in **Room View**, a live pixel-art office in your browser.

### Why use it

- **You talk to one seat.** Everything else is handled for you, and reported back in plain English.
- **It works with any AI tool.** The board is plain files and git, the interface is a shell command. No vendor lock-in, and you can mix tools in one room.
- **Roles that are enforced, not just described.** Every seat has a gate: the `room` command refuses its handoff until there is proof it loaded its skills, ran the work through a [Ruflo](https://github.com/ruvnet/ruflo) team, read the code through the [Graphify](https://pypi.org/project/graphifyy/) map, and that the steps before it happened. See [`docs/ROLES.md`](docs/ROLES.md).
- **Work is done by teams.** Research is a lead with scouts, brainstorm is a lead with a panel of lenses, every build session runs its own team of subagents.
- **Safe shipping.** Only one seat can deploy, only while holding a lock, never by force-push.
- **Zero dependencies.** The room itself is plain Node 22 scripts.

---

## How it works

```mermaid
flowchart LR
    You([You]) -->|plain English| ORC[Orchestrator]
    ORC --> COS[Chief of staff]
    COS --> PLAN[Planner]
    PLAN --> RS[Researcher + scouts]
    PLAN --> BS[Brainstorm panel]
    COS --> PM[Prod manager]
    PM --> FE[Frontend]
    PM --> BE[Backend]
    PM --> AI[Information science]
    FE & BE & AI --> VER[Verification]
    VER --> INT[Integrator]
    INT -->|deploy lock| SHIP[(main)]
    subgraph BOARD [Shared board]
      T[tasks] --- M[messages] --- L[locks]
    end
    ORC & COS & PLAN & PM & FE & BE & AI & VER & INT <--> BOARD
    BOARD --> VIEW[Room View in your browser]
```

1. You tell the orchestrator what you want. It writes a request and waits for your **go**, then writes the **playbook**: how the room will tackle it.
2. The chief of staff runs the route. The planner asks the **researcher** for live numbers first, then the **brainstorm panel** for ideas, writes the plan, and has the panel attack it.
3. The prod manager splits the plan across teams. Each team session breaks its task down with **Ruflo** and builds the parts in parallel with subagents, on its own `room/...` branch, reading code only through the **Graphify** map.
4. Verification tests and attacks the result. It never fixes, it only reports.
5. The integrator merges verified branches and deploys under the **deploy lock**, and rolls back if it fails.
6. You get a plain-English report.

---

## Requirements

| You need | Why |
|---|---|
| **Node.js 22 or newer** | the `room` command and Room View |
| **git** | branches, the board's git mode, the safety hook |
| **An AI tool** that can run shell commands | Claude Code, Codex, Gemini CLI, Aider or OpenCode. Or any chat, in manual mode |
| **npm** and **Python 3 with pip** (optional but recommended) | `setup` installs Ruflo (npm) and Graphify (pip). Without them HiveRoom still starts, but the Ruflo and Graphify rules cannot be satisfied |
| **tmux** (optional) | lets `room spawn` start sessions for you. Without it you paste prompts yourself |

---

## Install, step by step

You add HiveRoom to **your own project**. Your project needs to be a git repo.

### 1. Get HiveRoom

```bash
git clone https://github.com/Arcine8239/HiveRoom.git
```

(Or click **Use this template** on GitHub to start a repo from it.)

### 2. Copy it into your project

From inside your project folder:

```bash
rsync -a --exclude .git --exclude README.md --exclude LICENSE ../hiveroom/ ./
```

No `rsync`? Copy these into your project root by hand: `.room/`, `scripts/`, `skills/`, `view/`, `docs/`, `.github/`, `.claude/`, `.mcp.json`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `DEFAULT-RULES.md`, `PROJECT-RULES.md`, `room.config.example.json`, `THIRD-PARTY-NOTICES.md`.

> Keep your own `LICENSE` and `README.md`. HiveRoom's licence and the licences of its bundled skills are in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

### 3. Install Ruflo and Graphify

```bash
bash scripts/room/setup.sh
```

You should see one line per tool, like `room: ruflo ready` and `room: graphify ready`. `room: map building` means Graphify is building the code map in the background (about a minute). The script is safe to run again, and never fails your session.

### 4. Write your config

```bash
cp room.config.example.json room.config.json
```

Open `room.config.json` and fill in the `<placeholders>`. The ones that matter:

| Setting | What to put |
|---|---|
| `project` | your project's name |
| `workBranch` | the branch the room works from, for example `room/work` |
| `deployBranch`, `defaultBranch` | usually `main` |
| `timeZone` | for example `UTC` or `Europe/London` |
| `sessionCap` | most AI sessions running at once, for example `6` |
| `repoChecks` | one command that checks your repo, for example `npm test` |
| `deployWorkflow` | your CI deploy file name in `.github/workflows/`, or `none` |
| `launcher` | which AI tool to start seats with: `claude`, `codex`, `gemini`, `aider`, `opencode` or `manual` |
| `launchers.<tool>.models` | map the three tiers to model names that tool accepts: `deep` (biggest), `standard`, `light` (smallest) |

Prefer a guided setup? Skip this step: your AI tool will ask you these questions in step 6.

### 5. Start the board and the safety hook

```bash
node scripts/room/room.mjs board init      # local mode: a folder on this machine
node scripts/room/room.mjs hook install    # refuses pushes that skip the rules
node scripts/room/room.mjs seat check      # should print "14 seats ok"
```

Tip: make `room` a short command with `alias room="node scripts/room/room.mjs"`, or run `npm link` in this folder.

**Several machines or cloud sessions?** Use git mode, where the board lives on a `room-board` branch of your repo:
`room board init --git` (it uses your `origin` remote).

### 6. Open your AI tool and start the room

Pick your tool:

<details open>
<summary><b>Claude Code</b></summary>

```text
/room-setup      # first time only: asks about your project and checks everything
/room-start      # opens the room; you are now talking to the orchestrator
```

Claude Code also gets two hooks from `.claude/settings.json`: a read gate (blocks reading code that skipped Graphify) and a skill gate.
</details>

<details>
<summary><b>Codex, Gemini CLI, Aider, OpenCode</b></summary>

Start the tool in your project and say:

```text
Read AGENTS.md, then follow skills/room-setup/SKILL.md.
```

and later:

```text
Follow skills/room-start/SKILL.md.
```

To let HiveRoom start more seats for you, set `launcher` in `room.config.json` and check the start command for your tool in [`scripts/room/launchers.json`](scripts/room/launchers.json) (see [Platform support](#platform-support-and-honest-limits)).
</details>

<details>
<summary><b>Any chat (manual mode)</b></summary>

```bash
node scripts/room/room.mjs spawn orchestrator --launcher manual
```

It prints two file paths. Paste the system text and the first message into any chat. Whenever the AI needs a `room` command run, run it and paste the output back.
</details>

### 7. Open the Room View

```bash
node scripts/room/room.mjs view --open
```

Opens `http://127.0.0.1:4747/`: the live office, a status bar (sessions, queue, deploy lock), and the message board.

---

## Your first build

1. In the orchestrator's chat, say what you want, in your own words: *"Add a dark-mode toggle to the settings page."*
2. The orchestrator shows you a short request and asks **"Send this?"** Say **go**.
3. Watch Room View: the planner, then the teams, light up. Messages appear on the board.
4. When verification passes, the integrator ships it. You get a plain-English summary.

Small, safe fixes can take the **fast lane** (the efficiency seat); anything touching auth, user data, a database or deploy settings always takes the full route.

---

## The seats

| Seat | Tier | What it does |
|---|---|---|
| **orchestrator** (head coach) | deep | Your only contact. Sets the strategy for each request in a playbook, makes the decisions that come back to it. Not on the field. |
| **chief of staff** (coach on the field) | standard | Every seat's first contact. Keeps the room on the playbook, routes work, audits that sessions use their skills, Ruflo and the code map. |
| **planner** (sport expert) | deep | Research first, then brainstorm, then the execution plan, then a critique. |
| **researcher** (numbers person) | standard | A lead and scouts that dig the live web and report the numbers and the trend, with sources. |
| **brainstorm** (the panel) | deep lead | A lead and a panel of lens agents: ideas for a plan, and critiques of one. |
| **prod manager** (captain) | standard | Splits the plan into team tasks, runs the build teams, keeps the pace. |
| **frontend / backend / information science** (players) | standard (one deep frontend lead) | Each session finishes one task with its own Ruflo team of subagents, on a task branch. |
| **verification** | standard | Tests and attacks finished work, using the code map to find everything a change touches. Never fixes. |
| **integrator** | standard | Merges verified branches and deploys under the lock. |
| **efficiency** | standard | Fast lane for small, safe fixes. |
| **archivist** | standard | Keeps logs and notes. |

The full picture, who may message whom, and how it is enforced: [`docs/ROLES.md`](docs/ROLES.md).

**Tiers** (`deep`, `standard`, `light`) are abstract. `room.config.json` maps each to a real model for each AI tool, so the same room runs on any of them.

---

## Rules

- [`DEFAULT-RULES.md`](DEFAULT-RULES.md): rules that hold for every project. You can edit them.
- [`PROJECT-RULES.md`](PROJECT-RULES.md): yours, one rule per line in your exact words. The orchestrator adds to it when you set a standing rule.
- [`.room/rules.md`](.room/rules.md): the working rules every seat follows (branches, locks, handoffs, wrap-up).

## Enforced, on every AI tool

`room msg send` refuses a handoff or report until the proof is on record. `room gate check` tells a seat what it is missing; `room audit` shows the chief of staff the whole room.

| | What is enforced | How |
|---|---|---|
| **Skills** | Each seat loaded the skills its seat file requires. | `room skill load <name>` records it (Claude Code's Skill tool is recorded too). |
| **Ruflo, always, as a team** | The Ruflo task id is real. Team seats have a swarm, enough agents and enough sub-tasks. | The gate reads Ruflo's own store. A made-up id is refused. |
| **Graphify only** | Seats read code only through `room read` (and `--impact`, `--explain`, `--path`). | The gate counts map reads; Claude Code also blocks other reads with a hook; `room check` flags files nobody read through the map. |
| **Order** | Research, then ideas, then the plan, then a critique. A playbook before any full-lane work. | The gate looks for the earlier reports on the board. |
| **Positions** | Who may message whom. Only the chief of staff reaches the orchestrator. | `.room/routes.json`, checked on every message. |
| **No back door** | A delivery that skipped the gate. | `room check` in the pre-push hook and CI. |

## Skills

Type these as slash commands in Claude Code. In other tools, open `skills/<name>/SKILL.md` and follow it.

| Room | Project |
|---|---|
| `room-setup`, `room-start`, `room-end` | `brainstorm`, `plan` |
| `room-status`, `room-handoff` | `review`, `security-review` |
| `side-brainstorm`, `side-task` (quick side jobs off your project) | `verify`, `debug`, `tdd` |
| `overnight-build` (it decides alone and reports in the morning) | `fast-lane`, `deploy-checklist` |
| `tool-setup` (teach the room a new tool) | `self-maintain` (keep the room current) |

It also bundles about 80 skills so each team has expert knowledge: design and frontend (`impeccable`, `ui-ux-pro-max`, `frontend-design`, accessibility and end-to-end testing), backend and data (API design, architecture, Postgres, migrations, auth), information science (prompts, retrieval, embeddings, evaluation), engineering method (`test-driven-development`, `systematic-debugging`, `writing-plans`, `dispatching-parallel-agents`), the room's own `brainstorm-team` and `research-dig`, and security skills from Trail of Bits and Cloudflare. Sources and licences: [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

## Staying up to date (self-maintenance)

Your copy keeps itself current. It does this without the room: no board messages, nothing wakes a session.

| What | How |
|---|---|
| **See what is old** | `room maintain check` compares your HiveRoom version, the Ruflo and Graphify pins and the vendored skills with the latest, and writes `.room/maintain/report-<date>.md`. |
| **Update safely** | `room maintain apply` works on its own branch `room/maintain-<date>`, runs your tests, and **rolls back if they fail**. It never pushes and never touches your main branch. `--dry` previews. |
| **Your edits are safe** | A HiveRoom file you changed is never overwritten. The new version is saved in `.room/maintain/incoming/` for you to merge. |
| **Every day, automatically** | `.github/workflows/room-self-maintain.yml` opens a pull request when there is something to update. It never merges. Needs *Settings, Actions, General, Allow GitHub Actions to create and approve pull requests*. |
| **Locally, continuously** | `room maintain watch --every 24h` (set `"maintain": {"auto": "apply"}` in `room.config.json` to also apply on its own branch). |
| **Model names and CLI flags** | Ask your AI to run the **`self-maintain`** skill. It checks each vendor's official docs and fixes the names in your config on the same kind of branch. |

Model names per vendor: [`docs/MODELS.md`](docs/MODELS.md). Releases come from [Releases](https://github.com/Arcine8239/HiveRoom/releases) on this repo. To follow a fork instead, set `maintain.upstream` in `room.config.json`.

---

## Adding your own tools

HiveRoom ships with only what it can bring itself: Ruflo, Graphify, git and Node. To teach it anything else (a web crawler, a search API, a docs lookup, a database tool), run the **`tool-setup`** skill. It asks what the tool is for, when it should be used, where it lives and how it is installed, and whether the room *may* use it or *must* use it. Mandatory tools are checked by `room check`.

---

## Command cheat sheet

```bash
room board init | get | set | update | list | acquire | release
room task create | assign | status | list
room msg send --task t1 --from be1 --to verification --kind handoff --ruflo <id>
room msg inbox --to <seat>
room read <path-or-question>       # Graphify code map
room read --impact <file>          # what depends on it
room skill load <name>             # load a skill (and record it)
room ruflo init | task | agent     # Ruflo on any platform
room gate check --task t1 --from be1   # what am I missing?
room audit --nudge                 # is every session using its tools?
room check                         # the rules, as a check
room spawn <seat>                  # start a seat
room view --open                   # Room View
room sweep                         # re-ping stale handoffs and stalled sessions
room maintain check | apply        # keep your copy of HiveRoom up to date
```

Full reference: [`docs/CLI.md`](docs/CLI.md). Design: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Platform support and honest limits

| | Status |
|---|---|
| Board, `room` CLI, checks, pre-push guard, Room View | Tested: 385 tests pass, including two clones racing for one lock and Room View in a real browser |
| Claude Code hooks | Tested |
| Starting seats automatically in **Codex, Gemini CLI, Aider, OpenCode** | **Not tested.** Their entries in `launchers.json` are templates: check the flags against your installed version. `manual` always works |
| Aider | Cannot be nudged once running, so it reads its inbox by itself |
| Cost tracking | Not included. Add one with `tool-setup` if you want it |

---

## FAQ and troubleshooting

**`room: ruflo failed` or `skipped` in setup.** You need `npm` (Ruflo) and Python 3 with `pip` (Graphify). Install them and run `bash scripts/room/setup.sh` again.

**`room read` says "the map is still building".** Wait a minute and try again. Graphify builds the map in the background.

**`room msg send` says a handoff needs a rufloTask.** That is the rule working. Create the Ruflo task first, then pass its id with `--ruflo`.

**`seat check` says a `{{placeholder}}` has no value.** A setting in `room.config.json` is still a `<placeholder>`. Fill it in (use `none` for `deployWorkflow` if you have no deploy workflow).

**A push is refused.** The pre-push hook blocks pushes to your deploy branch except through `room ship`, force-pushes, branch deletes, and `room/*` branches that fail `room check`. Read the one-line reason it prints.

**Do I need an API key?** HiveRoom itself needs none. Your AI tool brings its own.

**Is my code sent anywhere?** The Graphify map is built locally with every model backend switched off. Which model sees your code is up to the AI tool you choose.

---

## Changelog

See [`CHANGELOG.md`](CHANGELOG.md). Maintainers: [`MAINTAINING.md`](MAINTAINING.md).

## Contributing

Issues and pull requests are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md). Run the tests with:

```bash
node --test 'scripts/**/*.test.mjs'
```

## Licence

HiveRoom is MIT licensed, copyright Kshitij Mutyala. Bundled skills keep their own licences (some are Apache-2.0, CC BY 4.0 or CC BY-SA 4.0): see [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
