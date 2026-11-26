// Room watchdog (`room sweep` runs it). Pure check: the chief of staff reads the board and each session's status, writes one input file, runs this.
// node scripts/room/watchdog.mjs --input <file> [--state <file>]
// input: { now, orchestrator, messages, sessions, tasks, status: { <sessionId>: { status, since } }, pinged: [] }
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const CHASED = new Set(["handoff", "blocker", "question"]);
const DONE = new Set(["done", "merged", "closed", "blocked", "shipped"]);
export const MESSAGE_MIN = 20;
export const STALL_MIN = 45;

export function messageTime(m) {
  const at = m.data?.at && Date.parse(m.data.at);
  if (at) return at;
  const hit = /(\d{4}-\d\d-\d\dT\d\d)[:-](\d\d)(?::(\d\d))?/.exec(m.id);
  return hit ? Date.parse(`${hit[1]}:${hit[2]}:${hit[3] ?? "00"}Z`) : null;
}

export function evaluate({ now, orchestrator, messages = [], sessions = [], tasks = [], status = {}, pinged = [] }) {
  const t = Date.parse(now);
  const seen = new Set(pinged);
  const pings = [];
  const stalls = [];
  const idle = (id) => status[id]?.status === "idle";
  const sessionOf = (name) => sessions.find((s) => s.data.state === "running" && (s.data.seat === name || s.data.agents?.includes(name)));
  const orc = orchestrator ? [orchestrator] : [];

  for (const m of messages) {
    const { task, from, to, kind } = m.data;
    const at = messageTime(m);
    if (!CHASED.has(kind) || seen.has(m.id) || at === null || t - at < MESSAGE_MIN * 60000) continue;
    const answered = messages.some((r) => r.data.task === task && (messageTime(r) ?? 0) > at && (r.data.from === to || r.data.to === from));
    if (answered) continue;
    const rec = sessionOf(to);
    if (rec && !idle(rec.id)) continue;
    const targets = [...new Set([...(rec ? [rec.id] : []), ...orc])];
    const mins = Math.round((t - at) / 60000);
    pings.push({ messageId: m.id, to: targets, text: `watchdog: ${kind} ${m.id} (${from} → ${to}, task ${task}) unanswered ${mins} min, receiver idle. Read the board messages and act.` });
    seen.add(m.id);
  }

  for (const s of sessions) {
    const st = status[s.id];
    const task = s.data.task;
    const key = `stall:${s.id}:${task}`;
    if (s.data.state !== "running" || st?.status !== "idle" || !task || task === "-" || seen.has(key)) continue;
    const open = tasks.find((x) => x.id === task);
    if (!open || DONE.has(open.data.status)) continue;
    const since = Date.parse(st.since);
    if (!since || t - since < STALL_MIN * 60000) continue;
    const mins = Math.round((t - since) / 60000);
    stalls.push({ session: s.id, seat: s.data.seat, task, to: orc, text: `watchdog: ${s.data.seat} ${s.id} idle ${mins} min holding open task ${task}. Nudge it or restart it.` });
    seen.add(key);
  }
  return { pings, stalls, pinged: [...seen] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
  const state = arg("--state");
  const input = JSON.parse(readFileSync(arg("--input"), "utf8"));
  if (state && existsSync(state)) input.pinged = JSON.parse(readFileSync(state, "utf8"));
  const out = evaluate(input);
  if (state) writeFileSync(state, JSON.stringify(out.pinged));
  console.log(JSON.stringify(out, null, 2));
}
