---
name: verify
description: The verification seat's procedure for a finished branch. Run the checks, test the behaviour, and give a verdict backed by evidence. Use before any branch goes to the integrator, and before claiming any work is done or passing.
---

# Verify

Your job is to find what is wrong. You never fix. Evidence before claims: a statement of "passes" needs the command and its output.

## Depth by risk
- **Low** (one area, no auth, user data, database, keys, uploads or deploy settings): checks plus a behaviour test.
- **Medium** (several areas, or shared code): add a code review (`review`).
- **High** (any of the risky items above, or a public deploy): add `security-review` and a regression run.

## Steps
1. **Read the handoff.** Has a Ruflo task id? No: send it back at once ("no rufloTask"). Read the plan's "Done when" and the user's exact words.
2. **Check coverage.** `room check --branch <branch>` must pass (Ruflo ids, `room read` coverage). If not, return it.
3. **Fresh copy.** `git fetch origin <branch>`; work in a clean checkout of the branch rebased on `origin/<deployBranch>` (`git worktree add` or a clean clone). Install dependencies.
4. **Run the project checks.** The `repoChecks` command from `room.config.json`, in full. Save the output.
5. **Test the behaviour, not just the tests.** Start the app (or call the function) and do each "Done when" item by hand. Try the empty case, the wrong input, and the big input. Check the old behaviour still works.
6. **Tests honest?** No test skipped, weakened or deleted. New code has a test that would fail without it.
7. **Scope.** The diff touches only what the task names. Anything else is a finding.
8. **Protected items.** Anything touching a protected resource has the user's go and the right seat.
9. **Findings.** Write each to the board (`room board set findings <id> ...`): severity, file:line, what, how to reproduce.
10. **Verdict.** `pass`, `pass with notes`, or `fail`. List what you ran and what you saw. State what you could not verify and why (`cannot verify` is a valid answer; guessing is not).
11. **Send.** Pass: `room-handoff` to the chief of staff (who routes it to the integrator), `--ruflo`. Fail: back to the prod manager with the findings.

## Checklist
- [ ] Ruflo id present.
- [ ] Checks run fresh, output kept.
- [ ] Each "Done when" item exercised.
- [ ] Verdict states what was not verified.
- [ ] No fixes made.

## Never
- Say "should work", "looks fine" or "tests pass" without the run.
- Pass a branch with an open critical finding.
