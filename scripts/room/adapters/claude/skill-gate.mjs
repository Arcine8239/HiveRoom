#!/usr/bin/env node
// Agent room: the skill gate (t69). The Claude Code adapter (wired in .claude/settings.json; other platforms rely on `room check`) that checks a room session's own
// transcript and blocks when the seat has not used the skills its seat file requires. It exists because an audit of 14 room sessions
// found that most called one skill (caveman) and then none for hours: nothing checked.
//
// How it decides
//   1. The hook gets JSON on stdin: session_id, transcript_path, hook_event_name ("PreToolUse" or "Stop"), tool_name, tool_input.
//   2. The seat comes from the session's FIRST user message, which `seat.mjs session` opens with "You are the <seat> seat". No such
//      message (the user's own session, a non-room session, a sub-agent), or the orchestrator: exit 0, never touched.
//   3. The seat's required skills are `required` in .room/seats/<seat>.json (a fix session, marked in its first message,
//      also needs systematic-debugging); `requiredTools` lists Ruflo tools it must have called at least once.
//      "Used" = a Skill tool_use for the skill whose tool_result is not an error (plain and plugin-style names both count).
//
// When it checks
//   - PreToolUse Edit|Write|MultiEdit|NotebookEdit, for the prod-* seats and efficiency, when the file is code (inside the checkout, not
//     under docs/, not .md; a scratch file in /tmp is not code): caveman + test-driven-development (+ impeccable for prod-frontend on .tsx/.jsx/.css/.html; + systematic-debugging in a fix session).
//   - PreToolUse `room msg send` (a Bash call), when what is sent contains "| handoff |", "| report |" or
//     "| verdict": the seat's full list.
//   - Stop: the seat's full list.
//   A call made inside a sub-agent (the hook input has agent_id) is not gated: the lead's own transcript is what is checked, at its
//   hand-off and at Stop, and a sub-agent could not fix it.
//
// How it blocks: a short plain message on stderr and exit 2 (for PreToolUse the call is refused, for Stop the session carries on; exit 2
// plus stderr is the form every Claude Code version documents for both). It never loops: blocks are counted per session and per missing set
// in ${TMPDIR:-/tmp}/room-skill-gate-<session_id>.json; the second message tells the session to post a blocker to the chief of staff, and
// after two blocks for the same missing set it lets the session through.
//
// It fails open: any problem (bad JSON, no transcript, unreadable seat file) lets the session through (exit 0) and is appended to
// ${TMPDIR:-/tmp}/room-skill-gate.log. A gate bug must never stop the room.
//
// Plain Node 22, no dependencies. `gate(input, deps)` takes what it touches as `deps` ({ root, tmpDir }), for the tests.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EDIT_SKILLS, FIX_SKILL, UI_SKILL, missingFor, readTranscript, requiredFor } from "../../lib/skills.mjs";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const SEATS_DIR = ".room/seats";
export const MAX_BLOCKS = 5;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
// Handoffs are sent with `room msg send` (a Bash call). Messages typed through other tools (a board MCP wrapper) are matched too.
const MESSAGE_TOOLS = new Set(["Bash", "mcp__room__msg_send", "mcp__room__board_set"]);
const ROOM_SEND = /\broom(?:\.mjs)?\s+msg\s+send\b/;
const UI_FILE = /\.(tsx|jsx|css|html)$/i;
const DELIVERY = /\|\s*(?:handoff|report)\s*\||\|\s*verdict/i;

const tmpBase = (deps) => deps.tmpDir ?? process.env.TMPDIR ?? tmpdir();
const allow = { code: 0 };

async function logLine(deps, text) {
  try {
    const dir = tmpBase(deps);
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, "room-skill-gate.log"), `${new Date().toISOString()} ${text}\n`);
  } catch {
    // nowhere to log: nothing more to do
  }
}

/**
 * True when `file` is code a building seat is editing: inside the checkout (the gate's own, or the session's working folder, which is a
 * worktree inside it when an agent has its own), not markdown, and not under that checkout's docs/. A file outside the checkout, such as
 * a scratch file in /tmp that the prod manager writes the user's words to, is not code.
 */
function isCode(file, root, cwd) {
  if (typeof file !== "string" || !file) return false;
  if (/\.mdx?$/i.test(file)) return false;
  let inside = false;
  for (const base of [root, cwd]) {
    if (!base) continue;
    const rel = relative(resolve(base), resolve(base, file));
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) continue;
    inside = true;
    if (rel === "docs" || rel.startsWith("docs/") || rel.startsWith("docs\\")) return false;
  }
  return inside;
}

const editsCode = (seat) => seat.startsWith("prod-") || seat === "efficiency";

async function readState(path) {
  try {
    const s = JSON.parse(await readFile(path, "utf8"));
    return s && typeof s === "object" && s.blocks && typeof s.blocks === "object" ? s : { blocks: {} };
  } catch {
    return { blocks: {} };
  }
}

function blockMessage(missing, where, last) {
  const tools = missing.filter((m) => m.startsWith("mcp__"));
  const skills = missing.filter((m) => !m.startsWith("mcp__"));
  const parts = [];
  if (skills.length) parts.push(`Missing ${skills.length === 1 ? "skill" : "skills"} ${skills.join(", ")}. Call ${skills.length === 1 ? "it" : "each"} with the Skill tool now.`);
  if (tools.length) parts.push(`Missing Ruflo ${tools.length === 1 ? "call" : "calls"} ${tools.join(", ")}. Load ${tools.length === 1 ? "it" : "them"} (they are Ruflo tools: the MCP server, or npx ruflo@3.56.7 on the command line), then call ${tools.length === 1 ? "it" : "each"}.`);
  let text = `Skill gate (${where}): ${parts.join(" ")}`;
  if (last) text += " This is the last block: if a skill will not load, post a `blocker` to chief-of-staff naming it. The gate lets you through after this.";
  return text;
}

/**
 * Decide one hook call. Resolves { code: 0 } to let it through, or { code: 2, message } to block. Never rejects: any problem is logged
 * and lets the call through.
 */
export async function gate(input, deps = {}) {
  try {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("hook input is not an object");
    if (input.agent_id || input.agent_type) return allow;
    const event = input.hook_event_name;
    if (event !== "PreToolUse" && event !== "Stop") return allow;
    if (typeof input.transcript_path !== "string" || !input.transcript_path) throw new Error("hook input has no transcript_path");

    const root = deps.root ?? ROOT;
    const t = readTranscript(await readFile(input.transcript_path, "utf8"));
    if (!t.seat || t.seat === "orchestrator") return allow;

    let seatDoc;
    try {
      seatDoc = JSON.parse(await readFile(join(root, SEATS_DIR, `${t.seat}.json`), "utf8"));
    } catch (e) {
      throw new Error(`seat file for ${t.seat} could not be used (${String(e?.message ?? e).split("\n")[0]})`);
    }
    const full = requiredFor(seatDoc, { fix: t.fix });

    let need;
    let where;
    if (event === "Stop") {
      need = full;
      where = "before you stop";
    } else if (EDIT_TOOLS.has(input.tool_name)) {
      if (!editsCode(t.seat)) return allow;
      const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
      if (!isCode(file, root, input.cwd)) return allow;
      const skills = [...EDIT_SKILLS];
      if (t.fix) skills.push(FIX_SKILL);
      if (t.seat === "prod-frontend" && UI_FILE.test(file)) skills.push(UI_SKILL);
      need = { skills, tools: [] };
      where = "before editing code";
    } else if (MESSAGE_TOOLS.has(input.tool_name)) {
      let sent = "";
      try {
        sent = JSON.stringify(input.tool_input ?? {});
      } catch {
        return allow;
      }
      if (input.tool_name === "Bash" && !ROOM_SEND.test(String(input.tool_input?.command ?? ""))) return allow;
      if (!DELIVERY.test(sent) && !/--kind[ =]\\?"?(handoff|report|verdict)/i.test(sent)) return allow;
      need = full;
      where = "before you send a handoff, report or verdict";
    } else {
      return allow;
    }

    const missing = missingFor(need, t);
    if (!missing.length) return allow;

    const session = String(input.session_id ?? basename(input.transcript_path, ".jsonl") ?? "unknown").replace(/[^A-Za-z0-9_-]/g, "_") || "unknown";
    const dir = tmpBase(deps);
    const stateFile = join(dir, `room-skill-gate-${session}.json`);
    const state = await readState(stateFile);
    const key = [...missing].sort().join(",");
    const count = Number.isInteger(state.blocks[key]) ? state.blocks[key] : 0;
    if (count >= MAX_BLOCKS) {
      await logLine(deps, `${session} ${t.seat}: letting the session through after ${MAX_BLOCKS} blocks; still missing ${key}`);
      return allow;
    }
    state.blocks[key] = count + 1;
    await mkdir(dir, { recursive: true });
    await writeFile(stateFile, JSON.stringify(state));
    return { code: 2, message: blockMessage(missing, where, count + 1 >= MAX_BLOCKS) };
  } catch (e) {
    await logLine(deps, `error: ${String(e?.message ?? e).split("\n")[0]}`);
    return allow;
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result = allow;
  try {
    const text = await readStdin();
    let input;
    try {
      input = JSON.parse(text);
    } catch {
      throw new Error("hook input is not JSON");
    }
    result = await gate(input, {});
  } catch (e) {
    await logLine({}, `error: ${String(e?.message ?? e).split("\n")[0]}`);
  }
  if (result.message) process.stderr.write(`${result.message}\n`);
  process.exitCode = result.code;
}
