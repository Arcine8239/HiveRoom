// Agent room: the transcript reader behind the skill gate (scripts/room/hooks/skill-gate.mjs) and the cost ledger's `skills:` line
// (scripts/room/cost.mjs) (t69). One place decides what "used a skill" means, so the two can never disagree.
//
// A session transcript is JSONL, one object per line (shape checked against a real room transcript on 27 Oct 2026):
//   - a user turn:  {type:"user", message:{role:"user", content: <text or blocks>}}
//   - a tool call:  {type:"assistant", message:{content:[{type:"tool_use", id, name, input}]}}
//   - its answer:   {type:"user", message:{content:[{type:"tool_result", tool_use_id, content, is_error?}]}, toolUseResult?:{success}}
// A skill is USED when the session made a Skill tool_use for it and the matching tool_result is not an error. The session's seat comes
// from its FIRST user message, which `seat.mjs session` opens with "You are the <seat> seat" (a fix session adds "Fix session"). Anything
// else (the user's own session, a non-room session, a sub-agent) has no seat and is never gated.
//
// The reader reads the text once and parses only the few lines that can matter (a quick substring test first), so a 5 MB transcript
// takes a few milliseconds. Lines marked as a sub-agent's (isSidechain) are not the session's own and are skipped.
// Plain Node 22, no dependencies.

/** The opening words `seat.mjs session` gives every seat session. */
export const SEAT_OPENING = /^\s*You are the ([a-z][a-z0-9-]*) seat\b/;
/** The words a fix session adds to its first message (`seat.mjs session --fix`). */
export const FIX_MARKER = "Fix session";
const FIX_RE = /\bfix session\b/i;
/** The names of Ruflo's tools all start with this. */
export const RUFLO_PREFIX = "mcp__claude-flow__";
/** What the gate asks for before a building seat edits code; the UI skill is added for front-end files, the fix skill in a fix session. */
export const EDIT_SKILLS = ["caveman", "test-driven-development"];
export const UI_SKILL = "impeccable";
export const FIX_SKILL = "systematic-debugging";
const OLD_LINK_PREFIX = "room--";

/** The plain skill name: "superpowers:tdd" (plugin-style) and "room--tdd" (the old link name) both give "tdd". "" for anything else. */
export function skillName(raw) {
  if (typeof raw !== "string") return "";
  let name = raw.trim();
  name = name.slice(name.lastIndexOf(":") + 1);
  if (name.startsWith(OLD_LINK_PREFIX)) name = name.slice(OLD_LINK_PREFIX.length);
  return name;
}

const parse = (line) => {
  try {
    const o = JSON.parse(line);
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
};

/** The text of a user line, or null when it is a tool result, empty or not a user line. */
function userText(o) {
  const c = o?.message?.content;
  if (typeof c === "string") return c.trim() ? c : null;
  if (!Array.isArray(c)) return null;
  if (c.some((b) => b?.type === "tool_result")) return null;
  const text = c.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
  return text.trim() ? text : null;
}

/** The blocks of a given type from a line's message content. */
const blocks = (o, type) => (Array.isArray(o?.message?.content) ? o.message.content.filter((b) => b?.type === type) : []);

/** Whether a tool_result block means the call worked. */
function resultOk(block, line) {
  if (block.is_error === true) return false;
  if (line?.toolUseResult?.success === false) return false;
  const c = block.content;
  const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (typeof x?.text === "string" ? x.text : "")).join("\n") : "";
  return !/^\s*(Unknown skill|Error)\b/i.test(text);
}

/**
 * What a session transcript (its JSONL text) shows:
 *   firstUser   the text of the first user message (null if none)
 *   seat        the seat named in its opening words (null for the user's own or a non-room session)
 *   fix         true for a fix session
 *   used        Set of plain skill names the Skill tool loaded without an error
 *   tools       Map of Ruflo tool name -> number of calls
 *   rufloCalls  the number of Ruflo calls
 *   mapReads    the number of Bash calls that ran map-read.mjs
 * Lines that are not JSON are skipped.
 */
export function readTranscript(text) {
  const out = { firstUser: null, seat: null, fix: false, used: new Set(), tools: new Map(), rufloCalls: 0, mapReads: 0 };
  if (typeof text !== "string" || !text) return out;
  const pending = new Map(); // tool_use id -> plain skill name
  for (const line of text.split("\n")) {
    if (line.length < 2) continue;

    if (out.firstUser === null && line.includes('"type":"user"')) {
      const o = parse(line);
      if (o?.type === "user" && o.isMeta !== true) {
        const first = userText(o);
        if (first !== null) {
          out.firstUser = first;
          out.seat = first.match(SEAT_OPENING)?.[1] ?? null;
          out.fix = out.seat !== null && FIX_RE.test(first);
        }
      }
    }

    if (line.includes('"name":"Skill"')) {
      const o = parse(line);
      if (o?.type === "assistant" && o.isSidechain !== true) {
        for (const b of blocks(o, "tool_use")) if (b.name === "Skill" && typeof b.id === "string") pending.set(b.id, skillName(b.input?.skill));
      }
    }

    if (line.includes(`"name":"${RUFLO_PREFIX}`)) {
      const o = parse(line);
      if (o?.type === "assistant" && o.isSidechain !== true) {
        for (const b of blocks(o, "tool_use")) {
          if (typeof b.name === "string" && b.name.startsWith(RUFLO_PREFIX)) {
            out.tools.set(b.name, (out.tools.get(b.name) ?? 0) + 1);
            out.rufloCalls++;
          }
        }
      }
    }

    // `room skill load <name>` and the `room ruflo` wrapper are the cross-platform way to do the same things; they count here too.
    if (line.includes('"name":"Bash"') && (line.includes("skill load") || line.includes("ruflo "))) {
      const o = parse(line);
      if (o?.type === "assistant" && o.isSidechain !== true) {
        for (const b of blocks(o, "tool_use")) {
          if (b.name !== "Bash") continue;
          const cmd = String(b.input?.command ?? "");
          for (const m of cmd.matchAll(/\broom(?:\.mjs)?\s+skill\s+load\s+([a-z0-9][a-z0-9-]*)/g)) out.used.add(m[1]);
          for (const [re, tool] of [[/\broom(?:\.mjs)?\s+ruflo\s+init\b/, "swarm_init"], [/\broom(?:\.mjs)?\s+ruflo\s+task\b/, "task_create"], [/\broom(?:\.mjs)?\s+ruflo\s+agent\b/, "agent_spawn"]]) {
            if (!re.test(cmd)) continue;
            out.tools.set(RUFLO_PREFIX + tool, (out.tools.get(RUFLO_PREFIX + tool) ?? 0) + 1);
            out.rufloCalls++;
          }
        }
      }
    }

    if (line.includes("map-read.mjs") && line.includes('"name":"Bash"')) {
      const o = parse(line);
      if (o?.type === "assistant" && o.isSidechain !== true) {
        for (const b of blocks(o, "tool_use")) if (b.name === "Bash" && String(b.input?.command ?? "").includes("map-read.mjs")) out.mapReads++;
      }
    }

    if (pending.size && line.includes('"tool_result"')) {
      for (const id of pending.keys()) {
        if (!line.includes(id)) continue;
        const o = parse(line);
        if (o?.type !== "user" || o.isSidechain === true) continue;
        for (const b of blocks(o, "tool_result")) {
          if (b.tool_use_id !== id) continue;
          if (resultOk(b, o) && pending.get(id)) out.used.add(pending.get(id));
          pending.delete(id);
        }
      }
    }
  }
  return out;
}

const names = (v) => (Array.isArray(v) ? v.filter((n) => typeof n === "string" && n) : []);

/**
 * What a seat must have done: { skills, tools }. `seatDoc` is the seat's JSON (`required` lists skills, `requiredTools` lists tool names
 * it must have called at least once). A fix session also needs systematic-debugging.
 */
export function requiredFor(seatDoc, { fix = false } = {}) {
  const skills = names(seatDoc?.required);
  if (fix && !skills.includes(FIX_SKILL)) skills.push(FIX_SKILL);
  return { skills, tools: names(seatDoc?.requiredTools) };
}

/** What `need` ({skills, tools}) asks for that the transcript summary does not show: skills not used first, then tools never called. */
export function missingFor(need, summary) {
  return [...need.skills.filter((s) => !summary.used.has(s)), ...need.tools.filter((t) => !(summary.tools.get(t) > 0))];
}

/** The ledger line: skills: used=[...] missing=[...] ruflo=<n> map-reads=<n> */
export function ledgerLine(summary, missing) {
  return `skills: used=[${[...summary.used].join(",")}] missing=[${missing.join(",")}] ruflo=${summary.rufloCalls} map-reads=${summary.mapReads}`;
}

/**
 * The ledger line for a transcript's text. `loadSeatDoc(seat)` resolves the seat's JSON (or null). A session with no seat (the user's
 * own, a non-room one) or the orchestrator has nothing required, so nothing is missing.
 */
export async function ledger(text, loadSeatDoc) {
  const t = readTranscript(text);
  let missing = [];
  if (t.seat && t.seat !== "orchestrator") {
    const doc = await loadSeatDoc(t.seat);
    if (doc) missing = missingFor(requiredFor(doc, { fix: t.fix }), t);
  }
  return ledgerLine(t, missing);
}
