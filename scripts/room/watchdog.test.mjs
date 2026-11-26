// node --test scripts/room/watchdog.test.mjs
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { evaluate, messageTime } from "./watchdog.mjs";

const ORC = "session_orc";
const NOW = "2026-11-11T10:00:00Z";
const min = (n) => new Date(Date.parse(NOW) - n * 60000).toISOString().replace(".000", "");
const msg = (id, data) => ({ id, data: { task: "t1", kind: "handoff", from: "prod-manager", to: "chief-of-staff", body: "x", ...data } });
const base = (over = {}) => ({
  now: NOW,
  orchestrator: ORC,
  messages: [],
  sessions: [
    { id: "session_cos", data: { seat: "chief-of-staff", state: "running", task: "-" } },
    { id: "session_pm", data: { seat: "prod-manager", state: "running", task: "t1" } },
  ],
  tasks: [{ id: "t1", data: { status: "building" } }],
  status: { session_cos: { status: "idle", since: min(60) }, session_pm: { status: "running" } },
  pinged: [],
  ...over,
});

test("messageTime reads data.at, then the id's time, with dashes or colons", () => {
  assert.equal(messageTime({ id: "a", data: { at: "2026-11-11T09:00:00Z" } }), Date.parse("2026-11-11T09:00:00Z"));
  assert.equal(messageTime({ id: "t1-x-2026-11-11T09:30:00Z", data: {} }), Date.parse("2026-11-11T09:30:00Z"));
  assert.equal(messageTime({ id: "t1-x-2026-11-11T09-30-r2", data: {} }), Date.parse("2026-11-11T09:30:00Z"));
  assert.equal(messageTime({ id: "nope", data: {} }), null);
});

test("unanswered handoff over 20 min to an idle receiver pings receiver and orchestrator", () => {
  const r = evaluate(base({ messages: [msg(`t1-pm-${min(30)}`, {})] }));
  assert.equal(r.pings.length, 1);
  assert.deepEqual(r.pings[0].to.sort(), [ORC, "session_cos"].sort());
  assert.deepEqual(r.pinged, [`t1-pm-${min(30)}`]);
});

test("a message already pinged is not pinged again", () => {
  const id = `t1-pm-${min(30)}`;
  assert.equal(evaluate(base({ messages: [msg(id, {})], pinged: [id] })).pings.length, 0);
});

test("a message under 20 min old is left alone", () => {
  assert.equal(evaluate(base({ messages: [msg(`t1-pm-${min(10)}`, {})] })).pings.length, 0);
});

test("a later reply from the receiver on the same task clears it", () => {
  const m = [msg(`t1-pm-${min(30)}`, {}), msg(`t1-cos-${min(20)}`, { kind: "reply", from: "chief-of-staff", to: "prod-manager" })];
  assert.equal(evaluate(base({ messages: m })).pings.length, 0);
});

test("a running receiver is not pinged", () => {
  const s = { session_cos: { status: "running" }, session_pm: { status: "running" } };
  assert.equal(evaluate(base({ messages: [msg(`t1-pm-${min(30)}`, {})], status: s })).pings.length, 0);
});

test("reports and wrap-ups are not chased; blockers and questions are", () => {
  const m = [msg(`t1-a-${min(30)}`, { kind: "report" }), msg(`t1-b-${min(31)}`, { kind: "blocker" }), msg(`t1-c-${min(32)}`, { kind: "question" })];
  assert.equal(evaluate(base({ messages: m })).pings.length, 2);
});

test("receiver with no session: orchestrator alone is pinged", () => {
  const r = evaluate(base({ messages: [msg(`t1-pm-${min(30)}`, { to: "ghost" })] }));
  assert.deepEqual(r.pings[0].to, [ORC]);
});

test("running session idle over 45 min holding an open task is flagged once", () => {
  const s = { session_cos: { status: "idle", since: min(60) }, session_pm: { status: "idle", since: min(50) } };
  const r = evaluate(base({ status: s }));
  assert.equal(r.stalls.length, 1);
  assert.equal(r.stalls[0].session, "session_pm");
  assert.deepEqual(r.stalls[0].to, [ORC]);
  assert.equal(evaluate(base({ status: s, pinged: r.pinged })).stalls.length, 0);
});

test("idle session whose task is done or has none is not flagged", () => {
  const s = { session_cos: { status: "idle", since: min(90) }, session_pm: { status: "idle", since: min(90) } };
  assert.equal(evaluate(base({ status: s, tasks: [{ id: "t1", data: { status: "merged" } }] })).stalls.length, 0);
});
