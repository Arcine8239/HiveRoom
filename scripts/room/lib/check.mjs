// Agent room: `room check`, the enforcement that works on every platform (run in the pre-push hook for room/* branches and in CI).
//   1. Ruflo always: a task past `queued` has a rufloTask; every handoff/report has one.
//   2. Graphify only: the files a handoff says it touched were read through `room read` (a map_read or file_read event by the sender).
//   2b. The gate: a handoff or report from a seat carries the evidence `room msg send` recorded (skills, Ruflo, team, reads).
//   3. Mandatory tools (.room/tools.json, mode "mandatory") pass their `check` command.
// Plain Node 22, no dependencies. `runChecks` takes the store and what it needs, so tests can drive it.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadSeats, seatOf } from "./gate.mjs";
import { isCodePath } from "./readguard.mjs";

const RUFLO_KINDS = ["handoff", "report"];

function covered(file, events) {
  const dir = dirname(file);
  return events.some((e) => {
    const d = String(e.data?.detail ?? "");
    return d.includes(file) || (dir !== "." && d.includes(dir));
  });
}

export function runChecks(store, { root, branch, all = false, tools = true, runTool = defaultRunTool } = {}) {
  const problems = [];
  const tasks = store.list("tasks");
  const mine = new Set();
  for (const t of tasks) {
    if (!all && branch && t.data.branch !== branch) continue;
    mine.add(t.id);
    if (t.data.status && t.data.status !== "queued" && !String(t.data.rufloTask ?? "").trim()) {
      problems.push(`task ${t.id} is ${t.data.status} but has no rufloTask (Ruflo task id)`);
    }
  }
  // a delivery from a seat carries the proof the gate recorded when it let the message through; one without it did not go through `room msg send`
  const seats = root ? loadSeats(root) : {};
  const who = { seats, agents: store.list("agents", { sync: false }), sessions: store.list("sessions", { sync: false }) };
  const taskIds = new Set(tasks.map((t) => t.id));
  const events = store.list("events", { sync: false }).filter((e) => ["map_read", "file_read"].includes(e.data?.kind));
  for (const m of store.list("messages", { sync: false })) {
    if (!all && branch && !mine.has(m.data.task)) continue;
    if (!RUFLO_KINDS.includes(m.data.kind)) continue;
    if (!String(m.data.rufloTask ?? "").trim()) problems.push(`message ${m.id} (${m.data.kind}) has no rufloTask`);
    if (Object.keys(seats).length && taskIds.has(m.data.task) && seatOf(m.data.from, who) && seatOf(m.data.to, who) !== "archivist" && !/\| wrap-up \|/.test(m.data.body ?? "") && !m.data.evidence) {
      problems.push(`message ${m.id} (${m.data.kind} from ${m.data.from}) carries no gate evidence: it was not sent through \`room msg send\``);
    }
    const mineEvents = events.filter((e) => e.data.agent === m.data.from);
    for (const f of m.data.files ?? []) {
      if (!f || f === "-" || !isCodePath(f)) continue;
      if (!covered(f, mineEvents)) problems.push(`message ${m.id}: ${m.data.from} touched ${f} with no \`room read\` of it (Graphify only)`);
    }
  }
  if (tools && root) {
    const p = join(root, ".room/tools.json");
    if (existsSync(p)) {
      let list = [];
      try {
        list = JSON.parse(readFileSync(p, "utf8")).tools ?? [];
      } catch {
        problems.push(".room/tools.json is not valid JSON");
      }
      for (const t of list) {
        if (t.mode === "mandatory" && t.check && !runTool(t.check, root)) problems.push(`mandatory tool ${t.name} failed its check (${t.check})`);
      }
    }
  }
  return problems;
}

function defaultRunTool(cmd, cwd) {
  const r = spawnSync("sh", ["-c", cmd], { cwd, stdio: "ignore", timeout: 20000 });
  return r.status === 0;
}
