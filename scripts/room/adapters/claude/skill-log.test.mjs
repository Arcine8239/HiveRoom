import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { plan } from "./skill-log.mjs";

test("a seat session's Skill call is recorded under the seat's lead agent; other sessions, sub-agents and unknown skills are left alone", () => {
  const root = mkdtempSync(join(tmpdir(), "skill-log-"));
  mkdirSync(join(root, "skills/caveman"), { recursive: true });
  writeFileSync(join(root, "skills/caveman/SKILL.md"), "x");
  mkdirSync(join(root, ".room/seats"), { recursive: true });
  writeFileSync(join(root, ".room/seats/prod-backend.json"), JSON.stringify({ agents: [{ id: "be1" }, { id: "be2" }] }));
  const line = (text) => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;
  writeFileSync(join(root, "seat.jsonl"), line("You are the prod-backend seat in the room."));
  writeFileSync(join(root, "user.jsonl"), line("please fix the bug"));
  const input = (over) => ({ tool_name: "Skill", tool_input: { skill: "superpowers:caveman" }, transcript_path: join(root, "seat.jsonl"), ...over });
  assert.deepEqual(plan(input({}), { root }), { name: "caveman", agent: "be1" });
  assert.equal(plan(input({ transcript_path: join(root, "user.jsonl") }), { root }), null);
  assert.equal(plan(input({ agent_id: "sub-1" }), { root }), null);
  assert.equal(plan(input({ tool_input: { skill: "nope" } }), { root }), null);
  assert.equal(plan(input({ tool_name: "Bash" }), { root }), null);
});
