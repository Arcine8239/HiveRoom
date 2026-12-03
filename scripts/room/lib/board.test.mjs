// node --test scripts/room/lib/board.test.mjs
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { COLLECTIONS, KINDS, MODELS, SCHEMAS, formatMessage, parseMessage, validateDoc } from "./board.mjs";

const MSG = { task: "t17", from: "be1", to: "test", kind: "handoff", status: "ready", files: ["a.ts", "b.ts"], blockers: [], next: "verify" };

test("the constants are the spec's lists", () => {
  assert.deepEqual(COLLECTIONS, ["tasks", "messages", "sessions", "agents", "events", "findings", "costs", "locks"]);
  assert.deepEqual(MODELS, ["deep", "standard", "light", "human"]);
  assert.deepEqual(KINDS, ["handoff", "question", "reply", "report", "blocker", "wrap-up", "request", "decision", "nudge"]);
});

test("formatMessage writes the fixed seven-field line", () => {
  assert.equal(formatMessage(MSG), "t17 | be1 → test | handoff | ready | a.ts, b.ts | - | verify");
});

test("formatMessage writes - for empty lists and a missing next", () => {
  assert.equal(
    formatMessage({ task: "t1", from: "a", to: "b", kind: "report", status: "done", files: [], blockers: [] }),
    "t1 | a → b | report | done | - | - | -",
  );
  assert.equal(
    formatMessage({ ...MSG, blockers: ["db down", "no key"], next: "" }),
    "t17 | be1 → test | handoff | ready | a.ts, b.ts | db down, no key | -",
  );
});

test("a wrap-up message round-trips, and a validated messages document accepts the kind", () => {
  const wrap = { task: "room", from: "orchestrator", to: "planner", kind: "wrap-up", status: "finish", files: [], blockers: [], next: "stamp 2026-10-21-0830" };
  const line = formatMessage(wrap);
  assert.equal(line, "room | orchestrator → planner | wrap-up | finish | - | - | stamp 2026-10-21-0830");
  assert.deepEqual(parseMessage(line), wrap);
  assert.deepEqual(validateDoc("messages", { task: "room", from: "orchestrator", to: "planner", kind: "wrap-up", body: line }), []);
});

test("formatMessage keeps a message on one line", () => {
  const line = formatMessage({ ...MSG, next: "verify\nthen ship" });
  assert.ok(!line.includes("\n"));
  assert.ok(line.endsWith("| verify then ship"));
});

test("parseMessage round-trips formatMessage", () => {
  assert.deepEqual(parseMessage(formatMessage(MSG)), MSG);
  const bare = { task: "t1", from: "a", to: "b", kind: "blocker", status: "stuck", files: [], blockers: ["x"], next: "-" };
  assert.deepEqual(parseMessage(formatMessage(bare)), bare);
});

test("parseMessage keeps a pipe inside the last field", () => {
  const msg = parseMessage("t1 | a → b | question | open | - | - | which one | or this one");
  assert.equal(msg.next, "which one | or this one");
});

test("parseMessage returns null for anything that is not a message line", () => {
  assert.equal(parseMessage("just some prose"), null);
  assert.equal(parseMessage("t1 | a → b | handoff | ready | - | -"), null, "six fields");
  assert.equal(parseMessage("t1 | a to b | handoff | ready | - | - | go"), null, "no arrow");
  assert.equal(parseMessage("t1 | a → b | gossip | ready | - | - | go"), null, "unknown kind");
  assert.equal(parseMessage(""), null);
  assert.equal(parseMessage(undefined), null);
});

test("validateDoc: a model outside the list is named with the allowed ones", () => {
  const problems = validateDoc("agents", { id: "x", model: "gpt" });
  assert.ok(problems.includes("model must be one of deep, standard, light, human"), problems.join("; "));
  for (const f of ["seat", "session", "state", "activity"]) assert.ok(problems.includes(`${f} is required`), `${f} is required`);
});

test("validateDoc: a lock with null fields (or fields left out) is valid", () => {
  assert.deepEqual(validateDoc("locks", { holder: null, since: null }), []);
  assert.deepEqual(validateDoc("locks", { holder: null, since: null, branch: null }), []);
  assert.deepEqual(validateDoc("locks", { holder: "integrator", since: "2026-10-20T03:00:00Z", branch: "room/t17-x" }), []);
});

const GOOD = {
  tasks: { id: "t17", title: "Add map-read", seat: "be1", status: "building", branch: "room/t17-map", plan: "docs/x.md", userApproved: false, lane: "full" },
  messages: { task: "t17", from: "be1", to: "test", kind: "handoff", rufloTask: "rf-17", body: "t17 | be1 → test | handoff | ready | - | - | verify" },
  sessions: { id: "s1", seat: "be1", task: "t17", agents: ["a1"], started: "2026-10-20T03:00:00Z", state: "running" },
  agents: { id: "a1", seat: "be1", model: "standard", session: "s1", state: "working", activity: "reading" },
  events: { agent: "a1", kind: "map_read", detail: { scope: "a.ts" }, at: "2026-10-20T03:00:00Z" },
  findings: { task: "t17", source: "verification", severity: "high", status: "open" },
  costs: { session: "s1", tokens: 1000, estCostUsd: 0.12, date: "2026-10-20" },
  locks: { holder: null, since: null, branch: null },
};

test("validateDoc: a good document of every collection is valid", () => {
  for (const c of COLLECTIONS) assert.deepEqual(validateDoc(c, GOOD[c]), [], c);
});

test("validateDoc: each missing field is reported, but false, 0 and empty lists are not missing", () => {
  assert.deepEqual(validateDoc("tasks", {}), ["id", "title", "seat", "status", "branch", "plan", "userApproved", "lane"].map((f) => `${f} is required`));
  assert.deepEqual(validateDoc("tasks", { ...GOOD.tasks, userApproved: false }), []);
  assert.deepEqual(validateDoc("costs", { ...GOOD.costs, tokens: 0, estCostUsd: 0 }), []);
  assert.deepEqual(validateDoc("sessions", { ...GOOD.sessions, agents: [] }), []);
  assert.deepEqual(validateDoc("tasks", { ...GOOD.tasks, plan: null }), ["plan is required"]);
});

test("validateDoc: the choice fields name their allowed values", () => {
  assert.deepEqual(validateDoc("tasks", { ...GOOD.tasks, lane: "slow" }), ["lane must be one of full, fast"]);
  assert.deepEqual(validateDoc("messages", { ...GOOD.messages, kind: "gossip" }), ["kind must be one of handoff, question, reply, report, blocker, wrap-up, request, decision, nudge"]);
  assert.deepEqual(validateDoc("events", { ...GOOD.events, kind: "tick" }), ["kind must be one of map_read, file_read, message, state, deploy, skill, ruflo"]);
  assert.deepEqual(validateDoc("findings", { ...GOOD.findings, source: "guess" }), ["source must be one of verification, lab"]);
});

test("validateDoc: a missing choice field says required, not must-be-one-of", () => {
  assert.deepEqual(validateDoc("agents", { ...GOOD.agents, model: undefined }), ["model is required"]);
});

test("validateDoc: an unknown collection and a non-object document are one problem each", () => {
  assert.deepEqual(validateDoc("widgets", {}), ["unknown collection widgets"]);
  assert.deepEqual(validateDoc("tasks", null), ["document must be an object"]);
  assert.deepEqual(validateDoc("tasks", [1]), ["document must be an object"]);
  assert.deepEqual(validateDoc("tasks", "x"), ["document must be an object"]);
});

test("SCHEMAS.tasks lists the two fields the orchestrator adds as optional, and a task with them is valid (final review M1)", () => {
  assert.deepEqual(SCHEMAS.tasks.optional, ["request", "userWords", "rufloTask", "playbook"]);
  assert.deepEqual(validateDoc("tasks", { ...GOOD.tasks, request: "Ask: fix the typo", userWords: "fix teh typo" }), []);
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    for (const f of schema.optional ?? []) assert.ok(!schema.required.includes(f), `${name}.${f} is both required and optional`);
  }
});

test("an agents row may name its lead (`parent`) and its role (`name`), and is valid with or without them", () => {
  assert.deepEqual(SCHEMAS.agents.optional, ["parent", "name", "task"]);
  const row = { id: "sub-1", seat: "prod-backend", model: "standard", session: "backend-1", state: "working", activity: "Writing the migration." };
  assert.deepEqual(validateDoc("agents", row), []);
  assert.deepEqual(validateDoc("agents", { ...row, parent: "be1", name: "Migration writer", state: "done" }), []);
});

test("a handoff or a report must name its Ruflo task; other kinds need not", () => {
  const m = { task: "t1", from: "a", to: "b", body: "x" };
  assert.ok(validateDoc("messages", { ...m, kind: "handoff" }).some((p) => /rufloTask/.test(p)));
  assert.ok(validateDoc("messages", { ...m, kind: "report" }).some((p) => /rufloTask/.test(p)));
  assert.deepEqual(validateDoc("messages", { ...m, kind: "handoff", rufloTask: "rf-1" }), []);
  assert.deepEqual(validateDoc("messages", { ...m, kind: "question" }), []);
});
