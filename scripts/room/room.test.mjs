import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { main } from "./room.mjs";

const dirs = [];
function world() {
  const root = mkdtempSync(join(tmpdir(), "room-cli-"));
  dirs.push(root);
  writeFileSync(join(root, "room.config.json"), JSON.stringify({ project: "demo", sessionCap: 3, launcher: "manual" }));
  const env = { ROOM_ROOT: root };
  const run = async (...argv) => {
    const out = [], err = [];
    const code = await main(argv, env, { out: (t) => out.push(t), err: (t) => err.push(t), cwd: root });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  return { root, run };
}
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("room CLI", () => {
  it("hook install puts the pre-push guard into .git/hooks; cost is an honest no-op", async () => {
    const { root, run } = world();
    const { spawnSync } = await import("node:child_process");
    spawnSync("git", ["init", "-q"], { cwd: root });
    assert.equal((await run("hook", "install")).code, 0);
    const { existsSync } = await import("node:fs");
    assert.ok(existsSync(join(root, ".git/hooks/pre-push")));
    const c = await run("cost", "--session", "x");
    assert.equal(c.code, 0);
    assert.match(c.out, /no cost tool/);
  });
  it("creates a task, refuses to start it without a Ruflo task, accepts it with one", async () => {
    const { run } = world();
    assert.equal((await run("board", "init")).code, 0);
    assert.equal((await run("task", "create", "--id", "t1", "--title", "x", "--seat", "prod-backend")).code, 0);
    const bad = await run("task", "status", "t1", "running");
    assert.equal(bad.code, 1);
    assert.match(bad.err, /no rufloTask/);
    assert.equal((await run("task", "assign", "t1", "--seat", "prod-backend", "--ruflo", "rf-1")).code, 0);
    assert.equal((await run("task", "status", "t1", "running")).code, 0);
  });
  it("a handoff needs --ruflo; inbox shows it", async () => {
    const { run } = world();
    await run("board", "init");
    const bad = await run("msg", "send", "--task", "t1", "--from", "be1", "--to", "verification", "--kind", "handoff", "--status", "ready");
    assert.equal(bad.code, 1);
    assert.match(bad.err, /rufloTask/);
    assert.equal((await run("msg", "send", "--task", "t1", "--from", "be1", "--to", "verification", "--kind", "handoff", "--status", "ready", "--ruflo", "rf-1", "--files", "-")).code, 0);
    const inbox = await run("msg", "inbox", "--to", "verification");
    assert.match(inbox.out, /t1 \| be1 → verification \| handoff \| ready/);
    assert.match(inbox.out, /ruflo rf-1/);
  });
  it("the deploy lock: second taker is refused, release frees it", async () => {
    const { run } = world();
    await run("board", "init");
    assert.equal((await run("board", "acquire", "locks", "deploy", "--holder", "integrator")).code, 0);
    assert.equal((await run("board", "acquire", "locks", "deploy", "--holder", "efficiency")).code, 1);
    assert.equal((await run("board", "release", "locks", "deploy", "--holder", "integrator")).code, 0);
    assert.equal((await run("board", "acquire", "locks", "deploy", "--holder", "efficiency")).code, 0);
  });
  it("room check: fails a handoff whose files were never read through room read, passes once they were", async () => {
    const { run } = world();
    await run("board", "init");
    await run("task", "create", "--id", "t1", "--title", "x", "--seat", "s", "--ruflo", "rf-1", "--status", "running", "--branch", "room/t1-x");
    await run("msg", "send", "--task", "t1", "--from", "be1", "--to", "v", "--kind", "handoff", "--status", "ready", "--ruflo", "rf-1", "--files", "src/a.ts");
    const bad = await run("check", "--all");
    assert.equal(bad.code, 1);
    assert.match(bad.err, /src\/a\.ts with no `room read`/);
    await run("event", "add", "--agent", "be1", "--kind", "map_read", "--detail", "scope=src files=src/a.ts");
    assert.equal((await run("check", "--all")).code, 0);
  });
  it("room check: a task past queued with no Ruflo id is a problem (a hand-edited board)", async () => {
    const { run, root } = world();
    await run("board", "init");
    mkdirSync(join(root, ".room/board/tasks"), { recursive: true });
    writeFileSync(join(root, ".room/board/tasks/t9.json"), JSON.stringify({ version: 1, data: { id: "t9", title: "x", seat: "s", status: "running", branch: "b", plan: "-", userApproved: false, lane: "full" } }));
    const r = await run("check", "--all");
    assert.equal(r.code, 1);
    assert.match(r.err, /t9 is running but has no rufloTask/);
  });
  it("guard: a code file is refused until `room read` named it", async () => {
    const { run, root } = world();
    mkdirSync(join(root, "src"), { recursive: true });
    assert.equal((await run("guard", "read", "src/a.ts")).code, 1);
    assert.equal((await run("guard", "read", "README.md")).code, 0);
    assert.equal((await run("guard", "bash", "cat src/a.ts")).code, 1);
    assert.equal((await run("guard", "bash", "git status && npm test")).code, 0);
    assert.equal((await run("guard", "bash", "rg foo")).code, 1);
    const { appendLedger } = await import("./lib/readguard.mjs");
    appendLedger(root, [{ agent: "x", path: "src/a.ts", at: "now" }]);
    assert.equal((await run("guard", "read", "src/a.ts")).code, 0);
    assert.equal((await run("guard", "bash", "cat src/a.ts")).code, 0);
  });
  it("sessions: register, count, close", async () => {
    const { run } = world();
    await run("board", "init");
    await run("session", "register", "--id", "s1", "--seat", "planner");
    await run("session", "register", "--id", "s2", "--seat", "archivist");
    assert.equal((await run("session", "count")).out, "2");
    await run("session", "close", "s2");
    assert.equal((await run("session", "count")).out, "1");
  });
});

describe("room spawn (manual launcher)", () => {
  it("prints the prompt to paste and registers the session, and returns (no import cycle, no hang)", async () => {
    const { cpSync, readFileSync, writeFileSync } = await import("node:fs");
    const { spawnSync } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");
    const { neutralConfig } = await import("./pack.mjs");
    const repo = fileURLToPath(new URL("../..", import.meta.url));
    const root = mkdtempSync(join(tmpdir(), "room-spawn-"));
    dirs.push(root);
    for (const d of [".room", "scripts", "skills", ".claude", ".agents"]) if (existsSync(join(repo, d))) cpSync(join(repo, d), join(root, d), { recursive: true, dereference: true });
    const cfg = neutralConfig(JSON.parse(readFileSync(join(repo, "room.config.example.json"), "utf8")));
    Object.assign(cfg, { workBranch: "room/work", deployBranch: "main", defaultBranch: "main", deployWorkflow: "none", repoChecks: "true", launcher: "manual" });
    writeFileSync(join(root, "room.config.json"), JSON.stringify(cfg));
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    const run = (...a) => spawnSync(process.execPath, [join(root, "scripts/room/room.mjs"), ...a], { cwd: root, encoding: "utf8", timeout: 30000 });
    assert.equal(run("board", "init").status, 0);
    const r = run("spawn", "orchestrator", "--launcher", "manual");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /Start this seat yourself/);
    assert.match(run("session", "list").stdout, /orchestrator/);
  });
});
