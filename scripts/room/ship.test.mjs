// node --test scripts/room/ship.test.mjs
// Every test builds its own throw-away "remote" (a bare repo in os.tmpdir()) and clones of it. Nothing here touches this repo or its real origin.
import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gitEnv, gitIn, merge, rollback, run, syncWork } from "./ship.mjs";

const SHIP = fileURLToPath(new URL("./ship.mjs", import.meta.url));
const DEPLOY = "test/test-deploy";
const WORK = "test/test-work";
const FEATURE = "test/feature-a";
const LOCK_HELD = "room: the deploy lock is held by integrator; wait for it";

/** Plain git, run in `cwd`, returning trimmed stdout. Used to set up and to look at the result; the code under test goes through gitIn. */
function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: gitEnv(process.env) }).trim();
}

/** The branch a clone is on, or "(detached)". */
const onBranch = (cwd) => {
  try {
    return git(cwd, "symbolic-ref", "-q", "--short", "HEAD");
  } catch {
    return "(detached)";
  }
};

function commitFile(cwd, file, text, message) {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}

function clone(origin, dir, name) {
  git(tmpdir(), "clone", "-q", origin, dir);
  git(dir, "config", "user.name", name);
  git(dir, "config", "user.email", `${name}@example.test`);
  git(dir, "config", "commit.gpgsign", "false");
  return dir;
}

/**
 * origin.git (bare) holding `main`, the deploy branch and one feature branch that adds feature.txt; plus an `integrator` clone and
 * an `other` clone. `cleanup` removes the lot.
 */
async function makeRoom(t) {
  const base = await mkdtemp(join(tmpdir(), "room-ship-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const origin = join(base, "origin.git");
  git(base, "init", "-q", "--bare", "-b", "main", origin);

  const seed = clone(origin, join(base, "seed"), "seed");
  git(seed, "checkout", "-q", "-b", "main");
  commitFile(seed, "a.txt", "one\n", "base");
  git(seed, "push", "-q", "origin", "main");
  git(seed, "checkout", "-q", "-b", DEPLOY);
  commitFile(seed, "deploy.txt", "deploy\n", "deploy tip");
  git(seed, "push", "-q", "origin", DEPLOY);
  git(seed, "checkout", "-q", "-b", FEATURE);
  commitFile(seed, "feature.txt", "feature\n", "feature work");
  git(seed, "push", "-q", "origin", FEATURE);
  // The work branch: the room's own files (here work.txt), without anything the deploy branch has merged since.
  git(seed, "checkout", "-q", "-b", WORK, "main");
  commitFile(seed, "work.txt", "work\n", "work tip");
  git(seed, "push", "-q", "origin", WORK);

  const integrator = clone(origin, join(base, "integrator"), "integrator");
  const other = clone(origin, join(base, "other"), "other");
  return { base, origin, seed, integrator, other, remoteTip: () => git(origin, "rev-parse", DEPLOY), workTip: () => git(origin, "rev-parse", WORK) };
}

/** Deps for the library: real git in `cwd`, a recording wrapper, and a lock that reads as `lock`. */
function deps(cwd, lock) {
  const calls = [];
  const real = gitIn(cwd);
  return { calls, git: async (args) => (calls.push(args), real(args)), lockHolder: async () => lock };
}

test("merge refuses when the lock is held by another seat: exact message, git never touched, nothing pushed", async (t) => {
  const r = await makeRoom(t);
  const d = deps(r.integrator, "integrator");
  const before = r.remoteTip();
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "efficiency" }, d), { message: LOCK_HELD });
  assert.deepEqual(d.calls, []);
  assert.equal(r.remoteTip(), before);
});

test("merge refuses when nobody holds the lock", async (t) => {
  const r = await makeRoom(t);
  const d = deps(r.integrator, null);
  const before = r.remoteTip();
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d), /room: the deploy lock is free; take it before you merge/);
  assert.deepEqual(d.calls, []);
  assert.equal(r.remoteTip(), before);
});

test("a clean merge pushes exactly one merge commit and returns its sha", async (t) => {
  const r = await makeRoom(t);
  const before = r.remoteTip();
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));

  assert.equal(r.remoteTip(), sha, "the remote deploy branch is at the returned sha");
  assert.equal(git(r.origin, "rev-list", "--count", `${before}..${sha}`), "2", "the feature commit plus the merge commit");
  assert.equal(git(r.origin, "rev-list", "--merges", "--count", `${before}..${sha}`), "1", "one merge commit");
  assert.equal(git(r.origin, "rev-list", "--parents", "-n", "1", sha).split(" ")[1], before, "first parent is the old deploy tip");
  assert.equal(git(r.origin, "log", "-1", "--format=%s", sha), `merge(room): ${FEATURE}`);
  assert.equal(git(r.origin, "show", `${sha}:feature.txt`), "feature");
});

test("merge works from a clone whose local deploy branch is behind the remote", async (t) => {
  const r = await makeRoom(t);
  // The integrator's clone has the deploy branch checked out and current...
  git(r.integrator, "checkout", "-q", DEPLOY);
  // ...then someone else pushes to deploy.
  git(r.other, "checkout", "-q", DEPLOY);
  const moved = commitFile(r.other, "later.txt", "later\n", "later change");
  git(r.other, "push", "-q", "origin", DEPLOY);

  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  assert.equal(r.remoteTip(), sha);
  assert.equal(git(r.origin, "rev-list", "--parents", "-n", "1", sha).split(" ")[1], moved, "merged on top of the newer deploy tip");
  assert.equal(git(r.origin, "show", `${sha}:later.txt`), "later");
  assert.equal(git(r.origin, "show", `${sha}:feature.txt`), "feature");
});

test("merge refuses a local deploy branch that is AHEAD of origin: nothing merged, nothing pushed, the stray commit left alone", async (t) => {
  const r = await makeRoom(t);
  // A commit made on the integrator's deploy branch and never pushed (a killed run, a failed undo, a hand fix).
  git(r.integrator, "checkout", "-q", DEPLOY);
  const stray = commitFile(r.integrator, "stray.txt", "stray\n", "stray local commit");
  const before = r.remoteTip();

  const d = deps(r.integrator, "integrator");
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d), {
    message: `room: local ${DEPLOY} has commits that are not on origin/${DEPLOY}; fix the clone by hand`,
  });
  assert.equal(r.remoteTip(), before, "the stray commit never reached the remote");
  assert.ok(!d.calls.some((a) => a[0] === "push" || (a[0] === "merge" && a.includes("--no-ff"))), "no merge, no push");
  assert.equal(git(r.integrator, "rev-parse", "HEAD"), stray, "local deploy untouched");
  assert.equal(git(r.integrator, "status", "--porcelain"), "");
});

test("a branch that conflicts: merge aborted, working tree clean, nothing pushed, the 'send it back' message", async (t) => {
  const r = await makeRoom(t);
  // deploy and the feature branch both change a.txt line 1 differently.
  git(r.other, "checkout", "-q", DEPLOY);
  commitFile(r.other, "a.txt", "deploy side\n", "deploy edits a");
  git(r.other, "push", "-q", "origin", DEPLOY);
  git(r.other, "checkout", "-q", FEATURE);
  commitFile(r.other, "a.txt", "feature side\n", "feature edits a");
  git(r.other, "push", "-q", "origin", FEATURE);

  const before = r.remoteTip();
  await assert.rejects(
    merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")),
    { message: `room: ${FEATURE} does not merge cleanly into ${DEPLOY}; send it back to its team` },
  );
  assert.equal(r.remoteTip(), before, "nothing pushed");
  assert.equal(git(r.integrator, "status", "--porcelain"), "", "working tree clean");
  assert.equal(git(r.integrator, "rev-parse", DEPLOY), before, "local deploy still at the old tip");
  assert.equal(onBranch(r.integrator), "main", "the checkout is back where it started");
  assert.throws(() => git(r.integrator, "rev-parse", "-q", "--verify", "MERGE_HEAD"), "no merge left in progress");
});

test("a branch that is not on the remote fails without being called a conflict, and pushes nothing", async (t) => {
  const r = await makeRoom(t);
  const before = r.remoteTip();
  await assert.rejects(merge({ branch: "test/no-such-branch", deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")), (e) => {
    assert.match(e.message, /room: could not merge test\/no-such-branch into test\/test-deploy/);
    assert.doesNotMatch(e.message, /send it back/);
    return true;
  });
  assert.equal(r.remoteTip(), before);
});

test("a branch already in deploy is refused, so a stale sha is never handed to rollback", async (t) => {
  const r = await makeRoom(t);
  await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const tip = r.remoteTip();
  await assert.rejects(
    merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")),
    { message: `room: ${FEATURE} is already in ${DEPLOY}; nothing to merge` },
  );
  assert.equal(r.remoteTip(), tip);
});

test("a push the remote rejects: the local merge is undone and the error says so", async (t) => {
  const r = await makeRoom(t);
  const hook = join(r.origin, "hooks", "pre-receive");
  mkdirSync(join(r.origin, "hooks"), { recursive: true });
  writeFileSync(hook, "#!/bin/sh\necho refused for the test >&2\nexit 1\n");
  chmodSync(hook, 0o755);

  const before = r.remoteTip();
  await assert.rejects(
    merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")),
    /room: test\/test-deploy was not pushed .*the local change was undone/s,
  );
  assert.equal(r.remoteTip(), before);
  assert.equal(git(r.integrator, "rev-parse", DEPLOY), before, "local deploy back at the old tip");
  assert.equal(onBranch(r.integrator), "main", "the checkout is back where it started");
  assert.equal(git(r.integrator, "status", "--porcelain"), "");
});

test("rollback of a merge leaves the deploy branch with the tree it had before the merge", async (t) => {
  const r = await makeRoom(t);
  const before = r.remoteTip();
  const treeBefore = git(r.origin, "rev-parse", `${before}^{tree}`);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  assert.notEqual(git(r.origin, "rev-parse", `${sha}^{tree}`), treeBefore, "the merge did change the tree");

  const { revertSha } = await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  assert.equal(r.remoteTip(), revertSha, "the revert is pushed");
  assert.equal(git(r.origin, "rev-parse", `${revertSha}^{tree}`), treeBefore, "tree equals the tree before the merge");
  assert.equal(git(r.origin, "rev-parse", `${revertSha}^`), sha, "history is kept: the revert sits on top of the merge");
  assert.equal(git(r.origin, "rev-list", "--count", `${sha}..${revertSha}`), "1", "one new commit");
});

test("rollback refuses a local deploy branch that is AHEAD of origin: nothing reverted, nothing pushed, the stray commit left alone", async (t) => {
  const r = await makeRoom(t);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  git(r.integrator, "checkout", "-q", DEPLOY); // a person left the clone on deploy, with a commit that was never pushed
  const stray = commitFile(r.integrator, "stray.txt", "stray\n", "stray local commit");
  const before = r.remoteTip();
  assert.equal(before, sha);

  const d = deps(r.integrator, "integrator");
  await assert.rejects(rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d), {
    message: `room: local ${DEPLOY} has commits that are not on origin/${DEPLOY}; fix the clone by hand`,
  });
  assert.equal(r.remoteTip(), before, "the stray commit never reached the remote");
  assert.ok(!d.calls.some((a) => a[0] === "push" || a[0] === "revert"), "no revert, no push");
  assert.equal(git(r.integrator, "rev-parse", "HEAD"), stray, "local deploy untouched");
  assert.equal(git(r.integrator, "status", "--porcelain"), "");
});

test("rollback refuses a sha that is not a merge commit, and pushes nothing", async (t) => {
  const r = await makeRoom(t);
  const tip = r.remoteTip();
  const d = deps(r.integrator, "integrator");
  await assert.rejects(rollback({ sha: tip, deploy: DEPLOY, holder: "integrator" }, d), new RegExp(`room: ${tip} is not a merge commit`));
  assert.equal(r.remoteTip(), tip);
  assert.ok(!d.calls.some((a) => a[0] === "revert" || a[0] === "push"), "no revert, no push");
});

test("rollback refuses a sha git does not know", async (t) => {
  const r = await makeRoom(t);
  const tip = r.remoteTip();
  await assert.rejects(rollback({ sha: "0123456789abcdef0123456789abcdef01234567", deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")), /is not a commit in this repository/);
  assert.equal(r.remoteTip(), tip);
});

test("rollback refuses a merge commit that is not in the deploy branch", async (t) => {
  const r = await makeRoom(t);
  // A merge made on a side branch in the other clone, never merged to deploy.
  git(r.other, "checkout", "-q", "-b", "test/side", `origin/${DEPLOY}`);
  commitFile(r.other, "side.txt", "side\n", "side work");
  git(r.other, "checkout", "-q", "-b", "test/side-2", `origin/${DEPLOY}`);
  commitFile(r.other, "side2.txt", "side2\n", "side2 work");
  git(r.other, "merge", "--no-ff", "-q", "-m", "side merge", "test/side");
  const stray = git(r.other, "rev-parse", "HEAD");
  git(r.other, "push", "-q", "origin", "test/side-2");

  const tip = r.remoteTip();
  await assert.rejects(rollback({ sha: stray, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")), new RegExp(`room: ${stray} is not in the history of ${DEPLOY}`));
  assert.equal(r.remoteTip(), tip);
});

test("rollback that conflicts with later changes is aborted, working tree clean, nothing pushed", async (t) => {
  const r = await makeRoom(t);
  // Feature changes a.txt; merge it; then a later commit on deploy changes the same line again.
  git(r.other, "checkout", "-q", FEATURE);
  commitFile(r.other, "a.txt", "feature side\n", "feature edits a");
  git(r.other, "push", "-q", "origin", FEATURE);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  git(r.other, "fetch", "-q", "origin");
  git(r.other, "checkout", "-q", DEPLOY);
  git(r.other, "merge", "-q", "--ff-only", `origin/${DEPLOY}`);
  commitFile(r.other, "a.txt", "later edit\n", "later edits a");
  git(r.other, "push", "-q", "origin", DEPLOY);

  const tip = r.remoteTip();
  await assert.rejects(rollback({ sha, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")), new RegExp(`room: reverting ${sha} conflicts with later changes on ${DEPLOY}`));
  assert.equal(r.remoteTip(), tip, "nothing pushed");
  assert.equal(git(r.integrator, "status", "--porcelain"), "", "working tree clean");
  assert.throws(() => git(r.integrator, "rev-parse", "-q", "--verify", "REVERT_HEAD"), "no revert left in progress");
});

test("rollback refuses when the lock is held by another seat: exact message, git never touched, nothing pushed", async (t) => {
  const r = await makeRoom(t);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const tip = r.remoteTip();

  const d = deps(r.integrator, "integrator");
  await assert.rejects(rollback({ sha, deploy: DEPLOY, holder: "efficiency" }, d), { message: LOCK_HELD });
  assert.deepEqual(d.calls, []);
  assert.equal(r.remoteTip(), tip);
  assert.equal(git(r.integrator, "status", "--porcelain"), "");
});

test("rollback refuses when nobody holds the lock", async (t) => {
  const r = await makeRoom(t);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const tip = r.remoteTip();

  const d = deps(r.integrator, null);
  await assert.rejects(rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d), /room: the deploy lock is free; take it before you roll back/);
  assert.deepEqual(d.calls, []);
  assert.equal(r.remoteTip(), tip);
});

test("rollback needs a holder: without one it is refused before git is touched, even if a lock is held", async (t) => {
  const r = await makeRoom(t);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const tip = r.remoteTip();

  for (const holder of [undefined, "", null]) {
    const d = deps(r.integrator, "integrator");
    await assert.rejects(rollback({ sha, deploy: DEPLOY, holder }, d), /room: rollback needs the seat that holds the lock/);
    assert.deepEqual(d.calls, []);
  }
  assert.equal(r.remoteTip(), tip);
});

test("rollback by the seat that holds the lock goes through", async (t) => {
  const r = await makeRoom(t);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const ok = await rollback({ sha, deploy: DEPLOY, holder: "efficiency" }, deps(r.integrator, "efficiency"));
  assert.equal(r.remoteTip(), ok.revertSha);
});

test("bad options are refused before git is touched: no deploy, a branch that looks like a flag, a sha that is not hex", async (t) => {
  const r = await makeRoom(t);
  const d = deps(r.integrator, "integrator");
  await assert.rejects(merge({ branch: FEATURE, holder: "integrator" }, d), /room: no deploy branch/);
  await assert.rejects(merge({ branch: "--upload-pack=x", deploy: DEPLOY, holder: "integrator" }, d), /room: refusing branch/);
  await assert.rejects(merge({ branch: FEATURE, deploy: "-x", holder: "integrator" }, d), /room: refusing deploy/);
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY }, d), /room: merge needs the seat that holds the lock/);
  await assert.rejects(rollback({ deploy: DEPLOY, sha: "--abort", holder: "integrator" }, d), /room: refusing sha/);
  await assert.rejects(rollback({ sha: "abc1234", holder: "integrator" }, d), /room: no deploy branch/);
  assert.deepEqual(d.calls, []);
});

// ---- the checkout is put back (final review I1)

test("merge and rollback leave the checkout where it was: on its own branch, on a task branch, or on a detached commit", async (t) => {
  const r = await makeRoom(t);
  assert.equal(onBranch(r.integrator), "main");
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  assert.equal(onBranch(r.integrator), "main", "after a merge");
  assert.equal(git(r.integrator, "rev-parse", DEPLOY), sha, "the local deploy branch did move to the merge");
  assert.ok(!existsSync(join(r.integrator, "feature.txt")), "and the working tree is main's, not the deploy branch's");
  await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  assert.equal(onBranch(r.integrator), "main", "after a rollback");

  // A fast-lane branch, as the efficiency team has it checked out when it ships.
  const r2 = await makeRoom(t);
  git(r2.integrator, "checkout", "-q", "-b", "room/fast-t1-typo", `origin/${DEPLOY}`);
  const fast = git(r2.integrator, "rev-parse", "HEAD");
  const merged = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "efficiency" }, deps(r2.integrator, "efficiency"));
  assert.equal(onBranch(r2.integrator), "room/fast-t1-typo");
  assert.equal(git(r2.integrator, "rev-parse", "HEAD"), fast);
  await rollback({ sha: merged.sha, deploy: DEPLOY, holder: "efficiency" }, deps(r2.integrator, "efficiency"));
  assert.equal(onBranch(r2.integrator), "room/fast-t1-typo");

  // A detached HEAD (a session started on a commit).
  const r3 = await makeRoom(t);
  git(r3.integrator, "checkout", "-q", "--detach", "main");
  const at = git(r3.integrator, "rev-parse", "HEAD");
  await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r3.integrator, "integrator"));
  assert.equal(onBranch(r3.integrator), "(detached)");
  assert.equal(git(r3.integrator, "rev-parse", "HEAD"), at);
});

test("every refusal and failure ends on the original branch, never on the deploy branch", async (t) => {
  const r = await makeRoom(t);
  const d = () => deps(r.integrator, "integrator");

  await assert.rejects(merge({ branch: "test/no-such-branch", deploy: DEPLOY, holder: "integrator" }, d()), /could not merge/);
  assert.equal(onBranch(r.integrator), "main", "a branch that is not on the remote");

  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d());
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d()), /already in/);
  assert.equal(onBranch(r.integrator), "main", "a branch that is already in deploy");

  await assert.rejects(rollback({ sha: git(r.origin, "rev-parse", `${sha}^`), deploy: DEPLOY, holder: "integrator" }, d()), /is not a merge commit/);
  assert.equal(onBranch(r.integrator), "main", "rollback of a commit that is not a merge");
  await assert.rejects(rollback({ sha: "0123456789abcdef0123456789abcdef01234567", deploy: DEPLOY, holder: "integrator" }, d()), /is not a commit/);
  assert.equal(onBranch(r.integrator), "main", "rollback of a sha git does not know");

  // A stray commit on the local deploy branch: refused, and the session is still on main.
  git(r.integrator, "checkout", "-q", DEPLOY);
  commitFile(r.integrator, "stray.txt", "stray\n", "stray local commit");
  git(r.integrator, "checkout", "-q", "main");
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d()), /has commits that are not on origin/);
  assert.equal(onBranch(r.integrator), "main", "a local deploy branch with commits origin lacks");
  await assert.rejects(rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d()), /has commits that are not on origin/);
  assert.equal(onBranch(r.integrator), "main", "same, for a rollback");
});

test("a rollback that conflicts, and a merge that conflicts, both end on the original branch", async (t) => {
  const r = await makeRoom(t);
  git(r.other, "checkout", "-q", FEATURE);
  commitFile(r.other, "a.txt", "feature side\n", "feature edits a");
  git(r.other, "push", "-q", "origin", FEATURE);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  git(r.other, "fetch", "-q", "origin");
  git(r.other, "checkout", "-q", DEPLOY);
  git(r.other, "merge", "-q", "--ff-only", `origin/${DEPLOY}`);
  commitFile(r.other, "a.txt", "later edit\n", "later edits a");
  git(r.other, "push", "-q", "origin", DEPLOY);
  await assert.rejects(rollback({ sha, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator")), /conflicts with later changes/);
  assert.equal(onBranch(r.integrator), "main");
  assert.equal(git(r.integrator, "status", "--porcelain"), "");
});

test("if the checkout cannot be put back, the error says so plainly and still names the merge that went through", async (t) => {
  const r = await makeRoom(t);
  const real = gitIn(r.integrator);
  const stuck = {
    git: async (args) => {
      if (args[0] === "checkout" && args[1] === "main") throw new Error("pretend the working tree is locked");
      return real(args);
    },
    lockHolder: async () => "integrator",
  };
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, stuck), (e) => {
    assert.match(e.message, new RegExp(`^room: ${FEATURE} was merged into ${DEPLOY} and pushed \\(${r.remoteTip()}\\), but this checkout could not be put back on main \\(pretend the working tree is locked\\); run: git checkout main$`));
    return true;
  });
  assert.equal(r.remoteTip(), git(r.origin, "rev-parse", DEPLOY));

  // The same when the merge itself failed: both facts are in the message.
  const r2 = await makeRoom(t);
  const real2 = gitIn(r2.integrator);
  const stuck2 = { git: async (args) => (args[0] === "checkout" && args[1] === "main" ? Promise.reject(new Error("pretend the working tree is locked")) : real2(args)), lockHolder: async () => "integrator" };
  await assert.rejects(merge({ branch: "test/no-such-branch", deploy: DEPLOY, holder: "integrator" }, stuck2), (e) => {
    assert.match(e.message, /^room: could not merge test\/no-such-branch into test\/test-deploy .*; this checkout could not be put back on main \(pretend the working tree is locked\); run: git checkout main$/);
    return true;
  });
});

test("the CLI exits 1 with a room: message when the checkout cannot be put back", async (t) => {
  const r = await makeRoom(t);
  const real = gitIn(r.integrator);
  const err = [];
  const code = await run(MERGE_ARGS, {
    git: async (args) => (args[0] === "checkout" && args[1] === "main" ? Promise.reject(new Error("locked")) : real(args)),
    readConfig: async () => ({ deployBranch: DEPLOY }),
    out: () => {},
    err: (x) => err.push(x),
  });
  assert.equal(code, 1);
  assert.match(err[0], /^room: test\/feature-a was merged into test\/test-deploy and pushed .* could not be put back on main/);
});

// ---- a push that fails or times out (final review FLAG 4)

/** Deps whose `push` runs for real (or not) and then throws, as a timeout or a dropped connection would; `lsRemote` says what asking origin does. */
function flakyPush(cwd, { reallyPush, lsRemote = "real" }) {
  const real = gitIn(cwd);
  const calls = [];
  return {
    calls,
    lockHolder: async () => "integrator",
    git: async (args) => {
      calls.push(args);
      if (args[0] === "push") {
        if (reallyPush) await real(args);
        throw new Error("the push timed out");
      }
      if (args[0] === "ls-remote" && lsRemote === "down") throw new Error("could not reach origin");
      return real(args);
    },
  };
}

test("a push that errors after origin already has the merge counts as pushed: exit 0 with the sha, and nothing is undone", async (t) => {
  const r = await makeRoom(t);
  const before = r.remoteTip();
  const d = flakyPush(r.integrator, { reallyPush: true });
  const out = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d);
  assert.equal(out.sha, r.remoteTip());
  assert.notEqual(out.sha, before);
  assert.match(out.note, /the push reported an error \(the push timed out\), but test\/test-deploy on origin is at [0-9a-f]{40}, so it was pushed/);
  assert.ok(d.calls.some((a) => a[0] === "ls-remote" && a.includes(`refs/heads/${DEPLOY}`)), "it asked origin");
  assert.ok(!d.calls.some((a) => a[0] === "reset"), "the local merge was not undone");
  assert.equal(git(r.integrator, "rev-parse", DEPLOY), out.sha);
  assert.equal(onBranch(r.integrator), "main");

  // The same through the command line: the line is printed, then the note, and the exit is 0.
  const r2 = await makeRoom(t);
  const d2 = flakyPush(r2.integrator, { reallyPush: true });
  const lines = [];
  const code = await run(MERGE_ARGS, { git: d2.git, readConfig: async () => ({ deployBranch: DEPLOY }), out: (x) => lines.push(x), err: (x) => lines.push(`ERR ${x}`) });
  assert.equal(code, 0);
  assert.equal(lines[0], `merged ${FEATURE} into ${DEPLOY}: ${r2.remoteTip()}`);
  assert.match(lines[1], /so it was pushed/);
  assert.equal(lines.length, 2);
});

test("a rollback whose push errors after origin has the revert counts as pushed too", async (t) => {
  const r = await makeRoom(t);
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const d = flakyPush(r.integrator, { reallyPush: true });
  const out = await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d);
  assert.equal(out.revertSha, r.remoteTip());
  assert.match(out.note, /so it was pushed/);
});

test("a push that fails with origin still at the old tip: undone, and 'was not pushed'", async (t) => {
  const r = await makeRoom(t);
  const before = r.remoteTip();
  const d = flakyPush(r.integrator, { reallyPush: false });
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d), /room: test\/test-deploy was not pushed \(the push timed out\); the local change was undone/);
  assert.equal(r.remoteTip(), before);
  assert.equal(git(r.integrator, "rev-parse", DEPLOY), before);
  assert.equal(onBranch(r.integrator), "main");
});

test("a push that fails when origin cannot be asked either: outcome unknown, nothing undone, and it says what to check", async (t) => {
  const r = await makeRoom(t);
  const d = flakyPush(r.integrator, { reallyPush: true, lsRemote: "down" });
  await assert.rejects(merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d), (e) => {
    assert.match(e.message, /^room: could not tell whether test\/test-deploy was pushed \(the push timed out; origin could not be read to check\)/);
    assert.match(e.message, /outcome unknown/);
    assert.match(e.message, /git ls-remote origin refs\/heads\/test\/test-deploy/);
    assert.doesNotMatch(e.message, /was not pushed/);
    return true;
  });
  assert.ok(!d.calls.some((a) => a[0] === "reset"), "the local merge was left alone");
  assert.equal(git(r.integrator, "rev-parse", DEPLOY), r.remoteTip());
  assert.equal(onBranch(r.integrator), "main", "the checkout is still put back");
});

// ---- git runs without location variables (final review FLAG 5)

test("gitEnv drops the variables that say where a repository is, and keeps the rest", () => {
  const env = {
    PATH: "/bin", HOME: "/root", GIT_AUTHOR_NAME: "x", GIT_SSH_COMMAND: "ssh -i k",
    GIT_DIR: "/a", GIT_WORK_TREE: "/b", GIT_INDEX_FILE: "/c", GIT_OBJECT_DIRECTORY: "/d", GIT_ALTERNATE_OBJECT_DIRECTORIES: "/e",
    GIT_COMMON_DIR: "/f", GIT_NAMESPACE: "g", GIT_PREFIX: "h/", GIT_CEILING_DIRECTORIES: "/i", GIT_QUARANTINE_PATH: "/j",
  };
  const copy = { ...env };
  assert.deepEqual(gitEnv(env), { PATH: "/bin", HOME: "/root", GIT_AUTHOR_NAME: "x", GIT_SSH_COMMAND: "ssh -i k" });
  assert.deepEqual(env, copy, "the input is not changed");
});

test("a stray GIT_DIR, GIT_WORK_TREE or GIT_INDEX_FILE in the environment changes nothing: merge, rollback and sync-work still work in their own clone", async (t) => {
  const r = await makeRoom(t);
  const saved = {};
  const names = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];
  for (const n of names) saved[n] = process.env[n];
  process.env.GIT_DIR = join(r.base, "nowhere.git");
  process.env.GIT_WORK_TREE = join(r.base, "nowhere");
  process.env.GIT_INDEX_FILE = join(r.base, "nowhere-index");
  try {
    const live = { git: gitIn(r.integrator), lockHolder: async () => "integrator" };
    const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, live);
    assert.equal(r.remoteTip(), sha);
    await syncWork({ work: WORK, deploy: DEPLOY }, live);
    await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, live);
  } finally {
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  }
  assert.equal(onBranch(r.integrator), "main");
  assert.ok(!existsSync(join(r.base, "nowhere-index")) && !existsSync(join(r.base, "nowhere.git")), "git never used the stray locations");
});

// ---- sync-work: the work branch takes in the deploy branch (final review I3)

const SYNC = { work: WORK, deploy: DEPLOY };

test("sync-work merges the deploy branch into the work branch, pushes only the work branch, and puts the checkout back", async (t) => {
  const r = await makeRoom(t);
  const { sha: shipped } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const workBefore = r.workTip();
  assert.throws(() => git(r.integrator, "rev-parse", "--verify", "-q", `refs/heads/${WORK}`), "the clone has no local work branch yet");

  const calls = [];
  const real = gitIn(r.integrator);
  const out = await syncWork(SYNC, { git: async (args) => (calls.push(args), real(args)) }); // no lockHolder: it needs no lock

  assert.equal(out.sha, r.workTip(), "the work branch on origin is at the returned sha");
  assert.equal(r.remoteTip(), shipped, "the deploy branch is untouched");
  assert.equal(git(r.origin, "log", "-1", "--format=%s", out.sha), `merge(room): ${DEPLOY} into ${WORK}`);
  const parents = git(r.origin, "rev-list", "--parents", "-n", "1", out.sha).split(" ").slice(1);
  assert.deepEqual(parents, [workBefore, shipped], "a merge commit: the old work tip first, the deploy tip second");
  for (const f of ["feature.txt", "deploy.txt", "work.txt"]) assert.ok(git(r.origin, "show", `${out.sha}:${f}`), f);
  assert.deepEqual(calls.filter((a) => a[0] === "push"), [["push", "origin", WORK]], "one push, of the work branch, with no force");
  assert.ok(!calls.flat().some((x) => /^(-f|--force.*|\+.*)$/.test(x)), "never forced");
  assert.equal(onBranch(r.integrator), "main");
  assert.equal(git(r.integrator, "status", "--porcelain"), "");
});

test("sync-work with nothing to merge is a plain 'already up to date': no commit, no push", async (t) => {
  const r = await makeRoom(t);
  await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const first = await syncWork(SYNC, { git: gitIn(r.integrator) });
  const calls = [];
  const real = gitIn(r.integrator);
  const second = await syncWork(SYNC, { git: async (args) => (calls.push(args), real(args)) });
  assert.equal(second.upToDate, true);
  assert.equal(second.sha, first.sha);
  assert.equal(r.workTip(), first.sha, "nothing new on origin");
  assert.ok(!calls.some((a) => a[0] === "push"), "no push");
  assert.equal(onBranch(r.integrator), "main");
});

test("sync-work fast-forwards a local work branch that is behind origin, then merges on top of the newer tip", async (t) => {
  const r = await makeRoom(t);
  git(r.integrator, "checkout", "-q", "-b", WORK, `origin/${WORK}`);
  git(r.integrator, "checkout", "-q", "main");
  git(r.other, "checkout", "-q", "-B", WORK, `origin/${WORK}`);
  const moved = commitFile(r.other, "later-work.txt", "later\n", "someone else's work");
  git(r.other, "push", "-q", "origin", WORK);
  await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));

  const out = await syncWork(SYNC, { git: gitIn(r.integrator) });
  assert.equal(git(r.origin, "rev-list", "--parents", "-n", "1", out.sha).split(" ")[1], moved);
  assert.equal(git(r.origin, "show", `${out.sha}:later-work.txt`), "later");
  assert.equal(git(r.origin, "show", `${out.sha}:feature.txt`), "feature");
  assert.equal(onBranch(r.integrator), "main");
});

test("sync-work with a conflict aborts the merge, pushes nothing, and says to tell the chief of staff", async (t) => {
  const r = await makeRoom(t);
  git(r.other, "checkout", "-q", DEPLOY);
  commitFile(r.other, "a.txt", "deploy side\n", "deploy edits a");
  git(r.other, "push", "-q", "origin", DEPLOY);
  git(r.other, "checkout", "-q", "-B", WORK, `origin/${WORK}`);
  commitFile(r.other, "a.txt", "work side\n", "work edits a");
  git(r.other, "push", "-q", "origin", WORK);

  const before = r.workTip();
  const deployTip = r.remoteTip();
  const calls = [];
  const real = gitIn(r.integrator);
  await assert.rejects(syncWork(SYNC, { git: async (args) => (calls.push(args), real(args)) }), {
    message: `room: ${DEPLOY} does not merge cleanly into ${WORK}; nothing was pushed. Tell the chief of staff: someone must merge them by hand`,
  });
  assert.equal(r.workTip(), before, "nothing pushed");
  assert.equal(r.remoteTip(), deployTip);
  assert.ok(!calls.some((a) => a[0] === "push"));
  assert.equal(git(r.integrator, "status", "--porcelain"), "", "working tree clean");
  assert.throws(() => git(r.integrator, "rev-parse", "-q", "--verify", "MERGE_HEAD"), "no merge left in progress");
  assert.equal(onBranch(r.integrator), "main");
});

test("sync-work whose push the remote refuses: the local merge is undone and nothing changed on origin", async (t) => {
  const r = await makeRoom(t);
  await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const hook = join(r.origin, "hooks", "pre-receive");
  mkdirSync(join(r.origin, "hooks"), { recursive: true });
  writeFileSync(hook, "#!/bin/sh\necho refused for the test >&2\nexit 1\n");
  chmodSync(hook, 0o755);
  const before = r.workTip();
  await assert.rejects(syncWork(SYNC, { git: gitIn(r.integrator) }), /room: test\/test-work was not pushed .*the local change was undone/s);
  assert.equal(r.workTip(), before);
  assert.equal(git(r.integrator, "rev-parse", WORK), before, "the local work branch is back at the old tip");
  assert.equal(onBranch(r.integrator), "main");
});

test("sync-work refuses when the deploy and work branches are the same, before git is touched", async (t) => {
  const r = await makeRoom(t);
  const calls = [];
  const real = gitIn(r.integrator);
  await assert.rejects(syncWork({ work: DEPLOY, deploy: DEPLOY }, { git: async (a) => (calls.push(a), real(a)) }), {
    message: `room: the deploy branch and the work branch are the same (${DEPLOY}); there is nothing to sync`,
  });
  assert.deepEqual(calls, []);
});

test("sync-work refuses a local work branch that has commits origin lacks, and leaves them alone", async (t) => {
  const r = await makeRoom(t);
  git(r.integrator, "checkout", "-q", "-b", WORK, `origin/${WORK}`);
  const stray = commitFile(r.integrator, "stray.txt", "stray\n", "unpushed log");
  git(r.integrator, "checkout", "-q", "main");
  const before = r.workTip();
  const calls = [];
  const real = gitIn(r.integrator);
  await assert.rejects(syncWork(SYNC, { git: async (a) => (calls.push(a), real(a)) }), {
    message: `room: local ${WORK} has commits that are not on origin/${WORK}; fix the clone by hand`,
  });
  assert.equal(r.workTip(), before);
  assert.ok(!calls.some((a) => a[0] === "push" || a[0] === "merge" && a.includes("--no-ff")));
  assert.equal(git(r.integrator, "rev-parse", WORK), stray);
  assert.equal(onBranch(r.integrator), "main");
});

test("sync-work refuses bad names before git is touched", async (t) => {
  const r = await makeRoom(t);
  const calls = [];
  const d = { git: async (a) => (calls.push(a), "") };
  await assert.rejects(syncWork({ deploy: DEPLOY }, d), /room: no work branch/);
  await assert.rejects(syncWork({ work: WORK }, d), /room: no deploy branch/);
  await assert.rejects(syncWork({ work: "--upload-pack=x", deploy: DEPLOY }, d), /room: refusing work/);
  await assert.rejects(syncWork({ work: WORK, deploy: "-x" }, d), /room: refusing deploy/);
  assert.deepEqual(calls, []);
  void r;
});

// ---- the command line -------------------------------------------------------------------------------------------------

/** run() with fake output and a fake git; `over` swaps any dep. */
async function cli(argv, over = {}) {
  const out = [];
  const err = [];
  const calls = [];
  const code = await run(argv, {
    git: async (args) => (calls.push(args), over.gitOut?.(args) ?? ""),
    readConfig: async () => ("config" in over ? over.config : { deployBranch: "test/from-config" }),
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    ...(over.deps ?? {}),
  });
  return { code, out, err, calls };
}

const MERGE_ARGS = ["merge", "--branch", FEATURE, "--holder", "integrator", "--lock-holder", "integrator"];

test("cli: no deploy flag and no deployBranch in the config: exit 2 with the pass-it-or-set-it message, git untouched", async () => {
  for (const config of [null, {}, { deployBranch: "" }, { deployBranch: 5 }]) {
    const r = await cli(MERGE_ARGS, { config });
    assert.equal(r.code, 2, JSON.stringify(config));
    assert.deepEqual(r.err, ["room: no deploy branch; pass --deploy or set deployBranch in room.config.json"]);
    assert.deepEqual(r.calls, []);
  }
});

test("cli: --holder and --lock-holder are required for merge and for rollback; missing, empty or flag-like values, unknown flags and subcommands print usage, exit 2", async () => {
  const bad = [
    [],
    ["ship"],
    ["merge", "--branch", FEATURE, "--holder", "integrator"],
    ["merge", "--branch", FEATURE, "--holder", "integrator", "--lock-holder"],
    ["merge", "--branch", FEATURE, "--holder", "integrator", "--lock-holder", "--deploy"],
    ["merge", "--holder", "integrator", "--lock-holder", "integrator"],
    ["merge", "--branch", FEATURE, "--lock-holder", "integrator"],
    [...MERGE_ARGS, "--force"],
    [...MERGE_ARGS, "extra"],
    ["rollback"],
    ["rollback", "--sha", "abc1234"],
    ["rollback", "--sha", "abc1234", "--holder", "integrator"],
    ["rollback", "--sha", "abc1234", "--lock-holder", "integrator"],
    ["rollback", "--holder", "integrator", "--lock-holder", "integrator"],
    ["rollback", "--sha", "abc1234", "--holder", "integrator", "--lock-holder"],
    ["rollback", "--sha", "abc1234", "--holder", "integrator", "--lock-holder", "integrator", "--branch", FEATURE],
    ["sync-work", "--work"],
    ["sync-work", "extra"],
    ["sync-work", "--work", "-x"],
    ["sync-work", "--holder", "integrator"],
    ["sync-work", "--work", "a", "--work", "b"],
  ];
  for (const argv of bad) {
    const r = await cli(argv);
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.equal(r.err.length, 1, JSON.stringify(argv));
    assert.match(r.err[0], /^usage: ship merge --branch <branch> --holder <seat> --lock-holder <seat> \[--base <sha>\] \[--deploy <branch>\]/, JSON.stringify(argv));
    assert.match(r.err[0], /\nusage: ship rollback --sha <sha> --holder <seat> --lock-holder <seat> \[--deploy <branch>\]/, JSON.stringify(argv));
    assert.match(r.err[0], /\nusage: ship sync-work \[--work <branch>\] \[--deploy <branch>\]/, JSON.stringify(argv));
    assert.deepEqual(r.calls, [], JSON.stringify(argv));
  }
});

test("cli: --lock-holder naming a different seat is the lock refusal: exit 1, message on stderr, git untouched", async () => {
  const r = await cli(["merge", "--branch", FEATURE, "--holder", "efficiency", "--lock-holder", "integrator"]);
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, [LOCK_HELD]);
  assert.deepEqual(r.calls, []);
});

test("cli: rollback with a --lock-holder naming a different seat is the lock refusal: exit 1, message on stderr, git untouched", async () => {
  const r = await cli(["rollback", "--sha", "abc1234", "--holder", "efficiency", "--lock-holder", "integrator"]);
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, [LOCK_HELD]);
  assert.deepEqual(r.calls, []);
});

test("cli: --deploy wins over the config; the config is not read when --deploy is given", async () => {
  let read = false;
  let heads = 0; // HEAD reads before and after the merge must differ, or merge reports "already in deploy"
  const r = await cli([...MERGE_ARGS, "--deploy", "test/given"], {
    deps: { readConfig: async () => ((read = true), { deployBranch: "test/from-config" }) },
    gitOut: (a) => (a[0] === "symbolic-ref" ? "main\n" : a[0] === "rev-parse" ? `${++heads === 1 ? "aaaaaaa" : "bbbbbbb"}\n` : a[0] === "rev-list" ? "0\n" : ""), // rev-list --count: nothing ahead of origin
  });
  assert.equal(r.code, 0);
  assert.deepEqual(r.err, []);
  assert.deepEqual(r.out, [`merged ${FEATURE} into test/given: bbbbbbb`]);
  assert.equal(read, false);
  assert.deepEqual(r.calls.find((a) => a[0] === "checkout"), ["checkout", "test/given", "--"]);
  assert.deepEqual(r.calls.find((a) => a[0] === "push"), ["push", "origin", "test/given"]);
  assert.deepEqual(r.calls.filter((a) => a[0] === "checkout").at(-1), ["checkout", "main", "--"], "and the checkout goes back to where it was");
});

test("cli: a broken config file is reported, not guessed around (exit 1); a missing one is just 'no deploy branch'", async () => {
  const r = await cli(MERGE_ARGS, { deps: { readConfig: async () => { throw new Error("Unexpected token } in JSON"); } } });
  assert.equal(r.code, 1);
  assert.match(r.err[0], /^room: room\.config\.json could not be read \(Unexpected token \} in JSON\)/);
});

test("cli: end to end against a real clone, merge then rollback, prints the shas and exits 0", async (t) => {
  const r = await makeRoom(t);
  const treeBefore = git(r.origin, "rev-parse", `${r.remoteTip()}^{tree}`);
  const deps = (over) => ({ git: gitIn(r.integrator), readConfig: async () => ({ deployBranch: DEPLOY }), ...over });

  const out = [];
  const err = [];
  const io = { out: (x) => out.push(x), err: (x) => err.push(x) };
  assert.equal(await run(MERGE_ARGS, deps(io)), 0);
  assert.deepEqual(err, []);
  const sha = r.remoteTip();
  assert.equal(out[0], `merged ${FEATURE} into ${DEPLOY}: ${sha}`);
  assert.equal(out.length, 1);

  out.length = 0;
  assert.equal(await run(["rollback", "--sha", sha, "--holder", "integrator", "--lock-holder", "integrator"], deps(io)), 0);
  assert.deepEqual(err, []);
  assert.deepEqual(out, [`reverted ${sha} on ${DEPLOY}: ${r.remoteTip()}`]);
  assert.equal(git(r.origin, "rev-parse", `${r.remoteTip()}^{tree}`), treeBefore);
});

test("cli: sync-work takes the work and deploy branches from the config, needs no lock flags, and prints the merge", async (t) => {
  const r = await makeRoom(t);
  await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, deps(r.integrator, "integrator"));
  const out = [];
  const err = [];
  const io = { git: gitIn(r.integrator), readConfig: async () => ({ deployBranch: DEPLOY, workBranch: WORK }), out: (x) => out.push(x), err: (x) => err.push(x) };
  assert.equal(await run(["sync-work"], io), 0);
  assert.deepEqual(err, []);
  assert.deepEqual(out, [`synced ${DEPLOY} into ${WORK}: ${r.workTip()}`]);

  out.length = 0;
  assert.equal(await run(["sync-work"], io), 0, "again: nothing to merge is not an error");
  assert.deepEqual(out, [`${WORK} already has everything in ${DEPLOY}; nothing to sync`]);
  assert.deepEqual(err, []);
  assert.equal(onBranch(r.integrator), "main");
});

test("cli: sync-work --work and --deploy win over the config (which is still read, to guard the live branch)", async () => {
  let read = false;
  const r = await cli(["sync-work", "--work", "test/w", "--deploy", "test/d"], {
    deps: { readConfig: async () => ((read = true), { deployBranch: "x", workBranch: "y" }) },
    gitOut: (a) => (a[0] === "symbolic-ref" ? "main\n" : a[0] === "rev-parse" ? "aaaaaaa\n" : a[0] === "rev-list" ? "0\n" : ""),
  });
  assert.equal(r.code, 0, r.err.join("\n"));
  assert.equal(read, true, "sync-work always reads the config, to refuse a --work that is the live deploy branch");
  assert.deepEqual(r.calls.find((a) => a[0] === "merge" && a.includes("--no-ff")), ["merge", "--no-ff", "origin/test/d", "-m", "merge(room): test/d into test/w"]);
  assert.deepEqual(r.calls.filter((a) => a[0] === "checkout").map((a) => a[1]), ["test/w", "main"]);
});

test("cli: sync-work with no work branch (or no deploy branch) anywhere is exit 2 with the pass-it-or-set-it message", async () => {
  const noWork = await cli(["sync-work"], { config: { deployBranch: "test/d" } });
  assert.equal(noWork.code, 2);
  assert.deepEqual(noWork.err, ["room: no work branch; pass --work or set workBranch in room.config.json"]);
  const noDeploy = await cli(["sync-work"], { config: { workBranch: "test/w" } });
  assert.equal(noDeploy.code, 2);
  assert.deepEqual(noDeploy.err, ["room: no deploy branch; pass --deploy or set deployBranch in room.config.json"]);
  assert.deepEqual([...noWork.calls, ...noDeploy.calls], []);
});

test("cli: sync-work refuses when the work and deploy branches are the same (a dry run): exit 1, git untouched", async () => {
  const r = await cli(["sync-work"], { config: { deployBranch: "test/same", workBranch: "test/same" } });
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, ["room: the deploy branch and the work branch are the same (test/same); there is nothing to sync"]);
  assert.deepEqual(r.calls, []);
});

test("cli: a conflict in sync-work is exit 1 with the tell-the-chief-of-staff message", async (t) => {
  const r = await makeRoom(t);
  git(r.other, "checkout", "-q", DEPLOY);
  commitFile(r.other, "a.txt", "deploy side\n", "deploy edits a");
  git(r.other, "push", "-q", "origin", DEPLOY);
  git(r.other, "checkout", "-q", "-B", WORK, `origin/${WORK}`);
  commitFile(r.other, "a.txt", "work side\n", "work edits a");
  git(r.other, "push", "-q", "origin", WORK);
  const err = [];
  const code = await run(["sync-work"], { git: gitIn(r.integrator), readConfig: async () => ({ deployBranch: DEPLOY, workBranch: WORK }), out: () => {}, err: (x) => err.push(x) });
  assert.equal(code, 1);
  assert.match(err[0], /^room: test\/test-deploy does not merge cleanly into test\/test-work; nothing was pushed\. Tell the chief of staff/);
});

test("cli: a failure in the library comes out as its message on stderr, exit 1", async (t) => {
  const r = await makeRoom(t);
  const err = [];
  const code = await run(["merge", "--branch", "test/no-such-branch", "--holder", "integrator", "--lock-holder", "integrator"], {
    git: gitIn(r.integrator),
    readConfig: async () => ({ deployBranch: DEPLOY }),
    out: () => {},
    err: (x) => err.push(x),
  });
  assert.equal(code, 1);
  assert.match(err[0], /^room: could not merge test\/no-such-branch into test\/test-deploy/);
});

test("the script itself: no arguments prints usage on stderr and exits 2", () => {
  const r = spawnSync(process.execPath, [SHIP], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^usage: ship merge /);
  assert.equal(r.stdout, "");
});

test("cli: sync-work refuses a --work that is the config's deploy branch, before any git call (final re-review minor 1)", async () => {
  const err = [];
  const calls = [];
  const code = await run(["sync-work", "--work", "test/live", "--deploy", "test/other"], {
    git: async (args) => (calls.push(args), ""),
    readConfig: async () => ({ deployBranch: "test/live", workBranch: "test/work" }),
    out: () => {},
    err: (x) => err.push(x),
  });
  assert.equal(code, 2);
  assert.deepEqual(err, ["room: sync-work never pushes the deploy branch (test/live); the work branch must be a different branch"]);
  assert.equal(calls.length, 0);
});

// ---- the pre-push guard (t9)

const GUARD = fileURLToPath(new URL("./hooks/pre-push", import.meta.url));

/** The guard installed in `cwd`'s clone, as the room's installers do. */
function installGuard(cwd) {
  const dir = join(cwd, ".git", "hooks");
  mkdirSync(dir, { recursive: true });
  copyFileSync(GUARD, join(dir, "pre-push"));
  chmodSync(join(dir, "pre-push"), 0o755);
}

/** The room's room.config.json for the guard: it reads the deploy branch from the clone's top level. */
const writeConfig = (cwd) => writeFileSync(join(cwd, "room.config.json"), JSON.stringify({ deployBranch: DEPLOY }));

/** Deps whose git records every call with its options and runs the real gitIn, options passed on. */
function recordingDeps(cwd, lock) {
  const calls = [];
  const real = gitIn(cwd);
  return { calls, git: async (args, options) => (calls.push({ args, env: options?.env }), real(args, options)), lockHolder: async () => lock };
}

test("gitIn: extra variables reach that one call only, after the fixed ones", async (t) => {
  const r = await makeRoom(t);
  const g = gitIn(r.integrator);
  git(r.integrator, "config", "alias.showvar", '!echo "$ROOM_DEPLOY_PUSH|$GIT_TERMINAL_PROMPT"');
  assert.equal((await g(["showvar"], { env: { ROOM_DEPLOY_PUSH: "integrator" } })).trim(), "integrator|0");
  assert.equal((await g(["showvar"])).trim(), "|0", "the next call does not see it");
  assert.equal((await g(["showvar"], { env: { GIT_TERMINAL_PROMPT: "1" } })).trim(), "|1", "the extra variables win over the fixed ones");
});

test("merge and rollback give ROOM_DEPLOY_PUSH to the deploy push and to no other git call", async (t) => {
  const r = await makeRoom(t);
  const d = recordingDeps(r.integrator, "integrator");
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d);
  await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d);
  const pushes = d.calls.filter((c) => c.args[0] === "push");
  assert.equal(pushes.length, 2);
  for (const c of pushes) {
    assert.deepEqual(c.args, ["push", "origin", DEPLOY]);
    assert.deepEqual(c.env, { ROOM_DEPLOY_PUSH: "integrator" });
  }
  assert.deepEqual(d.calls.filter((c) => c.env !== undefined), pushes, "only the two deploy pushes carried a variable");
});

test("sync-work pushes the work branch with no deploy variable", async (t) => {
  const r = await makeRoom(t);
  const d = recordingDeps(r.integrator, null);
  await syncWork({ work: WORK, deploy: DEPLOY }, d);
  const pushes = d.calls.filter((c) => c.args[0] === "push");
  assert.deepEqual(pushes.map((c) => c.args), [["push", "origin", WORK]]);
  assert.equal(pushes[0].env, undefined);
});

test("end to end with the real git runner and the guard installed: the lock holder's merge and rollback push; a plain push to the deploy branch is refused", async (t) => {
  const r = await makeRoom(t);
  installGuard(r.integrator);
  writeConfig(r.integrator);
  const before = r.remoteTip();

  // A seat that tries to push the deploy branch by hand, with no lock and no ship command, is stopped by the guard.
  git(r.integrator, "checkout", "-q", "-B", DEPLOY, `origin/${DEPLOY}`);
  commitFile(r.integrator, "mistake.txt", "oops\n", "unverified work");
  assert.throws(() => git(r.integrator, "push", "origin", DEPLOY), /pushes to test\/test-deploy go through 'node scripts\/room\/ship\.mjs merge'/);
  assert.equal(r.remoteTip(), before, "the deploy branch on origin did not move");
  git(r.integrator, "reset", "-q", "--hard", `origin/${DEPLOY}`);

  // The integrator, holding the lock, goes through ship.mjs and the same push passes.
  const d = deps(r.integrator, "integrator");
  const real = gitIn(r.integrator);
  d.git = real; // the real runner itself, not a double: a double alone would pass while the real push carried nothing
  const { sha } = await merge({ branch: FEATURE, deploy: DEPLOY, holder: "integrator" }, d);
  assert.equal(r.remoteTip(), sha);
  const { revertSha } = await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d);
  assert.equal(r.remoteTip(), revertSha);

  // sync-work (the work branch) is not the deploy branch and needs nothing.
  const synced = await syncWork({ work: WORK, deploy: DEPLOY }, d);
  assert.equal(git(r.origin, "rev-parse", WORK), synced.sha);
});

// ---- t14: classify, batch, replay, merge --base, ships once, batch-clean ----
import { batch, batchClean, classify, classifyFiles } from "./ship.mjs";

/** Branches off the deploy branch, each adding one file at `path`. Pushed to origin. */
function addBranch(r, name, path, text = "x\n") {
  git(r.seed, "checkout", "-q", "-B", name, `origin/${DEPLOY}`);
  mkdirSync(join(r.seed, path, ".."), { recursive: true });
  commitFile(r.seed, path, text, `work ${name}`);
  git(r.seed, "push", "-q", "origin", name);
}

/** deps for batch: real git in the integrator clone, worktrees under the room's temp base. */
function batchDeps(r) {
  const d = deps(r.integrator, "integrator");
  return { ...d, gitAt: (dir) => gitIn(dir), tmpdir: r.base };
}

test("classify: room-only, alone and deploy by the files a branch changes", () => {
  assert.equal(classifyFiles(["scripts/room/ship.mjs", "docs/a.md", "CLAUDE.md"]), "room-only");
  assert.equal(classifyFiles(["scripts/live/x.mjs"]), "deploy", "scripts/live is never room-only");
  assert.equal(classifyFiles(["apps/web/a.ts"]), "deploy");
  assert.equal(classifyFiles(["docs/a.md", "apps/web/a.ts"]), "deploy");
  assert.equal(classifyFiles([".github/workflows/x.yml", "apps/web/a.ts"]), "alone");
  assert.equal(classifyFiles([".github/workflows/deploy.yml"]), "alone");
  assert.equal(classifyFiles(["scripts/deploy/x.sh"]), "alone");
});

test("classify reads the branch's files against origin/<deploy>", async (t) => {
  const r = await makeRoom(t);
  addBranch(r, "room/t1-a", "apps/web/a.ts");
  addBranch(r, "room/t2-b", "docs/n.md");
  assert.equal(await classify({ branch: "room/t1-a", deploy: DEPLOY }, deps(r.integrator, null)), "deploy");
  assert.equal(await classify({ branch: "room/t2-b", deploy: DEPLOY }, deps(r.integrator, null)), "room-only");
});

test("batch merges queued branches in a worktree, base printed, nothing pushed, no deploy variable", async (t) => {
  const r = await makeRoom(t);
  addBranch(r, "room/t1-a", "apps/web/a.ts");
  addBranch(r, "room/t2-b", "apps/web/b.ts");
  const d = batchDeps(r);
  const before = r.remoteTip();
  const res = await batch({ branches: ["room/t1-a", "room/t2-b"], deploy: DEPLOY }, d);
  assert.equal(res.batch, true);
  assert.equal(res.base, before);
  assert.deepEqual(res.results.map((x) => x.in), [true, true]);
  assert.equal(git(res.dir, "log", "-1", "--format=%s", "HEAD^"), "merge(room): room/t1-a");
  assert.ok(existsSync(join(res.dir, "apps/web/b.ts")));
  assert.equal(r.remoteTip(), before, "deploy branch untouched");
  assert.ok(!d.calls.some((a) => a[0] === "push"), "batch never pushes");
  await batchClean({ batch: res.name }, d);
  assert.ok(!existsSync(res.dir), "worktree removed");
  assert.equal(git(r.integrator, "branch", "--list", res.name), "", "local branch removed");
});

test("batch leaves out a conflicting branch, refuses alone / room-only / over four, and fewer than two is no batch", async (t) => {
  const r = await makeRoom(t);
  addBranch(r, "room/t1-a", "apps/web/same.ts", "a\n");
  addBranch(r, "room/t2-b", "apps/web/same.ts", "b\n");
  addBranch(r, "room/t3-c", "apps/web/c.ts");
  addBranch(r, "room/t4-m", ".github/workflows/x.yml");
  addBranch(r, "room/t5-d", "docs/n.md");
  const d = batchDeps(r);
  const res = await batch({ branches: ["room/t1-a", "room/t2-b", "room/t3-c"], deploy: DEPLOY }, d);
  assert.deepEqual(res.results.map((x) => x.in), [true, false, true]);
  assert.match(res.results[1].reason, /conflicts/);
  assert.equal(git(res.dir, "status", "--porcelain"), "");
  await batchClean({ batch: res.name }, d);
  await assert.rejects(batch({ branches: ["room/t3-c", "room/t4-m"], deploy: DEPLOY }, d), /room\/t4-m is alone/);
  await assert.rejects(batch({ branches: ["room/t3-c", "room/t5-d"], deploy: DEPLOY }, d), /room\/t5-d is room-only/);
  await assert.rejects(batch({ branches: ["a", "b", "c", "d", "e"], deploy: DEPLOY }, d), /at most 4/);
  const one = await batch({ branches: ["room/t1-a", "room/t2-b"], deploy: DEPLOY }, d);
  assert.equal(one.batch, false, "second conflicts: only one left");
  assert.equal(git(r.integrator, "branch", "--list", "room/batch-*"), "", "no batch branch left behind");
});

test("merge --base refuses when origin moved; ships once; rollback then replay brings back the whole change", async (t) => {
  const r = await makeRoom(t);
  addBranch(r, "room/t1-a", "apps/web/a.ts");
  addBranch(r, "room/t2-b", "apps/web/b.ts");
  const d = batchDeps(r);
  const b1 = await batch({ branches: ["room/t1-a", "room/t2-b"], deploy: DEPLOY }, d);
  git(b1.dir, "push", "-q", "-u", "origin", b1.name);
  // someone ships meanwhile
  git(r.other, "checkout", "-q", DEPLOY);
  commitFile(r.other, "later.txt", "l\n", "later");
  git(r.other, "push", "-q", "origin", DEPLOY);
  await assert.rejects(merge({ branch: b1.name, deploy: DEPLOY, holder: "integrator", base: b1.base }, d), /no longer at/);
  await batchClean({ batch: b1.name }, d);

  const b2 = await batch({ branches: ["room/t1-a", "room/t2-b"], deploy: DEPLOY }, d);
  git(b2.dir, "push", "-q", "-u", "origin", b2.name);
  const { sha } = await merge({ branch: b2.name, deploy: DEPLOY, holder: "integrator", base: b2.base }, d);
  const pre = b2.base;
  await rollback({ sha, deploy: DEPLOY, holder: "integrator" }, d);
  await batchClean({ batch: b2.name }, d);
  assert.throws(() => git(r.origin, "show", `${DEPLOY}:apps/web/a.ts`), "reverted");

  await assert.rejects(batch({ branches: ["room/t1-a", "room/t2-b"], deploy: DEPLOY }, d), /shipped before/);
  git(r.seed, "checkout", "-q", "room/t1-a");
  commitFile(r.seed, "fix.txt", "fix\n", "fix");
  git(r.seed, "push", "-q", "origin", "room/t1-a");
  await assert.rejects(merge({ branch: "room/t1-a", deploy: DEPLOY, holder: "integrator" }, d), /shipped before.*--replay room\/t1-a --as room\/t1-a-r2/);

  const rp = await batch({ replay: "room/t1-a", as: "room/t1-a-r2", deploy: DEPLOY }, d);
  assert.equal(rp.name, "room/t1-a-r2");
  assert.match(git(rp.dir, "log", "-1", "--format=%s"), /^reship\(room\): room\/t1-a \(from [0-9a-f]{40}\)$/);
  assert.ok(existsSync(join(rp.dir, "apps/web/a.ts")), "original change back");
  assert.ok(!existsSync(join(rp.dir, "apps/web/b.ts")), "only that branch's change");
  assert.equal(pre === git(r.origin, "rev-parse", DEPLOY), false);
  await batchClean({ batch: rp.name }, d);
});

test("batch-clean never touches origin and refuses a non-room branch", async (t) => {
  const r = await makeRoom(t);
  await assert.rejects(batchClean({ batch: DEPLOY }, deps(r.integrator, null)), /only removes a room\/ branch/);
});

test("cli: batch needs exactly one of --branches / --replay; --as only with --replay", async () => {
  for (const argv of [["batch"], ["batch", "--branches", "a,b", "--replay", "c"], ["batch", "--branches", "a,b", "--as", "x"], ["batch-clean"]]) {
    const err = [];
    const code = await run(argv, { git: async () => "", readConfig: async () => ({ deployBranch: DEPLOY }), out: () => {}, err: (x) => err.push(x) });
    assert.equal(code, 2, JSON.stringify(argv));
  }
});

test("a shallow clone is deepened before the ships-once check, so an old ship out of sight is still refused", async (t) => {
  const r = await makeRoom(t);
  addBranch(r, "room/t1-a", "apps/web/a.ts");
  const d0 = batchDeps(r);
  await merge({ branch: "room/t1-a", deploy: DEPLOY, holder: "integrator" }, d0);
  git(r.integrator, "checkout", "-q", "main");
  for (let i = 0; i < 3; i++) {
    git(r.other, "checkout", "-q", DEPLOY);
    git(r.other, "pull", "-q", "--ff-only");
    commitFile(r.other, `n${i}.txt`, "n\n", `n${i}`);
    git(r.other, "push", "-q", "origin", DEPLOY);
  }
  const shallow = join(r.base, "shallow");
  git(r.base, "clone", "-q", "--depth", "1", "--branch", DEPLOY, `file://${r.origin}`, shallow);
  git(shallow, "config", "user.name", "s");
  git(shallow, "config", "user.email", "s@example.test");
  assert.equal(git(shallow, "rev-parse", "--is-shallow-repository"), "true");
  git(shallow, "fetch", "-q", "--depth", "1", "origin", "room/t1-a");
  git(shallow, "branch", "-f", "main", `origin/${DEPLOY}`);
  git(shallow, "checkout", "-q", "main");
  await assert.rejects(merge({ branch: "room/t1-a", deploy: DEPLOY, holder: "integrator" }, deps(shallow, "integrator")), /shipped before|already in/);
  assert.equal(git(shallow, "rev-parse", "--is-shallow-repository"), "false");
});
