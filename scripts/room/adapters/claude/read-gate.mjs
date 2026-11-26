#!/usr/bin/env node
// Claude Code adapter: the Graphify-only read gate. A PreToolUse hook (wired in .claude/settings.json) for Read, Grep, Glob and Bash.
// A room seat session (its first message opens "You are the <seat> seat") may open a code file only after `room read` named it
// (lib/readguard.mjs holds the rule and the ledger, so every platform gets the same answer: other platforms call `room guard read <file>`).
// Not gated: the user's own session, non-room sessions, files that are not code (docs, notes, skills, config). Fails open on any error,
// logging to ${TMPDIR:-/tmp}/room-read-gate.log, because a gate bug must never stop the room. Exit 2 + stderr blocks the call.
// Sub-agents ARE gated (the hook input has agent_id): they were the main way round the old advice-only rule.
import { appendFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkBash, checkRead, isCodePath, readLedger, rel } from "../../lib/readguard.mjs";
import { SEAT_OPENING } from "../../lib/skills.mjs";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const allow = { code: 0 };

async function firstUserText(path) {
  const text = await readFile(path, "utf8");
  for (const line of text.split("\n")) {
    if (!line.includes('"type":"user"')) continue;
    try {
      const o = JSON.parse(line);
      const c = o?.message?.content;
      const t = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text).join("\n") : "";
      if (o.type === "user" && o.isMeta !== true && t.trim() && !(Array.isArray(c) && c.some((b) => b?.type === "tool_result"))) return t;
    } catch {
      // skip
    }
  }
  return null;
}

export async function readGate(input, deps = {}) {
  try {
    if (!input || typeof input !== "object") return allow;
    if (input.hook_event_name !== "PreToolUse") return allow;
    const tool = input.tool_name;
    if (!["Read", "Grep", "Glob", "Bash"].includes(tool)) return allow;
    if (typeof input.transcript_path !== "string" || !input.transcript_path) return allow;
    const first = await firstUserText(input.transcript_path);
    if (!first || !SEAT_OPENING.test(first)) return allow;
    const root = deps.root ?? ROOT;
    const cwd = input.cwd ?? root;
    const ledger = readLedger(root);
    const ti = input.tool_input ?? {};
    let res = { ok: true };
    if (tool === "Read") res = checkRead(ti.file_path, { root, cwd, ledger });
    else if (tool === "Bash") res = checkBash(ti.command, { root, cwd, ledger });
    else {
      const target = ti.path ?? cwd;
      const r = rel(target, root, cwd);
      if (r === null) {
        // the checkout itself (or outside it): a search of the whole repo is exactly what Graphify replaces
        const whole = (cwd === root || target === root || !ti.path) && tool === "Grep";
        res = whole ? { ok: false, reason: "Graphify only: a search over the whole repo. Use `room read <path-or-question>` to find code." } : { ok: true };
      } else if (isCodePath(r)) res = checkRead(target, { root, cwd, ledger });
    }
    return res.ok ? allow : { code: 2, message: `Read gate: ${res.reason}` };
  } catch (e) {
    try {
      await appendFile(join(deps.tmpDir ?? tmpdir(), "room-read-gate.log"), `${new Date().toISOString()} error: ${String(e?.message ?? e).split("\n")[0]}\n`);
    } catch {
      // nowhere to log
    }
    return allow;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  let result = allow;
  try {
    result = await readGate(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    // not JSON: let it through
  }
  if (result.message) process.stderr.write(`${result.message}\n`);
  process.exitCode = result.code;
}
