#!/usr/bin/env node
// Agent room: merge a team's branch into the deploy branch, roll a merge back, or bring the work branch level with the deploy branch
// (plan Task 13; final review I1, I3). Only the integrator and the efficiency team use it. `merge` and `rollback` need the board's deploy
// lock: the procedure for taking it is in .room/rules.md, "The deploy lock". `sync-work` pushes only the work branch and needs no lock.
//
//   node scripts/room/ship.mjs merge --branch <branch> --holder <seat> --lock-holder <seat> [--deploy <branch>]
//   node scripts/room/ship.mjs rollback --sha <sha> --holder <seat> --lock-holder <seat> [--deploy <branch>]
//   node scripts/room/ship.mjs sync-work [--work <branch>] [--deploy <branch>]
//   node scripts/room/ship.mjs classify --branch <branch> [--deploy <branch>]
//   node scripts/room/ship.mjs batch (--branches <a>,<b>[,...] | --replay <branch> [--as <name>]) [--deploy <branch>]
//   node scripts/room/ship.mjs batch-clean --batch <branch>
//
// batch: two to four queued branches are merged on a new local branch in a separate worktree (system temp folder), from origin/<deploy>.
// It never pushes the deploy branch and never sets ROOM_DEPLOY_PUSH; the integrator checks the worktree, then ships the pushed batch branch with
// `merge --base <the base sha batch printed>` (refused if origin/<deploy> moved). `--replay` re-applies the one change a rolled-back branch made
// (its `merge(room): <branch>` commit in the deploy history) as a fresh `reship(room):` commit. `merge` and `batch --branches` refuse a branch
// whose `merge(room): <branch>` is already in the deploy history, so a rolled-back branch cannot come back without its original change.
//
// READ THE LOCK FIRST. This script cannot read the board (agents do that with `room board get`). So: read the document
// locks/deploy, take the lock if it is free (the procedure is in .room/rules.md, "The deploy lock"), then pass your own seat as
// --holder and the holder you just read from locks/deploy as --lock-holder. `merge` and `rollback` both refuse unless the two match: both
// push to the deploy branch, and only the lock holder pushes there. The check is only as honest as the value passed in; it stops
// a seat pushing while another one holds the lock, it does not read the board for you. The library calls `merge({ branch, deploy, holder })`
// and `rollback({ sha, deploy, holder })` take the same `holder` and call `deps.lockHolder()` to compare.
//
// The deploy branch is --deploy, else `deployBranch` in room.config.json at the repo root; the work branch is --work, else `workBranch`.
// Nothing is hard-coded.
//
// Where the session was is put back. All three commands record the branch this checkout is on (or the commit, if it is detached) before they
// start, and check it out again when they finish, whether they succeeded, refused, hit a conflict or failed to push. A session therefore never
// ends up sitting on the deploy branch. If putting it back fails, the error says so, and (after a merge that went through) names the merge.
//
// merge: fetch, check out the deploy branch and fast-forward it to origin/<deploy> (so it never merges onto a stale local copy; a local
// deploy branch that has diverged from, or has commits ahead of, origin is refused so stray commits are never pushed), then
// `git merge --no-ff origin/<branch> -m "merge(room): <branch>"`, then `git push origin <deploy>` (never forced). It prints the merge
// commit's sha: keep it, `rollback` takes it. If the branch does not merge cleanly the merge is aborted, nothing is pushed, and the
// error says to send it back to its team. If the push is refused the local merge is undone, so a retry starts clean. A branch that is
// already in the deploy branch is refused (there is no new merge commit to name).
// When a push fails or times out, origin is asked (`git ls-remote origin refs/heads/<branch>`) before anything is said: if it already has
// the new commit, the push worked after all (exit 0, with a line saying so); if it has not, the local change is undone; if origin cannot be
// read, nothing is undone and the error says the outcome is unknown and what to check.
// rollback: the same sync (so the same refusal of a local deploy branch with stray commits), then `git revert -m 1 <sha> --no-edit`, then push. The sha must be a merge commit in the deploy branch's
// history. A revert that conflicts with later changes is aborted and nothing is pushed; do that one by hand.
// sync-work: the deploy branch only reaches the work branch if someone merges it there, so after a deploy has passed the integrator (or the
// efficiency team) runs this. Fetch, check out the work branch and fast-forward it to origin/<work> (a local work branch with commits
// origin lacks is refused), `git merge --no-ff origin/<deploy> -m "merge(room): <deploy> into <work>"`, push the work branch (never
// forced; a refused push is undone). A conflict is aborted, nothing is pushed, and the error says to tell the chief of staff. When there is
// nothing to merge it says so and exits 0. It refuses if the deploy and work branches are the same branch (a dry run).
//
// Git runs without GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and the other variables that say where a repository is (`gitEnv`), so a stray one
// (for example from a git hook) cannot point it at another repository.
//
// It runs git in the repo that holds this script, so the working tree there must be clean. Run it from the integrator's checkout.
//
// Exit codes: 0 done, 1 refused or failed (the lock, a conflict, a push the remote refused...), 2 wrong arguments or no deploy/work branch.
// Plain Node 22, no dependencies. `merge`, `rollback`, `syncWork` and `run(argv, deps)` take everything they touch as `deps`, for the tests:
// `deps.git(args) → stdout` and (merge and rollback only) `deps.lockHolder() → string|null`; `run` also takes `readConfig`, `out` and `err`.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONFIG_PATH = fileURLToPath(new URL("../../room.config.json", import.meta.url));

const USAGE = [
  "usage: ship merge --branch <branch> --holder <seat> --lock-holder <seat> [--base <sha>] [--deploy <branch>]",
  "usage: ship rollback --sha <sha> --holder <seat> --lock-holder <seat> [--deploy <branch>]",
  "usage: ship sync-work [--work <branch>] [--deploy <branch>]",
  "usage: ship classify --branch <branch> [--deploy <branch>]",
  "usage: ship batch (--branches <a>,<b>[,...] | --replay <branch> [--as <name>]) [--deploy <branch>]",
  "usage: ship batch-clean --batch <branch>",
  "  (read locks/deploy on the board first; --lock-holder is the holder you read there. --deploy defaults to deployBranch and --work to workBranch in room.config.json)",
].join("\n");
const NO_DEPLOY = "room: no deploy branch; pass --deploy or set deployBranch in room.config.json";
const NO_WORK = "room: no work branch; pass --work or set workBranch in room.config.json";

const NAME = /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/; // a ref name that cannot be read as a git option (no leading "-"), no spaces
const HASH = /^[0-9a-fA-F]{7,64}$/;

const firstLine = (e) => String(e?.message ?? e).split("\n").find((l) => l.trim()) ?? "";
const fail = (message) => new Error(message);

/** Variables that say where a repository, its index or its objects are. A child git must find them from its own `cwd`, not from these. */
const LOCATION_VARS = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR",
  "GIT_NAMESPACE", "GIT_PREFIX", "GIT_CEILING_DIRECTORIES", "GIT_QUARANTINE_PATH",
];

/** `base` without the variables that point git at a particular repository (a copy; `base` is not changed). */
export function gitEnv(base) {
  return Object.fromEntries(Object.entries(base).filter(([name]) => !LOCATION_VARS.includes(name)));
}

/**
 * `git` run in `cwd` as the function the library wants: `(args, { env }?) → Promise<stdout>`. Never prompts, never opens an editor.
 * `env` adds variables for that one call (after the fixed ones); no other call sees them.
 */
export function gitIn(cwd) {
  return (args, { env: extra } = {}) =>
    new Promise((resolve, reject) => {
      const env = { ...gitEnv(process.env), GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no", ...extra };
      execFile("git", args, { cwd, env, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        const line = (text) => String(text).split("\n").find((l) => l.trim()) ?? "";
        reject(new Error(line(stderr) || line(stdout) || error.message));
      });
    });
}

/** Run one git step; if it fails, say what we were doing and why git stopped. */
async function must(git, args, what) {
  try {
    return await git(args);
  } catch (e) {
    throw fail(`room: ${what} (${firstLine(e)})`);
  }
}

/** True when a git command that only asks a question succeeds. */
const yes = (git, args) => git(args).then(() => true, () => false);

function needName(what, value) {
  if (value === undefined || value === null || value === "") {
    throw fail(what === "deploy" ? NO_DEPLOY : what === "work" ? NO_WORK : `room: no ${what} given`);
  }
  if (typeof value !== "string" || !NAME.test(value)) {
    throw fail(`room: refusing ${what} ${JSON.stringify(value)}: a branch name is letters, digits and . _ / - only, and cannot start with -`);
  }
}

function needHash(sha) {
  if (typeof sha !== "string" || !HASH.test(sha)) {
    throw fail(`room: refusing sha ${JSON.stringify(sha)}: expected a commit hash (7 to 64 hex digits)`);
  }
}

/** The caller read the board; the holder it read must be the seat that is acting. */
async function requireLock(holder, deps, action) {
  const held = await deps.lockHolder();
  if (held === holder) return;
  if (held === null || held === undefined) throw fail(`room: the deploy lock is free; take it before you ${action}`);
  throw fail(`room: the deploy lock is held by ${held}; wait for it`);
}

/** Where this checkout is: `{ branch }`, or `{ sha }` when HEAD is detached. */
async function whereAmI(git) {
  let branch = "";
  try {
    branch = (await git(["symbolic-ref", "-q", "--short", "HEAD"])).trim();
  } catch {
    // detached: the commit is what there is to remember
  }
  if (branch) return { branch };
  const sha = (await must(git, ["rev-parse", "HEAD"], "could not tell which branch this checkout is on")).trim();
  if (!sha) throw fail("room: could not tell which branch this checkout is on");
  return { sha };
}

/**
 * Run `work()` and then put the checkout back where it was, on every path: done, refused, conflict, failed push. Returns what `work`
 * returned. If `work` failed, its error is thrown; if putting the checkout back also failed, that is added to the message. If `work` worked
 * and the checkout cannot be put back, the error says what did go through (`done(result)`) and how to put the checkout back by hand.
 */
async function keepCheckout(git, work, done) {
  const where = await whereAmI(git);
  const label = where.branch ?? where.sha;
  const byHand = where.branch ? `git checkout ${where.branch}` : `git checkout --detach ${where.sha}`;
  let result;
  let failure = null;
  try {
    result = await work();
  } catch (e) {
    failure = e;
  }
  let backProblem = null;
  try {
    await git(where.branch ? ["checkout", where.branch, "--"] : ["checkout", "--detach", where.sha]);
  } catch (e) {
    backProblem = firstLine(e);
  }
  const notBack = `this checkout could not be put back on ${label} (${backProblem}); run: ${byHand}`;
  if (failure) {
    if (!backProblem) throw failure;
    throw fail(`${firstLine(failure)}; ${notBack}`);
  }
  if (backProblem) throw fail(`room: ${done(result)}, but ${notBack}`);
  return result;
}

/** Fetch, check out `branch` and make it level with origin: fast-forward if it is behind; refuse if it is diverged or has commits origin lacks (a strayed local copy is a person's job). */
async function syncBranch(git, branch) {
  await must(git, ["fetch", "origin"], "could not fetch from origin");
  await must(git, ["checkout", branch, "--"], `could not check out ${branch}`);
  await must(git, ["merge", "--ff-only", `origin/${branch}`], `local ${branch} cannot fast-forward to origin/${branch}; fix the clone by hand`);
  // --ff-only says "Already up to date" and exits 0 when local is AHEAD of origin, so check that separately: a push from here would
  // publish those commits, and a rollback's ancestor check would be answered from a HEAD that contains them.
  const ahead = (await must(git, ["rev-list", "--count", `origin/${branch}..HEAD`], `could not compare local ${branch} with origin/${branch}`)).trim();
  if (ahead !== "0") throw fail(`room: local ${branch} has commits that are not on origin/${branch}; fix the clone by hand`);
}

const head = async (git) => (await must(git, ["rev-parse", "HEAD"], "could not read HEAD")).trim();

/**
 * What `git ls-remote` says `branch` is on origin: a sha, "" when origin has no such branch, or null when origin could not be asked.
 */
async function remoteTip(git, branch) {
  try {
    const line = (await git(["ls-remote", "origin", `refs/heads/${branch}`])).split("\n").find((l) => l.trim());
    return line ? line.trim().split(/\s+/)[0] : "";
  } catch {
    return null;
  }
}

/**
 * Push `branch`. If the push errors, ask origin before saying anything. Origin already has `sha`: it was pushed after all, and the answer is a
 * note saying so. Origin has something else: put the local branch back where it was (`before`) so the next try starts clean, and say it was
 * not pushed. Origin cannot be read: undo nothing, and say the outcome is unknown. Returns null for a clean push, else the note.
 */
async function pushOrUndo(git, branch, before, sha, pushEnv) {
  try {
    // pushEnv (the deploy push only) is what lets the pre-push guard (scripts/room/hooks/pre-push) pass; the reads and the reset below never get it.
    await git(["push", "origin", branch], pushEnv ? { env: pushEnv } : undefined);
    return null;
  } catch (e) {
    const why = firstLine(e);
    const tip = await remoteTip(git, branch);
    if (tip === sha) return `the push reported an error (${why}), but ${branch} on origin is at ${sha}, so it was pushed`;
    if (tip === null) {
      throw fail(
        `room: could not tell whether ${branch} was pushed (${why}; origin could not be read to check); outcome unknown, so check origin before retrying. ` +
          `'git ls-remote origin refs/heads/${branch}' shows ${sha} if it was pushed. The local change was left in place`,
      );
    }
    const undone = await yes(git, ["reset", "--merge", before]);
    throw fail(`room: ${branch} was not pushed (${why}); ${undone ? "the local change was undone" : `undo it by hand: git reset --merge ${before}`}`);
  }
}

// A branch that changes only these paths starts no deploy and never joins a batch. An allowlist, not "outside the deploy paths":
// other workflows may also act on a push to the deploy branch.
const ROOM_ONLY = [/^scripts\/room\//, /^\.room\//, /^skills\//, /^view\//, /^\.claude\//, /^\.agents\//, /^docs\//, /^room\.config(\.example)?\.json$/, /^AGENTS\.md$/, /^CLAUDE\.md$/];
const ALONE = [/^\.github\//, /^scripts\/deploy\//]; // a rollback must undo exactly this change
const MAX_BATCH = 4;
const MAX_FILES = 300; // GitHub's path filter looks only at the first 300 changed files

/** "room-only", "alone" or "deploy" for a list of changed file paths. */
export function classifyFiles(files) {
  if (files.some((f) => ALONE.some((rx) => rx.test(f)))) return "alone";
  if (files.length && files.every((f) => ROOM_ONLY.some((rx) => rx.test(f)))) return "room-only";
  return "deploy";
}

const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** Deepen a shallow clone so the history check sees every ship; refuse rather than guess if it stays shallow. */
async function ensureDeep(git) {
  const shallow = async () => (await must(git, ["rev-parse", "--is-shallow-repository"], "could not tell if this clone is shallow")).trim() === "true";
  if (!(await shallow())) return;
  await must(git, ["fetch", "--unshallow", "origin"], "could not deepen the shallow clone");
  if (await shallow()) throw fail("room: this clone is still shallow, so earlier ships cannot be checked; fix the clone by hand");
}

/** The shas of commits in origin/<deploy> whose subject is exactly `merge(room): <branch>`. */
async function shipsOf(git, deploy, branch) {
  const subject = `merge(room): ${branch}`;
  const out = await must(git, ["log", `origin/${deploy}`, "--format=%H%x09%s", "--fixed-strings", `--grep=${subject}`], "could not read the history of the deploy branch");
  return lines(out).map((l) => l.split("\t")).filter(([, s]) => s === subject).map(([sha]) => sha);
}

async function refuseShippedBefore(git, deploy, branch) {
  if ((await shipsOf(git, deploy, branch)).length === 0) return;
  throw fail(
    `room: ${branch} has been shipped before; its commits are already in ${deploy}'s history, so merging it again would add only the newest commits. ` +
      `If its merge was rolled back: run 'node scripts/room/ship.mjs batch --replay ${branch} --as ${branch}-r2', push that branch, and put the fix on it. ` +
      `If it shipped and stayed live: make a new branch from origin/${deploy} and bring over only the commits made after it shipped (git cherry-pick <the tip that shipped>..${branch})`,
  );
}

/** "room-only", "alone" or "deploy" for what `origin/<branch>` changes against origin/<deploy>. */
export async function classify({ branch, deploy } = {}, deps) {
  needName("branch", branch);
  needName("deploy", deploy);
  await must(deps.git, ["fetch", "origin"], "could not fetch from origin");
  const files = lines(await must(deps.git, ["diff", "--name-only", `origin/${deploy}...origin/${branch}`], `could not list the files ${branch} changes`));
  return classifyFiles(files);
}

/** Merge `origin/<branch>` into `<deploy>` with a merge commit and push. Returns {sha, note}: the merge commit, and a line to show when the push needed a second look. */
export async function merge({ branch, deploy, holder, base } = {}, deps) {
  needName("branch", branch);
  needName("deploy", deploy);
  if (base !== undefined) needHash(base);
  if (!holder) throw fail("room: merge needs the seat that holds the lock (holder)");
  await requireLock(holder, deps, "merge");

  const git = deps.git;
  return keepCheckout(
    git,
    async () => {
      await syncBranch(git, deploy);
      const before = await head(git);
      if (base !== undefined) {
        const checked = (await git(["rev-parse", "--verify", "-q", `${base}^{commit}`]).catch(() => "")).trim();
        if (checked !== before) throw fail(`room: ${deploy} is no longer at ${base} (the commit that was checked); nothing was merged. Build the batch again from origin/${deploy}`);
      }
      // A branch already in the deploy branch falls through to "nothing to merge" below; any other branch must never have shipped.
      if (!(await yes(git, ["merge-base", "--is-ancestor", `origin/${branch}`, "HEAD"]))) {
        await ensureDeep(git);
        await refuseShippedBefore(git, deploy, branch);
      }
      try {
        await git(["merge", "--no-ff", `origin/${branch}`, "-m", `merge(room): ${branch}`]);
      } catch (e) {
        if (await yes(git, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])) {
          const aborted = await yes(git, ["merge", "--abort"]);
          throw fail(`room: ${branch} does not merge cleanly into ${deploy}; send it back to its team${aborted ? "" : " (git merge --abort also failed; clean the working tree before the next try)"}`);
        }
        throw fail(`room: could not merge ${branch} into ${deploy} (${firstLine(e)})`);
      }
      const sha = await head(git);
      if (sha === before) throw fail(`room: ${branch} is already in ${deploy}; nothing to merge`);
      const note = await pushOrUndo(git, deploy, before, sha, { ROOM_DEPLOY_PUSH: holder });
      return { sha, note };
    },
    ({ sha }) => `${branch} was merged into ${deploy} and pushed (${sha})`,
  );
}

/** Revert the merge commit `sha` on `<deploy>` and push. Returns {revertSha, note}. Needs the lock exactly like merge. */
export async function rollback({ sha, deploy, holder } = {}, deps) {
  needHash(sha);
  needName("deploy", deploy);
  if (!holder) throw fail("room: rollback needs the seat that holds the lock (holder)");
  await requireLock(holder, deps, "roll back");

  const git = deps.git;
  return keepCheckout(
    git,
    async () => {
      await syncBranch(git, deploy);
      let parents;
      try {
        parents = (await git(["rev-list", "--parents", "-n", "1", sha])).trim().split(/\s+/);
      } catch {
        throw fail(`room: ${sha} is not a commit in this repository`);
      }
      const [full, ...parentShas] = parents;
      if (parentShas.length < 2) throw fail(`room: ${sha} is not a merge commit; rollback reverts a merge made by ship merge`);
      if (!(await yes(git, ["merge-base", "--is-ancestor", full, "HEAD"]))) throw fail(`room: ${sha} is not in the history of ${deploy}`);

      const before = await head(git);
      try {
        await git(["revert", "-m", "1", full, "--no-edit"]);
      } catch (e) {
        if (await yes(git, ["rev-parse", "-q", "--verify", "REVERT_HEAD"])) {
          const aborted = await yes(git, ["revert", "--abort"]);
          throw fail(`room: reverting ${sha} conflicts with later changes on ${deploy}; revert it by hand${aborted ? "" : " (git revert --abort also failed; clean the working tree first)"}`);
        }
        throw fail(`room: could not revert ${sha} on ${deploy} (${firstLine(e)})`);
      }
      const revertSha = await head(git);
      const note = await pushOrUndo(git, deploy, before, revertSha, { ROOM_DEPLOY_PUSH: holder });
      return { revertSha, note };
    },
    ({ revertSha }) => `the merge ${sha} was reverted on ${deploy} and pushed (${revertSha})`,
  );
}

/** Build a worktree on a new local branch from origin/<deploy>. Returns {dir, name, base, at}. */
async function openBatch(deps, deploy, name, stamp) {
  const git = deps.git;
  const base = (await must(git, ["rev-parse", `origin/${deploy}`], `could not read origin/${deploy}`)).trim();
  const dir = join(await mkdtemp(join(deps.tmpdir ?? tmpdir(), "room-batch-")), `room-batch-${stamp}`);
  await must(git, ["worktree", "add", "-b", name, dir, `origin/${deploy}`], `could not make the batch worktree for ${name}`);
  return { dir, name, base, at: deps.gitAt(dir) };
}

async function dropBatch(git, dir, name) {
  await yes(git, ["worktree", "remove", "--force", dir]);
  await yes(git, ["branch", "-D", name]);
}

/**
 * Make a batch branch in its own worktree: `branches` merged in order, or `replay` (one rolled-back branch's change, re-applied).
 * Never pushes anything. Returns {batch:false, reason} when fewer than two branches are left, else {batch:true, dir, name, base, results:[{branch, in, reason}]}.
 */
export async function batch({ branches, replay, as, deploy } = {}, deps) {
  needName("deploy", deploy);
  const names = replay ? [replay] : branches ?? [];
  if (!names.length) throw fail("room: batch needs --branches or --replay");
  names.forEach((b) => needName("branch", b));
  if (as !== undefined) needName("name", as);
  if (!replay && names.length > MAX_BATCH) throw fail(`room: at most ${MAX_BATCH} branches in one batch; put the rest in the next batch`);
  if (!replay && new Set(names).size !== names.length) throw fail("room: a branch is listed twice");

  const git = deps.git;
  await must(git, ["fetch", "origin"], "could not fetch from origin");
  await ensureDeep(git);
  for (const b of names) {
    const kind = await classify({ branch: b, deploy }, deps);
    if (kind !== "deploy") throw fail(`room: ${b} is ${kind}: ${kind === "alone" ? "it ships alone (workflow or deploy settings)" : "it starts no deploy and never joins a batch"}`);
    if (!replay) await refuseShippedBefore(git, deploy, b);
  }
  let from;
  if (replay) {
    const found = await shipsOf(git, deploy, replay);
    if (found.length !== 1) throw fail(`room: expected one merge(room): ${replay} commit in ${deploy}'s history, found ${found.length}`);
    from = found[0];
  }

  const stamp = new Date().toISOString().replace(/[-:.Z]/g, "");
  const wt = await openBatch(deps, deploy, as ?? `room/batch-${stamp}`, stamp);
  const stop = async (message) => {
    await dropBatch(git, wt.dir, wt.name);
    throw fail(message);
  };
  const results = [];
  if (replay) {
    try {
      await wt.at(["cherry-pick", "-n", "-m", "1", from]);
    } catch (e) {
      await yes(wt.at, ["cherry-pick", "--abort"]);
      await stop(`room: ${replay} no longer applies cleanly on ${deploy} (${firstLine(e)}); send it back to its team`);
    }
    try {
      await wt.at(["commit", "-q", "-m", `reship(room): ${replay} (from ${from})`]);
    } catch (e) {
      await stop(`room: replaying ${replay} changed nothing (${firstLine(e)})`);
    }
    results.push({ branch: replay, in: true });
  } else {
    for (const b of names) {
      try {
        await wt.at(["merge", "--no-ff", `origin/${b}`, "-m", `merge(room): ${b}`]);
        results.push({ branch: b, in: true });
      } catch (e) {
        const conflict = await yes(wt.at, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
        if (conflict) await yes(wt.at, ["merge", "--abort"]);
        results.push({ branch: b, in: false, reason: conflict ? "conflicts with an earlier branch in the batch; ship it alone" : firstLine(e) });
      }
    }
    if (results.filter((r) => r.in).length < 2) {
      await dropBatch(git, wt.dir, wt.name);
      return { batch: false, reason: "fewer than two branches merged; ship the branch alone", results };
    }
  }
  const changed = lines(await must(wt.at, ["diff", "--name-only", `${wt.base}..HEAD`], "could not count the files the batch changes")).length;
  if (changed > MAX_FILES) await stop(`room: the batch changes ${changed} files; GitHub's path filter looks at the first ${MAX_FILES} only. Split the batch`);
  return { batch: true, dir: wt.dir, name: wt.name, base: wt.base, results };
}

/** Remove a batch's worktree and its local branch. Never touches origin. */
export async function batchClean({ batch: name } = {}, deps) {
  needName("batch", name);
  if (!name.startsWith("room/")) throw fail("room: batch-clean only removes a room/ branch");
  const git = deps.git;
  const listing = await must(git, ["worktree", "list", "--porcelain"], "could not list worktrees");
  let dir = null;
  for (const block of listing.split("\n\n")) {
    if (block.includes(`\nbranch refs/heads/${name}`)) dir = /^worktree (.+)$/m.exec(block)?.[1] ?? null;
  }
  if (dir) await must(git, ["worktree", "remove", "--force", dir], `could not remove the worktree ${dir}`);
  await must(git, ["branch", "-D", name], `could not delete the local branch ${name}`);
  return { dir };
}

/**
 * Merge `origin/<deploy>` into `<work>` with a merge commit and push the work branch. Never touches the deploy branch on origin, so it
 * needs no lock. Returns {sha, upToDate, note}: `upToDate` is true when there was nothing to merge (and `sha` is the work branch's tip).
 */
export async function syncWork({ work, deploy } = {}, deps) {
  needName("work", work);
  needName("deploy", deploy);
  if (work === deploy) throw fail(`room: the deploy branch and the work branch are the same (${deploy}); there is nothing to sync`);

  const git = deps.git;
  return keepCheckout(
    git,
    async () => {
      await syncBranch(git, work);
      const before = await head(git);
      try {
        await git(["merge", "--no-ff", `origin/${deploy}`, "-m", `merge(room): ${deploy} into ${work}`]);
      } catch (e) {
        if (await yes(git, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])) {
          const aborted = await yes(git, ["merge", "--abort"]);
          throw fail(`room: ${deploy} does not merge cleanly into ${work}; nothing was pushed. Tell the chief of staff: someone must merge them by hand${aborted ? "" : " (git merge --abort also failed; clean the working tree before the next try)"}`);
        }
        throw fail(`room: could not merge ${deploy} into ${work} (${firstLine(e)})`);
      }
      const sha = await head(git);
      if (sha === before) return { sha, upToDate: true, note: null };
      const note = await pushOrUndo(git, work, before, sha);
      return { sha, upToDate: false, note };
    },
    ({ sha }) => `${deploy} was merged into ${work} and pushed (${sha})`,
  );
}

const COMMANDS = {
  merge: { allowed: ["branch", "holder", "lock-holder", "deploy", "base"], required: ["branch", "holder", "lock-holder"] },
  rollback: { allowed: ["sha", "holder", "lock-holder", "deploy"], required: ["sha", "holder", "lock-holder"] },
  "sync-work": { allowed: ["work", "deploy"], required: [] },
  classify: { allowed: ["branch", "deploy"], required: ["branch"] },
  batch: { allowed: ["branches", "replay", "as", "deploy"], required: [] },
  "batch-clean": { allowed: ["batch"], required: ["batch"] },
};

/** `{command, ...flags}` from the command line, or null when anything is missing, repeated, unknown or looks like a flag where a value should be. */
function parseArgs(argv) {
  const [command, ...rest] = argv;
  const spec = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!spec) return null;
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    const name = /^--(.+)$/.exec(rest[i])?.[1];
    const value = rest[i + 1];
    if (!name || !spec.allowed.includes(name) || name in flags || !value || value.startsWith("-")) return null;
    flags[name] = value;
  }
  if (spec.required.some((name) => !(name in flags))) return null;
  if (command === "batch" && (("branches" in flags) === ("replay" in flags) || ("as" in flags && !("replay" in flags)))) return null;
  return {
    command, branch: flags.branch, sha: flags.sha, holder: flags.holder, lockHolder: flags["lock-holder"], deploy: flags.deploy, work: flags.work,
    base: flags.base, branches: flags.branches?.split(","), replay: flags.replay, as: flags.as, batch: flags.batch,
  };
}

export async function run(argv, deps) {
  const args = parseArgs(argv);
  if (!args) {
    deps.err(USAGE);
    return 2;
  }

  let { deploy, work } = args;
  let config;
  if (args.command === "batch-clean") deploy = "unused"; // removes a local branch and worktree only; no deploy branch is read
  if (deploy === undefined || args.command === "sync-work") {
    try {
      config = await deps.readConfig();
    } catch (e) {
      deps.err(`room: room.config.json could not be read (${firstLine(e)})`);
      return 1;
    }
    deploy ??= config?.deployBranch;
    if (args.command === "sync-work") work ??= config?.workBranch;
  }
  if (typeof deploy !== "string" || !deploy) {
    deps.err(NO_DEPLOY);
    return 2;
  }
  if (args.command === "sync-work" && (typeof work !== "string" || !work)) {
    deps.err(NO_WORK);
    return 2;
  }
  // sync-work pushes the work branch without the lock, so it must never be pointed at the live deploy branch, whatever the flags say.
  if (args.command === "sync-work" && work !== deploy && typeof config?.deployBranch === "string" && work === config.deployBranch) {
    deps.err(`room: sync-work never pushes the deploy branch (${work}); the work branch must be a different branch`);
    return 2;
  }

  const lib = { git: deps.git, gitAt: deps.gitAt ?? gitIn, tmpdir: deps.tmpdir, lockHolder: () => args.lockHolder ?? null, env: deps.env };
  try {
    if (args.command === "merge") {
      const { sha, note } = await merge({ branch: args.branch, deploy, holder: args.holder, base: args.base }, lib);
      deps.out(`merged ${args.branch} into ${deploy}: ${sha}`);
      if (note) deps.out(`room: ${note}`);
    } else if (args.command === "classify") {
      deps.out(await classify({ branch: args.branch, deploy }, lib));
    } else if (args.command === "batch") {
      const r = await batch({ branches: args.branches, replay: args.replay, as: args.as, deploy }, lib);
      for (const x of r.results) deps.out(`${x.in ? "in" : "left out"}: ${x.branch}${x.reason ? ` (${x.reason})` : ""}`);
      if (!r.batch) deps.out(`room: not a batch: ${r.reason}`);
      else deps.out(`batch ${r.name}\nworktree ${r.dir}\nbase ${r.base}`);
    } else if (args.command === "batch-clean") {
      const { dir } = await batchClean({ batch: args.batch }, lib);
      deps.out(`removed ${args.batch}${dir ? ` and ${dir}` : ""}`);
    } else if (args.command === "rollback") {
      const { revertSha, note } = await rollback({ sha: args.sha, deploy, holder: args.holder }, lib);
      deps.out(`reverted ${args.sha} on ${deploy}: ${revertSha}`);
      if (note) deps.out(`room: ${note}`);
    } else {
      const { sha, upToDate, note } = await syncWork({ work, deploy }, lib);
      deps.out(upToDate ? `${work} already has everything in ${deploy}; nothing to sync` : `synced ${deploy} into ${work}: ${sha}`);
      if (note) deps.out(`room: ${note}`);
    }
    return 0;
  } catch (e) {
    const message = firstLine(e);
    deps.err(message.startsWith("room:") ? message : `room: ${message}`);
    return 1;
  }
}

/** room.config.json at the repo root as an object, or null when there is no such file. A file that is there but broken throws. */
async function readConfig() {
  try {
    return JSON.parse(await readFile(CONFIG_PATH, "utf8"));
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const line = (t) => `${t}${t.endsWith("\n") ? "" : "\n"}`;
  process.exitCode = await run(process.argv.slice(2), {
    git: gitIn(ROOT),
    readConfig,
    out: (t) => process.stdout.write(line(t)),
    err: (t) => process.stderr.write(line(t)),
  });
}
