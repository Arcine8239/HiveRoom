# The team: who does what in a HiveRoom

A room is run like a sports team. Every seat has one position. The room works when each seat plays its own position and trusts the others to play theirs. This page is the long version; every seat gets the short version in its prompt (`.room/rules.md`).

```mermaid
flowchart TB
    U([You]) <--> ORC["Orchestrator<br/><i>head coach</i>"]
    ORC <-->|playbook down,<br/>decisions up| COS["Chief of staff<br/><i>coach on the field</i>"]
    COS <--> PL["Planner<br/><i>sport expert</i>"]
    PL <--> RS["Researcher + scouts<br/><i>numbers person</i>"]
    PL <--> BS["Brainstorm lead + lens panel<br/><i>the expert's panel</i>"]
    COS <--> PM["Prod manager<br/><i>captain</i>"]
    PM <--> FE["Frontend team"]
    PM <--> BE["Backend and data team"]
    PM <--> IN["Information science team"]
    COS <--> VF["Verification"]
    COS <--> INT["Integrator"]
```

## Orchestrator: the head coach
- Decides **how the room plays**, not what the software is. For each request it writes a **playbook** (`docs/room/playbooks/<task>.md`): the route the work takes, the methods and skills each step must use, the resources, the limits, who decides what, and what "done" looks like.
- Is **not on the field**. Once the playbook is out, the team plays. It does not direct seats live or chase sessions.
- Makes the **strategy decisions** that come back to it, records each one in the playbook, and is the only seat that can waive a gate.
- Is the **user's only contact**: tells the user what the room is doing, what happened, what is next.
- Is pinged only by **the user** and **the chief of staff**.

## Chief of staff: the coach on the field
- **Every seat's first point of contact**, and the one seat that is pinged about everything.
- **Makes the head coach's plan happen:** moves each task along its route, points seats back to the playbook when they have a problem.
- **Sends up** anything outside the playbook: one clear question to the orchestrator, then carries the ruling down.
- **Checks the players use their equipment.** `room audit` shows, for every running session, the skills loaded, the Ruflo team, the code-map reads and the board rows; `room audit --nudge` tells the ones that are off what to fix.

## Planner, researcher and brainstorm: the sport expert and their staff
- **The planner** works out the plays the players will run: the execution plan. It always works in this order, and the gate checks it:
  1. **Research** (numbers first),
  2. **Brainstorm: ideas**,
  3. its own judgement, then **the plan**,
  4. **Brainstorm: critique** of the draft,
  5. hand the plan over.
- **The researcher** is the numbers person. One session, a lead and at least three scouts searching the live web through different lenses (primary sources; numbers and trends; critics and failures; what was not asked). It keeps digging until new searching stops changing the answer, throws away what does not matter, forms the trend, and writes one report with at least eight dated sources. It exists as its own session so all that reading never fills anyone else's context.
- **The brainstorm seat** is one session: a lead and a panel of at least four lens agents (architect, skeptic, pragmatist, user's advocate, risk and security, maintainer). Each lens gets a different brief and a different slice of the evidence, works alone, and only then are they brought together. Two jobs: **ideas** (find and rank the ways to do it) and **critique** (attack a plan). Workflow and roles: `skills/brainstorm-team`.

## Prod: the team on the field
- **The prod manager is the captain.** Prod is the biggest part of a room, so it has its own manager: it splits the plan into team tasks, starts the team sessions, keeps the pace, calls the rotations, and is pinged by the players at every step, so the chief of staff is not swamped.
- **Three kinds of team session:** frontend; backend and data; **information science** (the app's information layer: AI and LLM features, search and retrieval, data pipelines, analytics).
- **Every team session finishes its task the same way:**
  1. load its skills (each team has its own expert set: see the seat files);
  2. read the ground through the **code map** (`room read`, `room read --impact` for what depends on a change, `room read --path` for how two parts connect);
  3. break the task down with **Ruflo** (a swarm, one Ruflo task and one Ruflo agent per part);
  4. run the parts **at the same time** as subagents, each with a row on the board;
  5. integrate, test, hand off to the captain.
  Because a team does the work, a task handed to a session can be large.

## Verification, integrator, efficiency, archivist
- **Verification** proves the work is right and safe. It uses the code map's impact view to find everything a change touches, and works as a Ruflo team (code reviewer, security reviewer, app tester).
- **The integrator** merges what passed and ships under the deploy lock.
- **Efficiency** is the fast lane for small, safe fixes the user sent there.
- **The archivist** keeps the record.

## Who may message whom
Enforced by `room msg send` from `.room/routes.json`.

| From | May message |
|---|---|
| orchestrator | chief of staff |
| chief of staff | everyone except the prod teams |
| planner | chief of staff, researcher, brainstorm |
| researcher, brainstorm | chief of staff, planner, each other, prod manager |
| prod manager | chief of staff, the prod teams, researcher, brainstorm |
| prod teams | prod manager (and the chief of staff to be closed) |
| verification, integrator, efficiency, archivist | chief of staff |

## The gate: how this is enforced
Seat instructions are advice until something checks them. In HiveRoom the `room` command checks them, on every AI tool:

`room msg send` **refuses a handoff or report** until the proof is on record.

| Proof | What is checked | How a seat produces it |
|---|---|---|
| Skills | every required skill was loaded | `room skill load <name>` (or Claude Code's Skill tool) |
| Ruflo | the task id is a real task in Ruflo's store; team seats also have a swarm, enough agents and enough sub-tasks tagged with the board task | `room ruflo init / task / agent` or the Ruflo MCP tools |
| Team | enough subagent rows on the board for this task | `room agent set ... --parent <lead> --task <id>` |
| Code map | enough `room read`s, and an impact read where the seat changes or checks code | `room read`, `room read --impact` |
| Report | the written report exists, has every section, and (research) cites enough sources | the seat's skill names the sections |
| Order | research, ideas and critique are on the board before a plan; a playbook before a full-lane handoff; a plan before prod | the seats before it did their job |
| Route | the sender may message the receiver | `.room/routes.json` |

Each seat's numbers are in its `.room/seats/<seat>.json` under `gate`, and the same numbers are printed in its prompt. `room gate check` tells a seat what it is still missing. Only the orchestrator can waive a gate, for one task and one seat, and the waiver is a board record. `room check` (pre-push hook and CI) fails if a delivery reached the board without the gate's evidence.

Honest limits: a session that is determined to cheat can still write a thin report or start subagents that do little. The gate makes the right way the easy way and makes skipping it visible; the chief of staff's audit and verification catch the rest.
