---
name: brainstorm-team
description: The brainstorm seat's workflow. A lead runs a team of subagents, each looking at one question through a different lens with different context, in one of two jobs: ideas (find and rank ways to do it) or critique (attack a plan and find the holes). Use for every plan's first step and for every plan review. One agent answering alone is not a brainstorm.
---

# Brainstorm team

One session, one lead (you), a team of lens agents. The point is **different context in, different thinking out**: each lens gets its own brief and its own slice of the evidence, works without seeing the others, and only then do you bring them together. If every agent reads the same thing and you ask them the same question, you get one answer five times.

You never build and never write the plan. You hand back a report.

## Before either job
1. **The question, verbatim.** One line, plus the user's exact words. Framing goes in the briefs, never into the question.
2. **The evidence.** Read the research report for this task first (the researcher's numbers come before ideas). Read the code only through `room read`.
3. **Ruflo team.** `room ruflo init`, then one `room ruflo agent <lens>` and one `room ruflo task "<lens>: <question>" --task <task id>` per lens (or the MCP tools `swarm_init`, `agent_spawn`, `task_create`). Give every lens a row on the board: `room agent set --id <id> --seat brainstorm --parent bs --task <task id> --name "<lens>" --activity "round 1"`.
4. **At least four lenses, run at the same time.** Start them as parallel subagents (or separate sessions where your platform has no subagents). Never run them one after another in your own head.

## The lenses
Pick at least four. Add a domain lens when the question needs one (accessibility, data, cost, legal).

| Lens | Looks for | Give it |
|---|---|---|
| Architect | how it fits the system, what it couples to | the code-map output for the area, the constraints |
| Skeptic | what breaks, hidden costs, what we will regret | the research report's failures and contradictions |
| Pragmatist | the smallest thing that works, what to cut | the deadline, the resources in the playbook |
| User's advocate | what the person using it sees and feels | the user's exact words, the product docs |
| Risk and security | abuse, data loss, protected resources | the rules, the protected list, the threat-relevant code |
| Maintainer | how hard it is to change and test later | the tests and the dependents (`room read --impact`) |

Each brief says: your lens, the question verbatim, ONLY your slice of the evidence, "work alone", and the output shape for the job.

## Job 1: ideas (`--stage ideas`)
Follow the brainstorming discipline: understand the intent, widen before narrowing, propose distinct approaches with their trade-offs, and get to one recommendation.
1. **Round 1, alone.** Each lens returns: 1 to 3 approaches, its pick, three reasons, the main risk, what it would test first, and one question nobody asked.
2. **Round 2, cross-examination.** Give each lens the others' answers with the names removed. Each ranks all the approaches and says what changed its mind and what it still rejects.
3. **Synthesis (you, with `anti-sycophancy` on).** Merge into 2 to 4 real options. Do not average the answers; do not hide a dissent.
4. **Write** `docs/room/notes/council/<task id>-ideas.md` with these sections:
   - `## Question` (and the user's exact words)
   - `## Lenses` (who looked, and what each was given)
   - `## Options` (each: what it is, cost, risk, who favoured it)
   - `## Disagreements` (where the lenses split and how you settled it, or that you did not)
   - `## Recommendation` (one option, why, what would change the pick)
   - `## Risks` (the top risks of the pick, and what to test first)

## Job 2: critique (`--stage critique`)
The team attacks a draft plan. The job is to find what will go wrong, not to agree.
1. **Each lens reads the plan through its lens** and checks its claims against the code (`room read`, `room read --impact`): fit to the user's words (nothing less, nothing extra), truth of every claim about the code, gaps (missing tests, callers, a migration with no way back, two teams on one file, an order that cannot run), rules (protected resources, the deploy lock, tiers, every sub-task with a Ruflo task), and cost.
2. **Each returns numbered findings**, most serious first: what is wrong, the evidence (file and line, or the plan's own words), a concrete fix. Also what holds up, in one line. No praise.
3. **You merge**: drop duplicates, keep every finding with evidence, rank them.
4. **Write** `docs/room/notes/council/<task id>-critique.md`:
   - `## Verdict` (first word: `ready`, `revise` or `rethink`)
   - `## Lenses`
   - `## Findings` (numbered; evidence and fix for each)
   - `## What holds up`
5. When the planner pushes back, change a finding only for new evidence. At most two rounds; what is still open is listed for the planner's "Open points".

## Hand back
Commit and push the file, then `room msg send --kind report --stage ideas|critique --files <the file> --ruflo <your Ruflo task id> --from bs --to <whoever asked> --task <task id>`. The gate refuses the report without the team (four rows, four Ruflo agents and tasks) and without every section.

## Never
- Answer alone, or run the lenses one at a time in one context.
- Give every lens the same brief.
- Smooth a disagreement away, or pad a weak idea.
- Turn the answer into a plan, or build.
