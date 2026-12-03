// node --test scripts/room/lib/skills.test.mjs
// The transcript reader the skill gate and the cost ledger share (t69).
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { call, filler, jsonl, seatOpening, skill, toolUseLine, userLine, assistantText, toolResultLine } from "../fixtures/transcript-builder.mjs";
import { FIX_MARKER, ledgerLine, missingFor, readTranscript, requiredFor, skillName } from "./skills.mjs";

test("skillName gives the plain name for plain, plugin-style and old room-- names", () => {
  assert.equal(skillName("caveman"), "caveman");
  assert.equal(skillName("superpowers:test-driven-development"), "test-driven-development");
  assert.equal(skillName("room--caveman"), "caveman");
  assert.equal(skillName("  caveman "), "caveman");
  assert.equal(skillName(undefined), "");
  assert.equal(skillName(42), "");
});

test("the seat comes from the first user message, and only from its opening words", () => {
  const t = readTranscript(jsonl(userLine(seatOpening("prod-backend", "t23")), assistantText("hi"), userLine("You are the planner seat.")));
  assert.equal(t.seat, "prod-backend");
  assert.equal(t.fix, false);
  assert.equal(readTranscript(jsonl(userLine(seatOpening("verification")))).seat, "verification");
});

test("an owner's or non-room session has no seat", () => {
  assert.equal(readTranscript(jsonl(userLine("<command-name>/room-start</command-name>"))).seat, null);
  assert.equal(readTranscript(jsonl(userLine("please fix the bug. You are the planner seat"))).seat, null);
  assert.equal(readTranscript(jsonl(userLine("# Room rules\n\nYou are the **planner** seat."))).seat, null, "a full seat prompt (a subagent's) is not a seat session");
  assert.equal(readTranscript("").seat, null);
  assert.equal(readTranscript("not json at all\n{broken").seat, null);
});

test("meta user lines and tool results are not the first user message; text blocks are read", () => {
  const meta = { ...userLine("<system-reminder>skills</system-reminder>"), isMeta: true };
  const blocks = { ...userLine(""), message: { role: "user", content: [{ type: "text", text: seatOpening("researcher") }] } };
  const t = readTranscript(jsonl(meta, toolResultLine("toolu_x", "You are the planner seat."), blocks));
  assert.equal(t.seat, "researcher");
});

test("a fix session says so in its first message", () => {
  const first = `${seatOpening("prod-backend", "t23")} ${FIX_MARKER}: also use systematic-debugging.`;
  assert.equal(readTranscript(jsonl(userLine(first))).fix, true);
  assert.equal(readTranscript(jsonl(userLine(seatOpening("prod-backend", "t23")), userLine("Fix session please"))).fix, false, "only the first message counts");
});

test("a skill is used when the Skill tool loaded it", () => {
  const t = readTranscript(jsonl(userLine(seatOpening("prod-backend")), skill("caveman"), skill("superpowers:test-driven-development"), skill("room--impeccable")));
  assert.deepEqual([...t.used].sort(), ["caveman", "impeccable", "test-driven-development"]);
});

test("a skill the harness refused does not count, by flag or by its words", () => {
  const refusedByFlag = skill("caveman", { ok: false });
  const id = "toolu_plain";
  const refusedByWords = [toolUseLine("Skill", { skill: "anti-sycophancy" }, id), toolResultLine(id, "Unknown skill: anti-sycophancy")];
  const noAnswerYet = [toolUseLine("Skill", { skill: "impeccable" })];
  const t = readTranscript(jsonl(userLine(seatOpening("brainstorm")), refusedByFlag, refusedByWords, noAnswerYet));
  assert.deepEqual([...t.used], []);
  const retry = readTranscript(jsonl(userLine(seatOpening("brainstorm")), refusedByFlag, skill("caveman")));
  assert.deepEqual([...retry.used], ["caveman"], "a later good call counts");
});

test("only real tool calls count: the words in a tool result or a note do not", () => {
  const fake = JSON.stringify(toolUseLine("Skill", { skill: "caveman" }));
  const t = readTranscript(
    jsonl(userLine(seatOpening("prod-info")), call("Bash", { command: "cat transcript.jsonl" }, fake), assistantText(`I will call {"type":"tool_use","name":"Skill","input":{"skill":"caveman"}}`)),
  );
  assert.deepEqual([...t.used], []);
});

test("a sub-agent's lines inside the transcript are not the session's", () => {
  const side = skill("caveman").map((l) => ({ ...l, isSidechain: true }));
  assert.deepEqual([...readTranscript(jsonl(userLine(seatOpening("prod-info")), side)).used], []);
});

test("Ruflo calls and map reads are counted by name", () => {
  const t = readTranscript(
    jsonl(
      userLine(seatOpening("planner")),
      call("mcp__claude-flow__swarm_init", {}, "ok"),
      call("mcp__claude-flow__task_create", {}, "ok"),
      call("mcp__claude-flow__task_create", {}, "ok"),
      call("Bash", { command: "node scripts/room/map-read.mjs --agent pl packages/db" }, "ok"),
      call("Bash", { command: "ls" }, "node scripts/room/map-read.mjs mentioned in output only"),
      call("ToolSearch", { query: "select:mcp__claude-flow__swarm_init" }, "mcp__claude-flow__swarm_init"),
    ),
  );
  assert.equal(t.tools.get("mcp__claude-flow__swarm_init"), 1);
  assert.equal(t.tools.get("mcp__claude-flow__task_create"), 2);
  assert.equal(t.rufloCalls, 3);
  assert.equal(t.mapReads, 1);
});

test("requiredFor adds systematic-debugging for a fix session and keeps the tool list apart", () => {
  const doc = { required: ["caveman", "test-driven-development"], requiredTools: ["mcp__claude-flow__swarm_init"] };
  assert.deepEqual(requiredFor(doc, { fix: false }), { skills: ["caveman", "test-driven-development"], tools: ["mcp__claude-flow__swarm_init"] });
  assert.deepEqual(requiredFor(doc, { fix: true }).skills, ["caveman", "test-driven-development", "systematic-debugging"]);
  assert.deepEqual(requiredFor({ required: ["systematic-debugging"] }, { fix: true }).skills, ["systematic-debugging"]);
  assert.deepEqual(requiredFor({}, { fix: false }), { skills: [], tools: [] });
  assert.deepEqual(requiredFor({ required: "caveman", requiredTools: [3] }, { fix: false }), { skills: [], tools: [] });
});

test("missingFor lists skills not used, then tools never called", () => {
  const t = readTranscript(jsonl(userLine(seatOpening("planner")), skill("caveman"), call("mcp__claude-flow__swarm_init", {}, "ok")));
  const need = { skills: ["caveman", "writing-plans"], tools: ["mcp__claude-flow__swarm_init", "mcp__claude-flow__task_create"] };
  assert.deepEqual(missingFor(need, t), ["writing-plans", "mcp__claude-flow__task_create"]);
  assert.deepEqual(missingFor({ skills: [], tools: [] }, t), []);
});

test("the ledger line has the fixed shape", () => {
  const t = readTranscript(jsonl(userLine(seatOpening("planner")), skill("caveman"), skill("writing-plans"), call("mcp__claude-flow__swarm_init", {}, "ok")));
  assert.equal(ledgerLine(t, ["x"]), "skills: used=[caveman,writing-plans] missing=[x] ruflo=1 map-reads=0");
  assert.equal(ledgerLine(readTranscript(""), []), "skills: used=[] missing=[] ruflo=0 map-reads=0");
});

test("a 5 MB transcript is read in well under a second", () => {
  const text = jsonl(userLine(seatOpening("prod-backend")), filler(5 * 1024 * 1024), skill("caveman"), skill("test-driven-development"));
  assert.ok(text.length > 5 * 1024 * 1024);
  const started = performance.now();
  const t = readTranscript(text);
  const took = performance.now() - started;
  assert.deepEqual([...t.used].sort(), ["caveman", "test-driven-development"]);
  assert.ok(took < 1000, `reading took ${Math.round(took)} ms`);
});
