---
name: tdd
description: Test-first development: write a failing test, make it pass with the smallest change, then clean up. Use when implementing any feature or bug fix, before writing the implementation.
---

# Test-first

Red, green, refactor. The test is the spec.

## Steps
1. **Read the task** (its "Done when" and test line in the plan). Find where the code lives with `room read <area>`. Find the existing test style and runner, and the `repoChecks` command.
2. **Pick the smallest behaviour** to add next. One behaviour per cycle.
3. **Red.** Write one test for it. Name it by behaviour ("rejects an empty title"), not by function. Run it. It must fail, and for the right reason (an assertion, not a typo or import error). Quote the failure.
4. **Green.** Write the least code that passes. No extra features, no speculative options. Run the test: it passes. Run the whole suite: still green.
5. **Refactor.** With tests green, remove duplication, rename, simplify. Run the suite after each step.
6. **Repeat** for the next behaviour: the normal case, then edges (empty, huge, wrong type, error from a dependency), then failure paths.
7. **Bug fix?** First write the test that reproduces the bug and watch it fail, then fix. The test stays.
8. **Commit** small, each with its test. Message says what behaviour was added.
9. **Handoff** with the test names and the output of the full run (`room-handoff`).

## What makes a good test
- Fails if the code is wrong (try breaking the code to check).
- Tests behaviour through the public interface, not private details.
- Fast, no network, no real keys. Use fakes for the outside world.
- Independent: no order, no shared state.

## Checklist
- [ ] Saw each test fail first.
- [ ] Smallest change to green.
- [ ] Full suite run after each cycle.
- [ ] Edge and error cases covered.
- [ ] No test skipped, weakened or deleted.

## Never
- Write the implementation first and the test after.
- Edit a failing test to match wrong behaviour.
