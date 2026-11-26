---
name: brainstorm
description: Council of perspectives plus a plan critic, for a request or problem with several ways to build it and no obvious answer. Use before planning when the approach is open. Not for a small fix or a clear request.
---

# Brainstorm

Goal: turn "we could do this many ways" into one recommended approach, with the risks named, before a plan is written. You never build.

## When
- Several valid ways to build it, with real trade-offs (cost, risk, time, user effect).
- No direct solution yet.
Skip it for a clear request: go to `plan`.

## Steps
1. **State the question** in one line, with the user's exact words. List the hard limits (budget, rules in `DEFAULT-RULES.md` and `PROJECT-RULES.md`, protected resources).
2. **Make the room.** `room read` what you need about the area (Graphify only). Create a Ruflo task for the brainstorm (`task_create`) and keep its id.
3. **Run the council.** Start 3 to 5 independent members (subagents, or `room spawn brainstorm` sessions), each with a different stance and no sight of the others:
   - the pragmatist (smallest thing that works),
   - the skeptic (what breaks, what it costs later),
   - the user's advocate (what the person using it feels),
   - the security and safety view,
   - the maintainer (how hard it is to change).
   Each returns: their pick, three reasons, the main risk, what they would test first.
4. **Cross-check.** Give each member the others' answers without names. Ask them to rank all and say what changed their mind.
5. **Synthesise.** Write one note: options (2 to 4), the council's ranking, the recommended option, why, the top risks, and what would change the pick.
6. **Plan critic.** Send the recommendation to a plan critic (deep tier): "attack this; what will go wrong?" Add its objections and your answer to each.
7. **Hand off.** Send to the planner with `room-handoff`: the note path, the pick, the open questions for the user (only what the room cannot decide).

## Output (plain English, one page)
- Question and the user's words.
- Options and the ranking.
- Recommendation and the main risk.
- Critic's objections and answers.
- What the user must decide, if anything.

## Checklist
- [ ] Members worked independently.
- [ ] A disagreement is shown, not smoothed away.
- [ ] Plan critic attacked the pick.
- [ ] Ruflo task id in the handoff.
- [ ] No code changed.

## Never
- Pick by vote count alone; weigh the reasons.
- Ask the user which model or tool to use.
