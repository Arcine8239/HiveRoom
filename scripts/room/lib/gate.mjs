// Agent room: the gate. `room msg send` runs it before a handoff or a report is written, on every platform, so a seat cannot deliver
// work unless the board and this checkout hold PROOF that it worked the way its seat file says:
//   skills   every skill in the seat's `required` list was loaded (`room skill load <name>`, or the platform's own skill tool through its adapter)
//   ruflo    the Ruflo task id in the message is a real task in this checkout's Ruflo store; a team seat also has a swarm, agents and sub-tasks
//   team     a team seat has at least `gate.team` subagent rows on the board for this task (`room agent set ... --parent <you> --task <id>`)
//   reads    at least `gate.mapReads` code-map reads (`room read`), and `gate.impactReads` impact reads (`room read --impact`)
//   needs    the steps that must come first are on the board: research, ideas (brainstorm), critique (brainstorm), plan, playbook
//   route    the sender may message the receiver (.room/routes.json): the orchestrator hears only from the chief of staff, and so on
// The seat's numbers live in .room/seats/<seat>.json under "gate"; the same numbers are printed in the seat's prompt, so the words and
// the check cannot drift apart. Only the orchestrator can waive a gate for one task and one seat (`room gate waive`), and the waiver is
// a board record everyone can see. `audit` is the chief of staff's view of the same proof for every running session.
// A room with no .room/seats (a test world, a bare board) has no gates. Plain Node 22, no dependencies.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { hasTask, rufloState, rufloSummary } from "./ruflo.mjs";

export const GATED_KINDS = ["handoff", "report"];
/** What each seat's deliveries are called on the board; a brainstorm report must say which of its two jobs it is. */
export const DEFAULT_STAGE = { researcher: "research", planner: "plan", "prod-manager": "build", "prod-frontend": "build", "prod-backend": "build", "prod-info": "build", verification: "verdict", integrator: "merge", efficiency: "build" };
export const BRAINSTORM_STAGES = ["ideas", "critique"];
const PLAYBOOK_HEADS = ["Goal", "Route", "Frameworks and skills", "Resources", "Constraints", "Decision rights", "Done when"];

export function loadSeats(root) {
  const dir = join(root, ".room/seats");
  const seats = {};
  if (!existsSync(dir)) return seats;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      seats[f.slice(0, -5)] = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch {
      // a broken seat file is reported by `room seat check`, not here
    }
  }
  return seats;
}

export function loadRoutes(root) {
  try {
    return JSON.parse(readFileSync(join(root, ".room/routes.json"), "utf8")).routes ?? null;
  } catch {
    return null;
  }
}

/** The seat behind a name on the board: a seat name, a seat's own agent id, a subagent row, or a session id. null when nobody knows it. */
export function seatOf(id, { seats, agents = [], sessions = [] }) {
  if (!id) return null;
  if (Object.hasOwn(seats, id)) return id;
  for (const [seat, doc] of Object.entries(seats)) if ((doc.agents ?? []).some((a) => a.id === id)) return seat;
  const row = agents.find((a) => a.id === id);
  if (row && Object.hasOwn(seats, row.data.seat)) return row.data.seat;
  const sess = sessions.find((s) => s.id === id);
  if (sess && Object.hasOwn(seats, sess.data.seat)) return sess.data.seat;
  return null;
}

/** Every name the sender's own work may be logged under: itself, its seat, and its seat file's agent ids. */
function ownIds(from, seat, seats) {
  return new Set([from, seat, ...(seats[seat]?.agents ?? []).map((a) => a.id)]);
}

/** A playbook is filled in when every heading is there with something other than the template's `<...>` under it. */
export function playbookProblems(text) {
  const missing = [];
  for (const head of PLAYBOOK_HEADS) {
    const m = new RegExp(`^## ${head}\\s*\\n([\\s\\S]*?)(?=^## |\\Z)`, "m").exec(`${text}\n## `);
    const body = (m?.[1] ?? "").replace(/<[^>\n]*>/g, "").replace(/[-*\s]/g, "");
    if (!m || body.length < 12) missing.push(head);
  }
  return missing;
}

/**
 * The proof for one delivery. Returns { applies, seat, problems: [{gate, text}], evidence, waived }.
 * `store` is the board; `root` the checkout (for the Ruflo store and the playbook file).
 */
export function evaluate({ root, store, from, to, kind, task, ruflo, stage, status, files = [] }) {
  const seats = loadSeats(root);
  const none = { applies: false, seat: null, problems: [], evidence: null, waived: [] };
  if (!Object.keys(seats).length) return none;
  const agents = store.list("agents", { sync: false });
  const sessions = store.list("sessions", { sync: false });
  const who = { seats, agents, sessions };
  const seat = seatOf(from, who);
  const problems = [];
  const say = (gate, text) => problems.push({ gate, text });

  // 1. the route (every kind but the close-of-room wrap-up)
  const routes = loadRoutes(root);
  const toSeat = seatOf(to, who);
  if (routes && seat && kind !== "wrap-up" && Object.hasOwn(routes, seat)) {
    if (!toSeat) say("route", `${to} is not a seat, an agent or a session on the board. ${seat} may message: ${routes[seat].join(", ")}`);
    else if (!routes[seat].includes(toSeat) && !routes[seat].includes("*")) say("route", `${seat} may not message ${toSeat}. ${seat} may message: ${routes[seat].join(", ")}. Anything else goes through ${routes[seat][0]}`);
  }

  const taskRec = task && task !== "-" ? store.get("tasks", task) : null;
  const gated = GATED_KINDS.includes(kind) && taskRec && toSeat !== "archivist" && status !== "wrap-up";
  if (!gated) return { ...none, applies: problems.length > 0, seat, problems };
  if (!seat) {
    say("sender", `nobody on the board is called ${from}. Send with your own agent id (it is in your prompt under "Your agents") so your work can be checked`);
    return { applies: true, seat, problems, evidence: null, waived: [] };
  }

  const doc = seats[seat];
  const gate = doc.gate ?? {};
  const ids = ownIds(from, seat, seats);
  const team = agents.filter((a) => a.data.parent && ids.has(a.data.parent) && String(a.data.task ?? "") === String(task));
  for (const a of team) ids.add(a.id);
  const events = store.list("events", { sync: false }).filter((e) => ids.has(e.data?.agent));
  const fast = taskRec.data.lane === "fast";
  const evidence = {};

  // 2. skills
  const loaded = new Set(events.filter((e) => e.data.kind === "skill").map((e) => String(e.data.detail).split(/\s+/)[0]));
  const required = doc.required ?? [];
  const missingSkills = required.filter((s) => !loaded.has(s));
  evidence.skills = required.filter((s) => loaded.has(s));
  if (missingSkills.length) say("skills", `skills not loaded: ${missingSkills.join(", ")}. Load each one and follow it: ${missingSkills.map((s) => `\`room skill load ${s} --agent ${from}\``).join(", ")}`);

  // 3. Ruflo
  const state = rufloState(root);
  const sum = rufloSummary(state, task);
  evidence.ruflo = { task: ruflo ?? null, ...sum };
  const needTeam = Number(gate.team ?? 0);
  if (!state.found) say("ruflo", "Ruflo has never run in this checkout. Start it: `room ruflo init`, then `room ruflo task \"<what>\" --task " + task + "` (or the Ruflo MCP tools swarm_init and task_create)");
  else if (!ruflo || !hasTask(state, ruflo)) say("ruflo", `Ruflo has no task ${ruflo ?? "(none given)"} here. Pass the id of a task YOU created: \`room ruflo task "<what>" --task ${task}\` prints one`);
  else if (needTeam > 0) {
    if (sum.swarms < 1) say("ruflo", "no Ruflo swarm: `room ruflo init` (or swarm_init)");
    if (sum.agents < needTeam) say("ruflo", `Ruflo has ${sum.agents} agent(s), your seat works as a team of at least ${needTeam}: \`room ruflo agent <name> --type <type>\` for each (or agent_spawn)`);
    if (sum.forTask < needTeam) say("ruflo", `Ruflo has ${sum.forTask} task(s) tagged ${task}; break the work into at least ${needTeam}, one per agent: \`room ruflo task "<part>" --task ${task}\` (or task_create with tags ["${task}"])`);
  }

  // 4. the team on the board
  evidence.team = team.length;
  if (team.length < needTeam) say("team", `${team.length} subagent row(s) on the board for ${task}; your seat needs at least ${needTeam}. For each agent you start: \`room agent set --id <id> --seat ${seat} --parent ${from} --task ${task} --name "<its lens or part>" --activity "<what it is doing>"\``);

  // 5. reads through the code map
  const reads = events.filter((e) => e.data.kind === "map_read");
  const impacts = reads.filter((e) => /"mode":"impact"/.test(String(e.data.detail)));
  evidence.mapReads = reads.length;
  evidence.impactReads = impacts.length;
  if (reads.length < Number(gate.mapReads ?? 0)) say("reads", `${reads.length} code-map read(s); your seat needs at least ${gate.mapReads}. Read the code through the map: \`room read <path-or-question> --agent ${from}\``);
  if (impacts.length < Number(gate.impactReads ?? 0)) say("reads", `${impacts.length} impact read(s); your seat needs at least ${gate.impactReads}. See what your change touches: \`room read --impact <file-or-symbol> --agent ${from}\``);

  // 6. what must be on the board first
  const msgs = store.list("messages", { sync: false }).filter((m) => m.data.task === task);
  const reportFrom = (wantSeat, wantStage) => msgs.some((m) => m.data.kind === "report" && seatOf(m.data.from, who) === wantSeat && (!wantStage || m.data.stage === wantStage));
  for (const need of gate.needs ?? []) {
    if (fast && ["research", "ideas", "critique"].includes(need)) continue;
    if (need === "research" && !reportFrom("researcher")) say("needs:research", `no research report for ${task} yet. Numbers come first: ask the researcher (\`room msg send --kind request --to researcher ...\`) and wait for its report`);
    if (need === "ideas" && !reportFrom("brainstorm", "ideas")) say("needs:ideas", `no brainstorm report (stage ideas) for ${task} yet. Ask the brainstorm seat after the research is in`);
    if (need === "critique" && !reportFrom("brainstorm", "critique")) say("needs:critique", `no brainstorm critique of the plan for ${task} yet. Send the draft plan to the brainstorm seat for a critique and fix what it finds`);
    if (need === "plan" && (!taskRec.data.plan || taskRec.data.plan === "-")) say("needs:plan", `task ${task} has no plan on record. Prod work starts from the planner's plan`);
    if (need === "playbook") {
      const p = taskRec.data.playbook;
      if (fast && !p) continue;
      if (!p || p === "-") say("needs:playbook", `task ${task} has no playbook. Write the strategy first: \`room playbook new ${task}\`, fill it in, then \`room task playbook ${task} <file>\``);
      else if (existsSync(join(root, p))) {
        const open = playbookProblems(readFileSync(join(root, p), "utf8"));
        if (open.length) say("needs:playbook", `the playbook ${p} is not filled in: ${open.join(", ")}`);
      } else say("needs:playbook", `the playbook file ${p} is not in this checkout`);
    }
  }
  if (seat === "brainstorm" && kind === "report" && !BRAINSTORM_STAGES.includes(stage)) say("stage", "a brainstorm report says which job it was: add `--stage ideas` or `--stage critique`");

  // 6b. the written report: the file is named in --files, is in this checkout, and has every section (and enough sources)
  const rep = gate.report;
  if (rep && toSeat !== "prod-frontend" && toSeat !== "prod-backend" && toSeat !== "prod-info") {
    const heads = Array.isArray(rep.heads) ? rep.heads : (rep.heads?.[stage] ?? []);
    const file = files.find((f) => f.startsWith(rep.dir));
    if (!file) say("report", `name your written report in --files (a file under ${rep.dir})`);
    else if (!existsSync(join(root, file))) say("report", `${file} is not in this checkout: write it and commit it before you send`);
    else {
      const text = readFileSync(join(root, file), "utf8");
      const gone = heads.filter((h) => !new RegExp(`^#{1,4} .*${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "im").test(text));
      if (gone.length) say("report", `${file} is missing section(s): ${gone.join(", ")}`);
      const links = new Set(text.match(/https?:\/\/[^\s)>\]]+/g) ?? []);
      evidence.sources = links.size;
      if (links.size < Number(rep.minLinks ?? 0)) say("report", `${file} cites ${links.size} source(s); a report from this seat needs at least ${rep.minLinks}. Keep digging: follow up every open question, look for what the asker did not ask`);
    }
  }

  // 7. waivers: a `decision` from the orchestrator that names this task, this seat and the gate
  const waivers = store.list("messages", { sync: false }).filter((m) => m.data.kind === "decision" && m.data.waive && seatOf(m.data.from, who) === "orchestrator" && m.data.waive.task === task && m.data.waive.seat === seat);
  const waivedGates = new Set(waivers.map((m) => m.data.waive.gate));
  const kept = problems.filter((p) => !(waivedGates.has(p.gate) || waivedGates.has(p.gate.split(":")[0])) || p.gate === "route" || p.gate === "sender");
  const waived = problems.filter((p) => !kept.includes(p)).map((p) => p.gate);
  if (waived.length) evidence.waived = [...new Set(waived)];
  return { applies: true, seat, problems: kept, evidence, waived };
}

export function explain(result, from) {
  const lines = [`room gate: ${result.seat ?? from} cannot deliver yet (${result.problems.length} thing(s) missing). Do them, then send again:`];
  result.problems.forEach((p, i) => lines.push(`${i + 1}. [${p.gate}] ${p.text}`));
  lines.push("This is checked for every seat. If a gate truly cannot be met, send a `blocker` to the chief of staff; only the orchestrator can waive one.");
  return lines.join("\n");
}

/** The chief of staff's view: for every running session, what proof is on the board and what is missing. */
export function audit({ root, store, now = Date.now() }) {
  const seats = loadSeats(root);
  const agents = store.list("agents", { sync: false });
  const events = store.list("events", { sync: false });
  const messages = store.list("messages", { sync: false });
  const rows = [];
  for (const s of store.list("sessions", { sync: false })) {
    if (!["running", "closing"].includes(s.data.state)) continue;
    const seat = s.data.seat;
    const doc = seats[seat];
    if (!doc) continue;
    const gate = doc.gate ?? {};
    const ids = new Set([s.id, seat, ...(s.data.agents ?? []), ...(doc.agents ?? []).map((a) => a.id)]);
    const task = s.data.task && s.data.task !== "-" ? s.data.task : null;
    const team = agents.filter((a) => a.data.parent && ids.has(a.data.parent) && (!task || String(a.data.task ?? "") === String(task)));
    for (const a of team) ids.add(a.id);
    const mine = events.filter((e) => ids.has(e.data?.agent));
    const loaded = new Set(mine.filter((e) => e.data.kind === "skill").map((e) => String(e.data.detail).split(/\s+/)[0]));
    const ruflo = mine.filter((e) => e.data.kind === "ruflo").sort((a, b) => (a.data.at < b.data.at ? 1 : -1))[0];
    let rf = null;
    try {
      rf = ruflo ? JSON.parse(ruflo.data.detail) : null;
    } catch {
      rf = null;
    }
    const reads = mine.filter((e) => e.data.kind === "map_read").length;
    const last = [...mine.map((e) => e.data.at), ...messages.filter((m) => ids.has(m.data.from)).map((m) => m.data.at)].filter(Boolean).sort().pop();
    const ageMin = Math.round((now - Date.parse(s.data.started)) / 60000);
    const quietMin = last ? Math.round((now - Date.parse(last)) / 60000) : ageMin;
    const problems = [];
    const settled = ageMin >= 10; // a session gets its first ten minutes to set up
    const missing = (doc.required ?? []).filter((x) => !loaded.has(x));
    if (settled && missing.length) problems.push(`skills not loaded: ${missing.join(", ")}`);
    const needsRuflo = (doc.requiredTools ?? []).length > 0 || Number(gate.team ?? 0) > 0;
    if (settled && needsRuflo && !rf) problems.push("no Ruflo proof on the board (swarm, tasks): run `room ruflo init`, or `room ruflo sync` after the MCP calls");
    else if (settled && rf && Number(gate.team ?? 0) > 0 && task && (rf.agents < gate.team || rf.forTask < gate.team)) problems.push(`Ruflo team too small for ${task}: ${rf.agents} agent(s), ${rf.forTask} task(s), needs ${gate.team}`);
    if (settled && task && team.length < Number(gate.team ?? 0)) problems.push(`${team.length} subagent row(s) for ${task}, needs ${gate.team}`);
    if (settled && task && reads < Number(gate.mapReads ?? 0)) problems.push(`${reads} code-map read(s), needs ${gate.mapReads}: it is not using \`room read\``);
    rows.push({ session: s.id, seat, task: task ?? "-", ageMin, quietMin, skills: `${(doc.required ?? []).length - missing.length}/${(doc.required ?? []).length}`, ruflo: rf ? `${rf.swarms}s ${rf.tasks}t ${rf.agents}a` : "-", team: team.length, reads, problems });
  }
  return rows;
}
