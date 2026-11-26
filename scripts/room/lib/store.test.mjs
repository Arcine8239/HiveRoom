import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { BoardError, Store } from "./store.mjs";

const dirs = [];
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), `room-${p}-`));
  dirs.push(d);
  return d;
};
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const task = (id) => ({ id, title: "t", seat: "prod-backend", status: "queued", branch: "-", plan: "-", userApproved: false, lane: "full" });

describe("local store", () => {
  it("sets, gets, updates with a version, and refuses a stale write", () => {
    const s = Store.init({ dir: tmp("l") });
    s.set("tasks", "t1", task("t1"));
    assert.equal(s.get("tasks", "t1").version, 1);
    const u = s.update("tasks", "t1", { status: "running" }, { ifVersion: 1 });
    assert.equal(u.version, 2);
    assert.throws(() => s.update("tasks", "t1", { status: "done" }, { ifVersion: 1 }), (e) => e.code === "version");
    assert.throws(() => s.set("tasks", "t1", task("t1")), (e) => e.code === "exists");
    assert.throws(() => s.set("tasks", "t2", { id: "t2" }), (e) => e.code === "invalid");
  });
  it("refuses a handoff or report with no Ruflo task id", () => {
    const s = Store.init({ dir: tmp("r") });
    const m = { task: "t1", from: "a", to: "b", kind: "handoff", body: "x" };
    assert.throws(() => s.set("messages", "m1", m), /rufloTask/);
    s.set("messages", "m1", { ...m, rufloTask: "task-1" });
    s.set("messages", "m2", { ...m, kind: "question" });
  });
  it("locks: one holder, release by holder only", () => {
    const s = Store.init({ dir: tmp("k") });
    assert.equal(s.acquire("deploy", "integrator", { branch: "x" }).ok, true);
    assert.deepEqual({ ...s.acquire("deploy", "efficiency") }.ok, false);
    assert.throws(() => s.release("deploy", "efficiency"), (e) => e.code === "held");
    assert.equal(s.release("deploy", "integrator").ok, true);
    assert.equal(s.acquire("deploy", "efficiency").ok, true);
  });
  it("rejects path-like ids", () => {
    const s = Store.init({ dir: tmp("p") });
    assert.throws(() => s.get("tasks", "../x"), BoardError);
  });
  it("list filters and orders", () => {
    const s = Store.init({ dir: tmp("o") });
    s.set("tasks", "a", task("a"));
    s.set("tasks", "b", { ...task("b"), status: "running" });
    assert.deepEqual(s.list("tasks", { where: [["status", "running"]] }).map((r) => r.id), ["b"]);
    assert.deepEqual(s.list("tasks", { desc: true }).map((r) => r.id), ["b", "a"]);
  });
});

describe("git store (two sessions that share only a remote)", () => {
  it("exactly one of two clones wins the same lock, and a stale version loses", () => {
    const remote = tmp("remote");
    execFileSync("git", ["init", "-q", "--bare", remote]);
    const a = Store.init({ dir: tmp("a"), mode: "git", remote, actor: "a" });
    const b = Store.init({ dir: tmp("b"), mode: "git", remote, actor: "b" });
    const ra = a.acquire("deploy", "integrator");
    const rb = b.acquire("deploy", "efficiency");
    assert.equal(ra.ok, true);
    assert.equal(rb.ok, false);
    assert.equal(rb.holder, "integrator");
    a.set("tasks", "t1", task("t1"));
    assert.equal(b.get("tasks", "t1").version, 1);
    a.update("tasks", "t1", { status: "x" }, { ifVersion: 1 });
    assert.throws(() => b.update("tasks", "t1", { status: "y" }, { ifVersion: 1 }), (e) => e.code === "version");
  });
  it("concurrent writers to different records both land", async () => {
    const remote = tmp("remote2");
    execFileSync("git", ["init", "-q", "--bare", remote]);
    const a = Store.init({ dir: tmp("c"), mode: "git", remote, actor: "c" });
    const b = Store.init({ dir: tmp("d"), mode: "git", remote, actor: "d" });
    const code = (dir, id) => `import {Store} from ${JSON.stringify(new URL("./store.mjs", import.meta.url).href)};
      const s=new Store({dir:${JSON.stringify(dir)}});
      for(let i=0;i<3;i++) s.set("tasks","${id}"+i,{id:"${id}"+i,title:"t",seat:"s",status:"queued",branch:"-",plan:"-",userApproved:false,lane:"full"});`;
    const run = (src) => new Promise((res, rej) => spawn(process.execPath, ["--input-type=module", "-e", src], { stdio: "inherit" }).on("exit", (c) => (c === 0 ? res() : rej(new Error(`exit ${c}`)))));
    await Promise.all([run(code(a.dir, "x")), run(code(b.dir, "y"))]);
    assert.equal(a.list("tasks").length, 6);
  });
});
