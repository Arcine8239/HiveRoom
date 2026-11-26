---
name: review
description: Review the code on a task branch for correctness, readability and fit with the plan. Use when a branch is ready for code review, before verification or merge.
---

# Code review

Find real problems. Do not rewrite the author's style. Evidence over opinion.

## Steps
1. **Context.** `room task list` for the task, its plan entry and the user's words. Read the plan's "Done when".
2. **See the change.** `git fetch origin <branch>`, then `git diff origin/<deployBranch>...origin/<branch> --stat` and the diff. Use `room read` for the code around it; open a file directly only after `room read` named it (log it with `room event add --kind file_read --detail <path>`).
3. **Run it.** Check out the branch, run `repoChecks` from `room.config.json`. Note failures with the exact output.
4. **Read in this order:**
   1. Does it do what the task says, and only that? Scope creep is a finding.
   2. Correctness: edge cases, empty and error paths, off-by-one, race conditions, resource cleanup.
   3. Tests: do they test behaviour, would they fail if the code were wrong, was any test skipped, weakened or deleted?
   4. Security basics (for a full pass use `security-review`): secrets, input, auth.
   5. Fit: follows project conventions, no dead code, no needless dependency, names clear.
   6. Docs and comments updated where behaviour changed.
5. **Write findings.** Record each with `room board set findings <id> --json '{...}'` (task, severity, file:line, what is wrong, why, suggested fix). Severity: **blocker** (wrong or unsafe), **should fix**, **nit**.
6. **Verdict.** `approve`, `approve with nits`, or `changes needed`. Conclusion first, then the list, plain English.
7. **Send.** `room-handoff` to the author (changes needed) or to verification (approve), with `--ruflo`.

## Checklist
- [ ] Ran the checks myself.
- [ ] Every finding has file, line, reason.
- [ ] Nits separated from blockers.
- [ ] Praise only if specific and true.

## Never
- Fix the code yourself: report it.
- Approve on "looks fine": show what you ran.
