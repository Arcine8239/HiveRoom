// Agent room: what the board holds (spec §4.1, plan Task 7). The collection names, the allowed values, a shallow check of one document
// before it is written (`validateDoc`), and the fixed one-line message format (`formatMessage` / `parseMessage`):
//
//   task | from → to | kind | status | files touched | blockers | next
//
// Plain Node 22, no dependencies.
import { EVENT_KINDS } from "./events.mjs";

export const COLLECTIONS = ["tasks", "messages", "sessions", "agents", "events", "findings", "costs", "locks"];
export const MODELS = ["deep", "standard", "light", "human"];
// `wrap-up` is the orchestrator's call to close the room (.room/rules.md, "Wrapping up"); the other five are the everyday kinds.
/** Message kinds that must carry a Ruflo task id. */
export const RUFLO_KINDS = ["handoff", "report"];
// `request` asks another seat for work (the planner asking for research); `decision` is the orchestrator's ruling (and carries a gate waiver);
// `nudge` is the chief of staff telling a session what its audit found.
export const KINDS = ["handoff", "question", "reply", "report", "blocker", "wrap-up", "request", "decision", "nudge"];

/** Per collection: the fields a document must have, the fields that must be one of a fixed list, and (where a seat writes more than the
 * required fields) the extra fields that may be there. The Room View's build copies these into the page, so the page skips exactly the
 * documents `validateDoc` would refuse. */
export const SCHEMAS = {
  // The orchestrator adds `request` and `userWords` when it writes a task. `rufloTask` is the Ruflo task id; a task past `queued` needs one (checked by `room check`).
  tasks: { required: ["id", "title", "seat", "status", "branch", "plan", "userApproved", "lane"], optional: ["request", "userWords", "rufloTask", "playbook"], oneOf: { lane: ["full", "fast"] } },
  messages: { required: ["task", "from", "to", "kind", "body"], optional: ["rufloTask", "files", "at", "ack", "stage", "evidence", "waive"], oneOf: { kind: KINDS } },
  sessions: { required: ["id", "seat", "task", "agents", "started", "state"], oneOf: {} },
  // A lead's subagent row names its lead in `parent` and its role in `name`. `state` is working, waiting, resting or done (closed also ends it)
  // but is not listed here: the Room View reads this schema, and a row with an odd state must still show as unknown, not vanish.
  agents: { required: ["id", "seat", "model", "session", "state", "activity"], optional: ["parent", "name", "task"], oneOf: { model: MODELS } },
  events: { required: ["agent", "kind", "detail", "at"], oneOf: { kind: EVENT_KINDS } },
  findings: { required: ["task", "source", "severity", "status"], oneOf: { source: ["verification", "lab"] } },
  costs: { required: ["session", "tokens", "estCostUsd", "date"], oneOf: {} },
  // holder, since and branch are null while the lock is free, so none of them is ever "missing".
  locks: { required: [], oneOf: {} },
};

/** The problems with `doc` as a document of `collection`, in words. An empty list means it can be written. */
export function validateDoc(collection, doc) {
  const schema = Object.hasOwn(SCHEMAS, collection) ? SCHEMAS[collection] : null;
  if (!schema) return [`unknown collection ${collection}`];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return ["document must be an object"];
  const problems = [];
  const missing = (f) => doc[f] === undefined || doc[f] === null;
  for (const f of schema.required) if (missing(f)) problems.push(`${f} is required`);
  for (const [f, allowed] of Object.entries(schema.oneOf)) {
    if (!missing(f) && !allowed.includes(doc[f])) problems.push(`${f} must be one of ${allowed.join(", ")}`);
  }
  // Ruflo always: a handoff or a report must name the Ruflo task it belongs to.
  if (collection === "messages" && RUFLO_KINDS.includes(doc.kind) && !String(doc.rufloTask ?? "").trim()) problems.push(`a ${doc.kind} needs a rufloTask (the Ruflo task id)`);
  return problems;
}

/** A field on one line: no line breaks, no stray spaces. Empty becomes "-". */
const field = (v) => String(v ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim() || "-";
const list = (v) => (Array.isArray(v) ? v : [v]).map(field).filter((x) => x !== "-").join(", ") || "-";

/** The board message line: `t17 | be1 → test | handoff | ready | a.ts, b.ts | - | verify`. */
export function formatMessage({ task, from, to, kind, status, files, blockers, next }) {
  return [field(task), `${field(from)} → ${field(to)}`, field(kind), field(status), list(files), list(blockers), field(next)].join(" | ");
}

const toList = (s) => (s === "-" ? [] : s.split(", "));

/** The message in a line written by `formatMessage`, or null if the line is not one. A " | " inside the last field is kept. */
export function parseMessage(line) {
  if (typeof line !== "string") return null;
  const parts = line.trim().split(" | ");
  if (parts.length < 7) return null;
  const [task, route, kind, status, files, blockers] = parts;
  const ends = route.split(" → ");
  if (ends.length !== 2 || !ends[0] || !ends[1]) return null;
  if (!KINDS.includes(kind)) return null;
  return { task, from: ends[0], to: ends[1], kind, status, files: toList(files), blockers: toList(blockers), next: parts.slice(6).join(" | ") };
}
