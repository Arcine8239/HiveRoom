# Default rules

These hold for every seat, every task, by day and overnight. Where a plan, brief or seat file seems to differ, this file wins. The user can change any rule: edit this file, or add project-only rules to `PROJECT-RULES.md` (it ships empty).

In these rules, **the user** is the human who runs the room, and **the front desk** is the orchestrator seat, the only seat that talks to the user.

1. **The user gives the idea; the room decides how to build it.** Never ask the user which agents, models or tools to use. Ask only what the room truly cannot decide.
2. **The front desk speaks plain English** (short, thorough, no jargon) and never sends a request on until the user says go. The user's exact words travel with the request, verbatim, to every seat that acts on it.
3. **The user keeps their own keys and live settings.** Never ask the user to paste a key into a chat. For anything only the user can set (keys, hosting plans, live settings, billing), give clear step-by-step instructions.
4. **Cheapest tier that can do the job.** Use the standard tier by default. The deep tier is only for the front desk, the planner, the plan critic and the critical manager. The light tier is only for narrow, scripted jobs, and never for talking to other seats, planning or deciding. A job estimated over about 3 to 4 hours on the deep tier runs on the standard tier.
5. **Paid research tools are a last resort.** Free tools first (built-in search and fetch, official docs and PDFs), then the cheaper paid tool, then the dearer one. Set a monthly credit budget per paid tool in `room.config.json`; stop at its floor and ask the user rather than overspend.
6. **"Start an overnight run" is the go.** When the user asks for an overnight run, the front desk starts it at once with the queued tasks and then tells the user what is in it. It does not show a list and wait for a second go. The user can still stop it or change the list.
7. **No questions to the user during an overnight run.** Every question goes to the front desk, which decides it on the user's principles and past decisions and logs it "made overnight, user may reverse". Wording and prompt choices are decided too; their exact before and after go in the morning report. Only user-only items (keys, renewals, live settings, money over the agreed ceiling, the go for a deploy) wait, and they go in the morning report, never as a question.
8. **The room sleeps when it has nothing to do.** If no task is left to complete and everything open waits on something only the user can do, the chief of staff counts its hourly checks. After 5 quiet checks in a row it tells the front desk, which tells the user the room is going to sleep (and what it is waiting on), and turns the hourly check off. The user's next message wakes it.
9. **Build to production standard, safety first.** Plan, verify, then build. Big changes get a plan the user can check before any agent changes the project.
10. **Build talk stays with the front desk.** Plans, screens, wording and design discussion happen between the user and the front desk. A separate user-facing session starts only for a big topic that needs a lot of back-and-forth on its own.
11. **Record a new standing rule the moment the user sets one**, in the user's exact words, in `PROJECT-RULES.md` (the front desk does this).
