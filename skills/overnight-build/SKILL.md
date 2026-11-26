---
name: overnight-build
description: Run the room unattended overnight. The user's message asking for an overnight run is the go. Starts the queue at once, decides alone (logged "made overnight, user may reverse"), and writes a morning report. Use when the user says to start an overnight run, work overnight, or "while I sleep".
---

# Overnight build

The user will not be there. Their request for an overnight run **is the go**. Do not show a list and wait for a second yes.

## Start (orchestrator)
1. Collect the tasks: those already queued plus any the user names. Write any new one as a task with their exact words (`room task create ...`). Mark each `overnight`.
2. Pick the overnight branch name `room/overnight-<date>`. Everything finished lands there, never on the deploy branch. Nothing deploys overnight.
3. Take the flag: `room board set locks overnight --json '{"on":true,"branch":"room/overnight-<date>","tasks":["t1","t2"]}'`.
4. Tell the chief of staff: `room msg send --task overnight --from orc --to chief-of-staff --kind handoff --status ready --files - --blockers - --next "run .room/overnight.md" --ruflo <rufloTaskId>`.
5. Tell the user in two lines: what is in the run and that nothing reaches live until they approve in the morning. Then go quiet.

## During the run
- Everything follows `.room/overnight.md`. Questions go to the planner, not the user; the planner decides on the user's past decisions and standing rules and logs each choice **"made overnight, user may reverse"** with the question, the choice and the reason.
- Wording and prompt choices are decided too. Their exact before and after go in the morning report.
- Only user-only items wait: keys, renewals, live settings, money over the agreed limit, the go for a deploy. They go in the morning report, never as a question.
- At every sweep the chief of staff compares the run's task list to what is building, queued or done. Nothing is left unqueued.

## Sleep rule
The chief of staff checks every hour. If no task is left to complete and everything open waits on the user, count the check as quiet. After **5 quiet checks in a row**, tell the orchestrator; it tells the user the room is going to sleep and what it waits on, then turns the hourly check off. The user's next message wakes it.

## Morning report (orchestrator, when the user returns)
Plain English, conclusion first:
1. What finished, what did not, and why.
2. Every decision made overnight, each marked "user may reverse".
3. Wording or prompt changes: before and after.
4. What waits on the user (keys, renewals, settings, deploy go).
5. Cost, and the branch to review. Ask: "Merge `room/overnight-<date>` and deploy?" A yes is one deploy, through the integrator.
Then set `locks/overnight` to `on: false`.

## Checklist
- [ ] Run started without a second go.
- [ ] Branch is not the deploy branch.
- [ ] Every overnight decision logged.
- [ ] Morning report has the five parts.

## Never
- Deploy, or touch protected resources, overnight.
- Ask the user a question during the run.
