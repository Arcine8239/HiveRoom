// node --test scripts/room/hooks/pre-push.test.mjs
// The room's pre-push guard (t9), run by real git against a throwaway bare repository.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { copyFile, chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./pre-push", import.meta.url));

function git(cwd, args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && k !== "ROOM_DEPLOY_PUSH"));
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...clean, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid", ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** A bare origin and a clone of it with one commit on main, the hook installed, and a room.config.json. */
export async function makeClone(t, { config = { deployBranch: "main" } } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "room-prepush-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = join(dir, "origin.git");
  const clone = join(dir, "clone");
  git(dir, ["init", "--bare", "-b", "main", origin]);
  git(dir, ["clone", origin, clone]);
  git(clone, ["checkout", "-b", "main"]);
  if (config) await writeFile(join(clone, "room.config.json"), JSON.stringify(config));
  await writeFile(join(clone, "a.txt"), "a\n");
  git(clone, ["add", "."]);
  git(clone, ["commit", "-m", "first"]);
  assert.equal(git(clone, ["push", "origin", "main", "--no-verify"]).code, 0);
  await mkdir(join(clone, ".git", "hooks"), { recursive: true });
  await copyFile(HOOK, join(clone, ".git", "hooks", "pre-push"));
  await chmod(join(clone, ".git", "hooks", "pre-push"), 0o755);
  return { dir, origin, clone };
}

async function commit(clone, name) {
  await writeFile(join(clone, name), `${name}\n`);
  git(clone, ["add", "."]);
  assert.equal(git(clone, ["commit", "-m", name]).code, 0);
}

test("a push to main without the deploy variable is refused with one plain line", async (t) => {
  const { clone, origin } = await makeClone(t);
  await commit(clone, "b.txt");
  const r = git(clone, ["push", "origin", "main"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /room: pushes to main go through 'node scripts\/room\/ship\.mjs merge' while you hold the deploy lock/);
  const tip = git(origin, ["rev-parse", "main"]).out;
  assert.notEqual(tip, git(clone, ["rev-parse", "HEAD"]).out, "origin's main did not move");
});

test("HEAD:main from a task branch is refused too", async (t) => {
  const { clone } = await makeClone(t);
  git(clone, ["switch", "-c", "room/t99-x"]);
  await commit(clone, "b.txt");
  assert.notEqual(git(clone, ["push", "origin", "HEAD:main"]).code, 0);
  assert.notEqual(git(clone, ["push", "origin", "HEAD:refs/heads/main"]).code, 0);
});

test("the same push with ROOM_DEPLOY_PUSH set goes through", async (t) => {
  const { clone, origin } = await makeClone(t);
  await commit(clone, "b.txt");
  const r = git(clone, ["push", "origin", "main"], { ROOM_DEPLOY_PUSH: "integrator" });
  assert.equal(r.code, 0, r.err);
  assert.equal(git(origin, ["rev-parse", "main"]).out, git(clone, ["rev-parse", "main"]).out);
});

test("a push to a task branch passes, and so does a new branch made from origin/main", async (t) => {
  const { clone, origin } = await makeClone(t);
  git(clone, ["switch", "-c", "room/t99-x"]);
  await commit(clone, "b.txt");
  assert.equal(git(clone, ["push", "-u", "origin", "room/t99-x"]).code, 0);
  assert.equal(git(clone, ["push", "origin", "origin/main:refs/heads/room/t99-y"]).code, 0);
  assert.notEqual(git(origin, ["rev-parse", "--verify", "-q", "room/t99-y"]).out, "");
  await commit(clone, "c.txt");
  assert.equal(git(clone, ["push", "origin", "room/t99-x"]).code, 0, "an ordinary fast-forward passes");
});

test("a forced push to a task branch is refused (the remote commit is an ancestor of nothing we push)", async (t) => {
  const { clone, origin } = await makeClone(t);
  git(clone, ["switch", "-c", "room/t99-x"]);
  await commit(clone, "b.txt");
  assert.equal(git(clone, ["push", "-u", "origin", "room/t99-x"]).code, 0);
  const before = git(origin, ["rev-parse", "room/t99-x"]).out;
  git(clone, ["reset", "--hard", "HEAD~1"]);
  await commit(clone, "other.txt");
  const r = git(clone, ["push", "--force", "origin", "room/t99-x"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /room: force-pushing refs\/heads\/room\/t99-x is not allowed/);
  assert.equal(git(origin, ["rev-parse", "room/t99-x"]).out, before);
});

test("a forced push over a commit this clone does not have is refused too (merge-base exits 128)", async (t) => {
  const { clone, origin, dir } = await makeClone(t);
  git(clone, ["switch", "-c", "room/t99-x"]);
  await commit(clone, "b.txt");
  assert.equal(git(clone, ["push", "-u", "origin", "room/t99-x"]).code, 0);
  const other = join(dir, "other");
  git(dir, ["clone", origin, other]);
  git(other, ["switch", "room/t99-x"]);
  await commit(other, "theirs.txt");
  assert.equal(git(other, ["push", "--no-verify", "origin", "room/t99-x"]).code, 0);
  await commit(clone, "mine.txt");
  const theirs = git(other, ["rev-parse", "HEAD"]).out.trim();
  assert.equal(git(clone, ["merge-base", "--is-ancestor", theirs, "HEAD"]).code, 128, "the commit is unknown here, so merge-base exits 128, not 1");
  const r = git(clone, ["push", "--force", "origin", "room/t99-x"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /force-pushing/);
});

test("deleting a remote branch is refused", async (t) => {
  const { clone, origin } = await makeClone(t);
  assert.equal(git(clone, ["push", "origin", "origin/main:refs/heads/room/t99-z"]).code, 0);
  const r = git(clone, ["push", "origin", "--delete", "room/t99-z"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /deleting refs\/heads\/room\/t99-z is not allowed/);
  assert.equal(git(origin, ["rev-parse", "--verify", "-q", "room/t99-z"]).code, 0, "the branch is still there");
});

test("with room.config.json unreadable the hook still guards main; a different deploy branch is guarded by its config name", async (t) => {
  const none = await makeClone(t, { config: null });
  await commit(none.clone, "b.txt");
  assert.notEqual(git(none.clone, ["push", "origin", "main"]).code, 0);

  const broken = await makeClone(t, { config: null });
  await writeFile(join(broken.clone, "room.config.json"), "{ not json");
  await commit(broken.clone, "b.txt");
  assert.notEqual(git(broken.clone, ["push", "origin", "main"]).code, 0);

  const live = await makeClone(t, { config: { deployBranch: "live" } });
  git(live.clone, ["switch", "-c", "live"]);
  await commit(live.clone, "b.txt");
  const r = git(live.clone, ["push", "origin", "live"]);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /pushes to live go through/);
});

test("a room/* push is refused when `room check` fails (a running task with no Ruflo id), allowed once it has one", async (t) => {
  const { clone, origin } = await makeClone(t);
  const roomDir = join(clone, "scripts/room");
  await mkdir(join(roomDir, "lib"), { recursive: true });
  for (const f of ["room.mjs", "launchers.json", "lib/board.mjs", "lib/events.mjs", "lib/store.mjs", "lib/check.mjs", "lib/readguard.mjs", "lib/launch.mjs", "lib/args.mjs", "lib/gate.mjs", "lib/ruflo.mjs", "spawn.mjs"]) {
    await copyFile(fileURLToPath(new URL(`../${f}`, import.meta.url)), join(roomDir, f));
  }
  await mkdir(join(clone, ".room/board/tasks"), { recursive: true });
  await writeFile(join(clone, ".room/board/.mode"), "local");
  const task = (extra) => JSON.stringify({ version: 1, data: { id: "t1", title: "x", seat: "s", status: "running", branch: "room/t1-x", plan: "-", userApproved: false, lane: "full", ...extra } });
  await writeFile(join(clone, ".room/board/tasks/t1.json"), task({}));
  git(clone, ["switch", "-c", "room/t1-x"]);
  await commit(clone, "b.txt");
  const bad = git(clone, ["push", "origin", "room/t1-x"]);
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /room check failed/);
  await writeFile(join(clone, ".room/board/tasks/t1.json"), task({ rufloTask: "rf-1" }));
  assert.equal(git(clone, ["push", "origin", "room/t1-x"]).code, 0);
  assert.ok(git(origin, ["rev-parse", "room/t1-x"]).out.trim());
});
