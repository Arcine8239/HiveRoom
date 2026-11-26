// node --test scripts/room/hooks/skill-gate.test.mjs
// The skill gate (t69): a hook that reads the session's transcript and blocks when the seat's required skills were not used.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { call, filler, jsonl, seatOpening, skill, userLine } from "../../fixtures/transcript-builder.mjs";
import { FIX_MARKER } from "../../lib/skills.mjs";
import { MAX_BLOCKS, gate } from "./skill-gate.mjs";

const SCRIPT = fileURLToPath(new URL("./skill-gate.mjs", import.meta.url));
const REAL_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));

const SEATS = {
  "prod-backend": { required: ["caveman", "test-driven-development", "verification-before-completion", "trailofbits-sharp-edges"], requiredTools: ["mcp__claude-flow__swarm_init", "mcp__claude-flow__task_create"] },
  "prod-frontend": { required: ["caveman", "test-driven-development", "verification-before-completion", "impeccable"] },
  planner: { required: ["caveman", "writing-plans"], requiredTools: ["mcp__claude-flow__swarm_init", "mcp__claude-flow__task_create"] },
  researcher: { required: ["caveman"] },
  orchestrator: {},
};

/** A temp room root with seat JSONs, a temp dir for the gate's own files, and helpers to write transcripts. */
async function world(t) {
  const dir = await mkdtemp(join(tmpdir(), "skill-gate-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "root");
  await mkdir(join(root, ".room/seats"), { recursive: true });
  for (const [seat, doc] of Object.entries(SEATS)) await writeFile(join(root, ".room/seats", `${seat}.json`), JSON.stringify({ seat, ...doc }));
  const tmp = join(dir, "tmp");
  await mkdir(tmp);
  let n = 0;
  const transcript = async (...lines) => {
    const path = join(dir, `t${++n}.jsonl`);
    await writeFile(path, jsonl(...lines));
    return path;
  };
  const deps = { root, tmpDir: tmp };
  const input = (event, transcript_path, extra = {}) => ({ session_id: "sess-1", transcript_path, hook_event_name: event, cwd: root, ...extra });
  const pre = (transcript_path, tool_name, tool_input, extra = {}) => input("PreToolUse", transcript_path, { tool_name, tool_input, ...extra });
  const stateFile = join(tmp, "room-skill-gate-sess-1.json");
  const logFile = join(tmp, "room-skill-gate.log");
  return { dir, root, tmp, deps, transcript, input, pre, stateFile, logFile };
}

const backendBase = (...more) => [userLine(seatOpening("prod-backend", "t23")), ...more];
const readLog = (path) => readFile(path, "utf8").catch(() => "");

test("the user's own session and non-room sessions are never gated", async (t) => {
  const w = await world(t);
  const orch = await w.transcript(userLine("<command-name>/room-start</command-name>"), call("Bash", {}, "ok"));
  const orchSeat = await w.transcript(userLine(seatOpening("orchestrator")));
  const other = await w.transcript(userLine("fix the login page"));
  for (const path of [orch, orchSeat, other]) {
    assert.equal((await gate(w.input("Stop", path), w.deps)).code, 0);
    assert.equal((await gate(w.pre(path, "Edit", { file_path: "/x/apps/web/a.tsx" }), w.deps)).code, 0);
    assert.equal((await gate(w.pre(path, "Bash", { command: "room msg send --task t1 --from a --to b --kind handoff --ruflo r1" }), w.deps)).code, 0);
  }
});

test("editing code without test-driven-development is blocked, and the message names the skill and the Skill tool", async (t) => {
  const w = await world(t);
  const path = await w.transcript(backendBase(skill("caveman")));
  const r = await gate(w.pre(path, "Edit", { file_path: `${w.root}/packages/db/src/a.ts` }), w.deps);
  assert.equal(r.code, 2);
  assert.match(r.message, /test-driven-development/);
  assert.doesNotMatch(r.message, /caveman/);
  assert.match(r.message, /Skill tool now/);
});

test("code edits need caveman and test-driven-development; all four edit tools are checked", async (t) => {
  const w = await world(t);
  const none = await w.transcript(backendBase());
  const both = await w.transcript(backendBase(skill("caveman"), skill("test-driven-development")));
  const cases = [
    ["Edit", { file_path: `${w.root}/packages/db/a.ts` }],
    ["Write", { file_path: `${w.root}/packages/db/a.ts`, content: "x" }],
    ["MultiEdit", { file_path: `${w.root}/packages/db/a.ts`, edits: [] }],
    ["NotebookEdit", { notebook_path: `${w.root}/packages/db/a.ipynb`, new_source: "x" }],
  ];
  for (const [tool, tool_input] of cases) {
    const blocked = await gate(w.pre(none, tool, tool_input, { session_id: `s-${tool}` }), w.deps);
    assert.equal(blocked.code, 2, tool);
    assert.match(blocked.message, /caveman/);
    assert.match(blocked.message, /test-driven-development/);
    assert.equal((await gate(w.pre(both, tool, tool_input), w.deps)).code, 0, tool);
  }
});

test("the edit check leaves docs and markdown alone, and seats that do not build", async (t) => {
  const w = await world(t);
  const none = await w.transcript(backendBase());
  for (const file_path of [`${w.root}/docs/room/logs/a.txt`, `${w.root}/packages/db/README.md`, "docs/x.json", `${w.root}/notes.md`]) {
    assert.equal((await gate(w.pre(none, "Write", { file_path, content: "x" }), w.deps)).code, 0, file_path);
  }
  const researcher = await w.transcript(userLine(seatOpening("researcher")));
  assert.equal((await gate(w.pre(researcher, "Edit", { file_path: `${w.root}/scripts/a.mjs` }), w.deps)).code, 0, "researcher is not a building seat");
  const planner = await w.transcript(userLine(seatOpening("planner")));
  assert.equal((await gate(w.pre(planner, "Edit", { file_path: `${w.root}/scripts/a.mjs` }), w.deps)).code, 0, "planner is not a building seat");
});

test("a scratch file outside the checkout is not code, and a worktree's docs are docs", async (t) => {
  const w = await world(t);
  const none = await w.transcript(backendBase());
  assert.equal((await gate(w.pre(none, "Write", { file_path: "/tmp/scratch/user-words.txt", content: "x" }), w.deps)).code, 0, "outside the checkout");
  const worktree = `${w.root}/.claude/worktrees/w1`;
  const inWorktree = (file_path) => w.pre(none, "Write", { file_path, content: "x" }, { cwd: worktree, session_id: file_path });
  assert.equal((await gate(inWorktree(`${worktree}/docs/room/a.json`), w.deps)).code, 0, "docs inside the agent's own worktree");
  assert.equal((await gate(inWorktree(`${worktree}/apps/web/a.ts`), w.deps)).code, 2, "code inside the agent's own worktree");
  assert.equal((await gate(inWorktree("docs/b.json"), w.deps)).code, 0, "a relative path is read from the session's folder");
});

test("the frontend seat also needs impeccable for .tsx, .css and .html files, not for .ts", async (t) => {
  const w = await world(t);
  const noImp = await w.transcript(userLine(seatOpening("prod-frontend", "t30")), skill("caveman"), skill("test-driven-development"));
  for (const file of ["a.tsx", "a.css", "a.html"]) {
    const r = await gate(w.pre(noImp, "Edit", { file_path: `${w.root}/apps/web/${file}` }, { session_id: `s-${file}` }), w.deps);
    assert.equal(r.code, 2, file);
    assert.match(r.message, /impeccable/);
  }
  assert.equal((await gate(w.pre(noImp, "Edit", { file_path: `${w.root}/apps/web/store.ts` }), w.deps)).code, 0);
  const withImp = await w.transcript(userLine(seatOpening("prod-frontend", "t30")), skill("caveman"), skill("test-driven-development"), skill("impeccable"));
  assert.equal((await gate(w.pre(withImp, "Edit", { file_path: `${w.root}/apps/web/a.tsx` }), w.deps)).code, 0);
});

test("a handoff, report or verdict sent by message or board write needs the full list", async (t) => {
  const w = await world(t);
  const partial = await w.transcript(backendBase(skill("caveman"), skill("test-driven-development")));
  let n = 0;
  for (const kind of ["handoff", "report", "verdict"]) {
    const cmd = `node scripts/room/room.mjs msg send --task t23 --from be1 --to chief-of-staff --kind ${kind} --status ready --ruflo r1`;
    const viaCli = await gate(w.pre(partial, "Bash", { command: cmd }, { session_id: `m${n++}` }), w.deps);
    assert.equal(viaCli.code, 2, kind);
    for (const s of ["verification-before-completion", "trailofbits-sharp-edges", "mcp__claude-flow__swarm_init", "mcp__claude-flow__task_create"]) assert.match(viaCli.message, new RegExp(s));
    assert.doesNotMatch(viaCli.message, /caveman|test-driven-development/);
  }
});

test("other messages and board writes pass", async (t) => {
  const w = await world(t);
  const none = await w.transcript(backendBase());
  assert.equal((await gate(w.pre(none, "Bash", { command: "room msg send --task t23 --from be1 --to pm --kind question --status open" }), w.deps)).code, 0);
  assert.equal((await gate(w.pre(none, "Bash", { command: "room agent set --id be1 --seat prod-backend --state working" }), w.deps)).code, 0);
  assert.equal((await gate(w.pre(none, "Bash", { command: "echo | handoff |" }), w.deps)).code, 0, "only room msg send is checked");
});

test("a seat that did everything is let through, at every trigger", async (t) => {
  const w = await world(t);
  const all = await w.transcript(
    backendBase(
      ["caveman", "test-driven-development", "verification-before-completion", "trailofbits-sharp-edges"].flatMap((s) => skill(s)),
      call("mcp__claude-flow__swarm_init", {}, "ok"),
      call("mcp__claude-flow__task_create", {}, "ok"),
    ),
  );
  assert.equal((await gate(w.input("Stop", all), w.deps)).code, 0);
  assert.equal((await gate(w.pre(all, "Edit", { file_path: `${w.root}/a.ts` }), w.deps)).code, 0);
  assert.equal((await gate(w.pre(all, "Bash", { command: "room msg send --task t --from a --to b --kind handoff --ruflo r1" }), w.deps)).code, 0);
});

test("stopping needs the full list", async (t) => {
  const w = await world(t);
  const path = await w.transcript(backendBase(skill("caveman")));
  const r = await gate(w.input("Stop", path), w.deps);
  assert.equal(r.code, 2);
  assert.match(r.message, /test-driven-development, verification-before-completion, trailofbits-sharp-edges/);
  assert.match(r.message, /mcp__claude-flow__swarm_init/);
});

test("an orchestrating seat is held to its Ruflo calls", async (t) => {
  const w = await world(t);
  const path = await w.transcript(userLine(seatOpening("planner")), skill("caveman"), skill("writing-plans"), call("mcp__claude-flow__swarm_init", {}, "ok"));
  const r = await gate(w.input("Stop", path), w.deps);
  assert.equal(r.code, 2);
  assert.match(r.message, /mcp__claude-flow__task_create/);
  assert.doesNotMatch(r.message, /swarm_init/);
  assert.match(r.message, /Ruflo/);
});

test("a fix session also needs systematic-debugging, before an edit and at stop", async (t) => {
  const w = await world(t);
  const opening = userLine(`${seatOpening("prod-backend", "t23")} ${FIX_MARKER}: also use systematic-debugging.`);
  const path = await w.transcript(opening, skill("caveman"), skill("test-driven-development"));
  const edit = await gate(w.pre(path, "Edit", { file_path: `${w.root}/a.ts` }), w.deps);
  assert.equal(edit.code, 2);
  assert.match(edit.message, /systematic-debugging/);
  const done = await w.transcript(opening, skill("caveman"), skill("test-driven-development"), skill("systematic-debugging"));
  assert.equal((await gate(w.pre(done, "Edit", { file_path: `${w.root}/a.ts` }, { session_id: "other" }), w.deps)).code, 0);
  const notFix = await w.transcript(backendBase(skill("caveman"), skill("test-driven-development")));
  assert.equal((await gate(w.pre(notFix, "Edit", { file_path: `${w.root}/a.ts` }, { session_id: "third" }), w.deps)).code, 0);
});

test("it never loops: a few blocks for the same missing set, then it lets the session through", async (t) => {
  const w = await world(t);
  const path = await w.transcript(backendBase(skill("caveman")));
  const edit = () => gate(w.pre(path, "Edit", { file_path: `${w.root}/a.ts` }), w.deps);
  for (let i = 1; i < MAX_BLOCKS; i++) {
    const r = await edit();
    assert.equal(r.code, 2);
    assert.doesNotMatch(r.message, /blocker/);
  }
  const last = await edit();
  assert.equal(last.code, 2);
  assert.match(last.message, /blocker/);
  assert.match(last.message, /chief-of-staff/);
  assert.match(last.message, /test-driven-development/);
  assert.equal((await edit()).code, 0);
  assert.equal((await edit()).code, 0);
  assert.equal(JSON.parse(await readFile(w.stateFile, "utf8")).blocks["test-driven-development"], MAX_BLOCKS);
  assert.match(await readLog(w.logFile), /letting .* through/);
});

test("the count is per session and per missing set", async (t) => {
  const w = await world(t);
  const path = await w.transcript(backendBase(skill("caveman")));
  const edit = (session_id) => gate(w.pre(path, "Edit", { file_path: `${w.root}/a.ts` }, { session_id }), w.deps);
  for (let i = 0; i < MAX_BLOCKS; i++) assert.equal((await edit("a")).code, 2);
  assert.equal((await edit("a")).code, 0);
  assert.equal((await edit("b")).code, 2, "another session starts at zero");
  const stop = await gate(w.input("Stop", path, { session_id: "a" }), w.deps);
  assert.equal(stop.code, 2, "a different missing set (the full list) has its own count");
});

test("a gate bug never stops the room: any problem lets the session through and is logged", async (t) => {
  const w = await world(t);
  const good = await w.transcript(backendBase());
  const cases = [
    ["a missing transcript", w.input("Stop", join(w.dir, "nope.jsonl"))],
    ["no transcript path", { session_id: "x", hook_event_name: "Stop" }],
    ["no input at all", null],
  ];
  for (const [what, input] of cases) assert.equal((await gate(input, w.deps)).code, 0, what);
  // a seat file that is not JSON
  await writeFile(join(w.root, ".room/seats/prod-backend.json"), "{not json");
  assert.equal((await gate(w.input("Stop", good), w.deps)).code, 0);
  // a seat with no file at all
  const ghost = await w.transcript(userLine(seatOpening("ghost-seat")));
  assert.equal((await gate(w.input("Stop", ghost), w.deps)).code, 0);
  const log = await readLog(w.logFile);
  assert.match(log, /nope\.jsonl/);
  assert.match(log, /prod-backend/);
});

test("a call made inside a sub-agent is not gated", async (t) => {
  const w = await world(t);
  const path = await w.transcript(backendBase());
  assert.equal((await gate(w.pre(path, "Edit", { file_path: `${w.root}/a.ts` }, { agent_id: "a123", agent_type: "general-purpose" }), w.deps)).code, 0);
});

// ---- the command line, with the real seat files

function runHook(input, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const started = performance.now();
    child.on("close", (code) => resolve({ code, stderr, stdout, ms: performance.now() - started }));
    child.stdin.end(typeof input === "string" ? input : JSON.stringify(input));
  });
}

test("from the command line: a builder missing test-driven-development exits 2 with the message on stderr", async (t) => {
  const w = await world(t);
  const path = await w.transcript(userLine(seatOpening("prod-backend", "t23")), skill("caveman"));
  const r = await runHook(w.pre(path, "Edit", { file_path: `${REAL_ROOT}/packages/db/src/a.ts` }), { TMPDIR: w.tmp });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /test-driven-development/);
  assert.match(r.stderr, /Skill tool now/);
  assert.equal(r.stdout, "");
});

test("from the command line: a builder that did its skills, and the user's session, exit 0", async (t) => {
  const w = await world(t);
  const good = await w.transcript(userLine(seatOpening("prod-backend", "t23")), skill("caveman"), skill("test-driven-development"));
  assert.equal((await runHook(w.pre(good, "Edit", { file_path: `${REAL_ROOT}/packages/db/src/a.ts` }), { TMPDIR: w.tmp })).code, 0);
  const owner = await w.transcript(userLine("<command-name>/room-start</command-name>"));
  const r = await runHook(w.input("Stop", owner), { TMPDIR: w.tmp });
  assert.equal(r.code, 0);
  assert.equal(r.stderr, "");
});

test("from the command line: bad input exits 0 and is logged", async (t) => {
  const w = await world(t);
  for (const bad of ["", "not json", "[1,2]", "null"]) assert.equal((await runHook(bad, { TMPDIR: w.tmp })).code, 0, JSON.stringify(bad));
  assert.match(await readLog(w.logFile), /./);
});

test("from the command line: a 5 MB transcript is checked quickly", async (t) => {
  const w = await world(t);
  const path = await w.transcript(userLine(seatOpening("prod-backend", "t23")), filler(5 * 1024 * 1024), skill("caveman"), skill("test-driven-development"));
  await runHook(w.pre(path, "Edit", { file_path: `${REAL_ROOT}/a.ts` }), { TMPDIR: w.tmp }); // warm the disk cache
  const r = await runHook(w.pre(path, "Edit", { file_path: `${REAL_ROOT}/a.ts` }), { TMPDIR: w.tmp });
  assert.equal(r.code, 0);
  t.diagnostic(`5 MB transcript: ${Math.round(r.ms)} ms including node start-up`);
  assert.ok(r.ms < 1000, `took ${Math.round(r.ms)} ms`);
});
