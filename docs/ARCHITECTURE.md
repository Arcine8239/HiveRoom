# Architecture

## Pieces
- **Seats**: prompts in `.room/seats/` plus `.room/rules.md` and the default and project rules. Any AI can be a seat.
- **`room` CLI** (`scripts/room/room.mjs`): the only way seats touch shared state. Zero dependencies. See `CLI.md`.
- **Board**: JSON records for tasks, messages, sessions, agents, events, findings, costs and locks.
- **Launchers**: start a seat in a given AI tool.
- **Ruflo**: task and agent framework (mandatory). **Graphify**: the code map behind `room read`.
- **Room View**: a local web page over the board.

## Board store
Records live as files `.room/board/<collection>/<id>.json` with a `version` counter. Two modes, set by `room board init` and stored in `.room/board/.mode`:

- **Local**: a folder on one machine (git-ignored). Writes take a file lock; an update must pass `--if-version N` and is refused if the stored version differs. Good for one machine.
- **Git**: the folder is a clone on the orphan branch `room-board`. A write is: pull, check the version, write, commit, push. If the push is rejected (someone else wrote first), the write pulls again and retries from the compare step; a version clash is returned as a refusal. This is a compare-and-swap built on git's own fast-forward rule. `room board sync` pulls the latest. Works across machines and cloud sessions.

Locks are records in `locks/`. `acquire` is a create-if-absent write: it succeeds for one holder only, so two seats can never both hold the deploy lock. `release` refuses another holder.

A message record has one line: `task | from -> to | kind | status | files | blockers | next`. `room msg send` writes it and nudges the receiver.

## Launchers
`room spawn <seat>` builds the prompt (seat file, rules, brief, the user's exact words), starts it with the chosen launcher, and registers a session. Launchers: `claude`, `codex`, `gemini`, `aider`, `opencode`, and `manual` (prints the prompt to paste). Each launcher maps the tiers `deep`, `standard` and `light` to that platform's model names in `room.config.json`. Several launchers can be mixed in one room. Nudges use the launcher's own input channel (a terminal session handle) or, for `manual`, show in Room View and `room msg inbox`.

## Enforcement
Rules are enforced in layers, so they hold on any platform:
1. **Hooks, where the platform has them** (for example a session-start hook, and edit and stop gates): block direct code reads that skipped `room read`, and handoffs without a Ruflo id.
2. **The gate** (`scripts/room/lib/gate.mjs`), on every platform: `room msg send` refuses a `handoff` or `report` until the proof is on record. It reads each seat's `gate` block (`.room/seats/<seat>.json`), the board (skill-load events, map-read events, subagent rows, earlier reports), Ruflo's own store in the checkout (`.claude-flow/`: the task id must be real; team seats need a swarm, agents and tagged sub-tasks), and the written report. It also holds every message to `.room/routes.json`. The evidence is stored on the message. `room audit` gives the chief of staff the same view of every running session. Only the orchestrator can waive a gate, with a `decision` record. See `docs/ROLES.md`.
3. **`room check`** in the **pre-push hook** (for `room/*` branches) and in **CI**. It fails on: a task past `queued` with no Ruflo id; a handoff whose files lack an earlier `map_read` or `file_read` event by the sender; a delivery from a seat with no gate evidence (it did not go through `room msg send`); a mandatory tool missing from `.room/tools.json`.
4. **Pre-push guard**: refuses pushes to the deploy branch except through `room ship` under the lock, and refuses force-pushes and branch deletes.

## Room View
`room view` serves `view/index.html` and a read API over the board. It shows sessions and what each is doing, tasks by status, the message board, locks and costs. It reads the board only; actions still go through the CLI.

## Sweeps
`room sweep` re-pings stale handoffs, blockers and questions and flags stalled sessions. Run it from cron, a loop, or by hand.
