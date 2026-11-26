import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { jsonl, seatOpening, userLine } from "../../fixtures/transcript-builder.mjs";
import { appendLedger } from "../../lib/readguard.mjs";
import { readGate } from "./read-gate.mjs";

const dirs = [];
const mk = () => { const d = mkdtempSync(join(tmpdir(), "rg-")); dirs.push(d); return d; };
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function setup(first) {
  const root = mk();
  mkdirSync(join(root, "src"));
  const t = join(root, "t.jsonl");
  writeFileSync(t, jsonl(userLine(first)));
  const input = (tool_name, tool_input, extra = {}) => ({ hook_event_name: "PreToolUse", transcript_path: t, cwd: root, tool_name, tool_input, ...extra });
  return { root, input, deps: { root, tmpDir: root } };
}

test("a seat session may not Read, Grep or cat code that room read has not named; sub-agents too", async () => {
  const w = setup(seatOpening("prod-backend", "t1"));
  assert.equal((await readGate(w.input("Read", { file_path: `${w.root}/src/a.ts` }), w.deps)).code, 2);
  assert.equal((await readGate(w.input("Read", { file_path: `${w.root}/src/a.ts` }, { agent_id: "sub1" }), w.deps)).code, 2);
  assert.equal((await readGate(w.input("Grep", { pattern: "x" }), w.deps)).code, 2);
  assert.equal((await readGate(w.input("Bash", { command: "cat src/a.ts" }), w.deps)).code, 2);
  assert.equal((await readGate(w.input("Read", { file_path: `${w.root}/README.md` }), w.deps)).code, 0);
  appendLedger(w.root, [{ agent: "be1", path: "src/a.ts", at: "now" }]);
  assert.equal((await readGate(w.input("Read", { file_path: `${w.root}/src/a.ts` }), w.deps)).code, 0);
});

test("the user's own session and non-room sessions are never gated; errors fail open", async () => {
  const w = setup("hello, please look at the code");
  assert.equal((await readGate(w.input("Read", { file_path: `${w.root}/src/a.ts` }), w.deps)).code, 0);
  assert.equal((await readGate({ hook_event_name: "PreToolUse", tool_name: "Read", transcript_path: "/nope" }, w.deps)).code, 0);
  assert.equal((await readGate(null, w.deps)).code, 0);
});
