---
name: debug
description: Systematic debugging: find the root cause before any fix. Use on any bug, failing test or unexpected behaviour, before proposing a change.
---

# Debug

No fix before you know the cause. Guessing wastes time and hides the real bug.

## Steps
1. **Reproduce.** Get the smallest exact steps or failing test that shows it every time. Write down the command and the output. If you cannot reproduce it, say so, and gather logs rather than guessing.
2. **Read the error.** The full message, the stack trace, the first failing line (not the last). Note what changed recently: `git log -5`, `git diff`.
3. **Locate.** `room read "<symptom or function>"` to find the code path. Open only files it names (log them as `file_read`). Trace the data from where it is right to where it goes wrong; add logging or a debugger at each boundary.
4. **Compare.** Find a working case (an older commit, another input, a similar function). List every difference.
5. **Hypothesis.** Write one sentence: "X happens because Y." Change one thing to test it. If wrong, undo the change and form a new hypothesis. Never stack fixes.
6. **Failing test first.** Write a test that fails for this cause (use `tdd`). Then make the smallest change that makes it pass.
7. **Verify.** Run the new test, the whole suite and the original reproduction. Quote the output.
8. **Record.** In the task note: the cause, the fix, and how to spot it again. If the cause is a gap in the plan or rules, tell the chief of staff.
9. **Stuck after three failed hypotheses?** Stop, say what you learned and what you tried, and ask the chief of staff or the planner to question the design. Do not keep patching.

## Checklist
- [ ] Reproduced before changing anything.
- [ ] Cause stated in one sentence with evidence.
- [ ] One change at a time.
- [ ] Regression test added.
- [ ] Full suite run.

## Never
- Skip, loosen or delete a test to get green.
- Fix a symptom (a null check) when the cause is upstream.
- Say "fixed" without the run.
