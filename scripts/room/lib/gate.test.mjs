// node --test scripts/room/lib/gate.test.mjs
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../room.mjs";
import { gateLines } from "../seat.mjs";
import { playbookProblems } from "./gate.mjs";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const put = (root, rel, text) => (mkdirSync(dirname(join(root, rel)), { recursive: true }), writeFileSync(join(root, rel), typeof text === "string" ? text : JSON.stringify(text)));

/** A room with this repo's real seats and routes, an empty board, and no Ruflo yet. */
async function world() {
  const root = mkdtempSync(join(tmpdir(), "room-gate-"));
  dirs.push(root);
  put(root, "room.config.json", { project: "demo", sessionCap: 8, launcher: "manual" });
  for (const seat of ["orchestrator", "chief-of-staff", "planner", "researcher", "brainstorm", "prod-manager", "prod-frontend", "verification"]) {
    put(root, `.room/seats/${seat}.json`, readFileSync(join(REPO, `.room/seats/${seat}.json`), "utf8"));
  }
  put(root, ".room/routes.json", readFileSync(join(REPO, ".room/routes.json"), "utf8"));
  put(root, "skills/caveman/SKILL.md", "---\nname: caveman\n---\nshort words");
  const run = async (...argv) => {
    const out = [], err = [];
    const code = await main(argv, { ROOM_ROOT: root }, { out: (t) => out.push(t), err: (t) => err.push(t), cwd: root });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  await run("board", "init");
  return { root, run };
}

/** What Ruflo's own store looks like after `tasks` tasks tagged `tag` and `agents` agents. */
function ruflo(root, { tasks = [], agents = 0, tag = "t1" }) {
  put(root, ".claude-flow/tasks/store.json", { tasks: Object.fromEntries(tasks.map((id) => [id, { taskId: id, tags: [tag], status: "pending" }])) });
  put(root, ".claude-flow/agents/store.json", { agents: Object.fromEntries(Array.from({ length: agents }, (_, i) => [`agent-${i}`, { agentId: `agent-${i}` }])) });
  put(root, ".claude-flow/swarm/swarm-state.json", { swarms: { "swarm-1": { swarmId: "swarm-1" } } });
}

const task = (run, id = "t1", extra = []) => run("task", "create", "--id", id, "--title", "x", "--seat", "chief-of-staff", "--status", "handed-off", "--ruflo", "task-0", ...extra);

test("the routes: a prod team cannot message the orchestrator; the chief of staff can", async () => {
  const { run } = await world();
  const bad = await run("msg", "send", "--task", "t1", "--from", "fe1", "--to", "orchestrator", "--kind", "question", "--next", "hi");
  assert.equal(bad.code, 1);
  assert.match(bad.err, /prod-frontend may not message orchestrator/);
  assert.match(bad.err, /prod-manager/);
  assert.equal((await run("msg", "send", "--task", "t1", "--from", "cos", "--to", "orchestrator", "--kind", "question", "--next", "ruling?")).code, 0);
  const orc = await run("msg", "send", "--task", "t1", "--from", "orc", "--to", "prod-frontend", "--kind", "reply", "--next", "do it");
  assert.match(orc.err, /orchestrator may not message prod-frontend/);
});

test("a prod team's handoff is refused until the skills, the Ruflo team, the board rows and the map reads are all on record", async () => {
  const { root, run } = await world();
  await task(run);
  const send = () => run("msg", "send", "--task", "t1", "--from", "fe1", "--to", "prod-manager", "--kind", "handoff", "--ruflo", "task-1", "--status", "ready");
  const first = await send();
  assert.equal(first.code, 1);
  for (const part of [/skills not loaded: .*caveman/, /Ruflo has never run/, /0 subagent row\(s\)/, /0 code-map read\(s\)/, /0 impact read\(s\)/]) assert.match(first.err, part);

  // a made-up Ruflo id is refused even when Ruflo has run
  ruflo(root, { tasks: ["task-9"], agents: 0 });
  assert.match((await send()).err, /Ruflo has no task task-1 here/);

  // one agent working alone is refused: the seat is a team
  ruflo(root, { tasks: ["task-1"], agents: 1 });
  const alone = await send();
  assert.match(alone.err, /Ruflo has 1 agent\(s\), your seat works as a team of at least 2/);
  assert.match(alone.err, /1 task\(s\) tagged t1/);

  // now do the work the gate names
  ruflo(root, { tasks: ["task-1", "task-2", "task-3"], agents: 2 });
  for (const s of JSON.parse(readFileSync(join(root, ".room/seats/prod-frontend.json"), "utf8")).required) {
    put(root, `skills/${s}/SKILL.md`, `---\nname: ${s}\n---\nbody`);
    assert.equal((await run("skill", "load", s, "--agent", "fe1", "--quiet")).code, 0);
  }
  for (const id of ["fe1-a", "fe1-b"]) await run("agent", "--id", id, "--seat", "prod-frontend", "--parent", "fe1", "--task", "t1", "--name", "part");
  await run("event", "add", "--agent", "fe1", "--kind", "map_read", "--detail", '{"scope":"web/"}');
  await run("event", "add", "--agent", "fe1-a", "--kind", "map_read", "--detail", '{"scope":"web/a.tsx"}');
  const almost = await send();
  assert.equal(almost.code, 1);
  assert.match(almost.err, /1 thing\(s\) missing/);
  assert.match(almost.err, /impact read/);
  await run("event", "add", "--agent", "fe1", "--kind", "map_read", "--detail", '{"scope":"web/a.tsx","mode":"impact"}');
  const ok = await send();
  assert.equal(ok.code, 0, ok.err);
  const sent = JSON.parse((await run("board", "list", "messages", "--as-json")).out).find((m) => m.data.kind === "handoff");
  assert.equal(sent.data.stage, "build");
  assert.equal(sent.data.evidence.team, 2);
  assert.equal(sent.data.evidence.ruflo.agents, 2);
  assert.equal(sent.data.evidence.impactReads, 1);
  assert.equal((await run("gate", "check", "--task", "t1", "--from", "fe1", "--to", "prod-manager", "--ruflo", "task-1")).code, 0);
});

test("the planner cannot hand a plan over before research, ideas and a critique are on the board; the fast lane skips them", async () => {
  const { root, run } = await world();
  await task(run);
  ruflo(root, { tasks: ["task-1"], agents: 0 });
  const r = await run("gate", "check", "--task", "t1", "--from", "pl", "--to", "chief-of-staff", "--ruflo", "task-1", "--files", "docs/room/plans/t1.md");
  assert.equal(r.code, 1);
  for (const part of [/no research report/, /no brainstorm report \(stage ideas\)/, /no brainstorm critique/, /docs\/room\/plans\/t1.md is not in this checkout/]) assert.match(r.err, part);
  await task(run, "t2", ["--lane", "fast"]);
  const fast = await run("gate", "check", "--task", "t2", "--from", "pl", "--to", "chief-of-staff", "--ruflo", "task-1");
  assert.doesNotMatch(fast.err, /research|brainstorm/);
});

test("a research report needs its scouts, every section and eight sources; a brainstorm report must name its stage", async () => {
  const { root, run } = await world();
  await task(run);
  ruflo(root, { tasks: ["task-1", "task-2", "task-3"], agents: 3 });
  for (const s of ["caveman", "research-dig"]) {
    put(root, `skills/${s}/SKILL.md`, "x");
    await run("skill", "load", s, "--agent", "rs", "--quiet");
  }
  for (const id of ["rs1", "rs2", "rs3"]) await run("agent", "--id", id, "--seat", "researcher", "--parent", "rs", "--task", "t1", "--name", "scout");
  const file = "docs/room/notes/research/t1-x.md";
  const send = () => run("msg", "send", "--task", "t1", "--from", "rs", "--to", "planner", "--kind", "report", "--ruflo", "task-1", "--files", file);
  put(root, file, "# Report\n## Question\nq\n## Answer\na\nhttps://a.example/1\n");
  const thin = await send();
  assert.equal(thin.code, 1);
  assert.match(thin.err, /missing section\(s\): Findings, Trend, What was not asked, Contradictions, Not found, Sources/);
  assert.match(thin.err, /cites 1 source\(s\)/);
  const heads = ["Question", "Answer", "Findings", "Trend", "What was not asked", "Contradictions", "Not found", "Sources"];
  put(root, file, heads.map((h) => `## ${h}\ntext`).join("\n") + "\n" + Array.from({ length: 8 }, (_, i) => `- https://s${i}.example/page`).join("\n"));
  assert.equal((await send()).code, 0);

  const bs = await run("gate", "check", "--task", "t1", "--from", "bs", "--to", "planner", "--kind", "report", "--ruflo", "task-1");
  assert.match(bs.err, /--stage ideas/);
  assert.match(bs.err, /needs at least 4/);
});

test("the orchestrator hands over a full-lane task only with a filled-in playbook, and only it can waive a gate", async () => {
  const { root, run } = await world();
  await task(run);
  ruflo(root, { tasks: ["task-0"], agents: 0 });
  const send = () => run("msg", "send", "--task", "t1", "--from", "orc", "--to", "chief-of-staff", "--kind", "handoff", "--ruflo", "task-0");
  assert.match((await send()).err, /has no playbook/);
  assert.equal((await run("playbook", "new", "t1", "--title", "demo")).code, 0);
  assert.equal((await run("task", "playbook", "t1", "docs/room/playbooks/t1.md")).code, 0);
  assert.match((await send()).err, /not filled in: Goal, Route/);
  const text = readFileSync(join(root, "docs/room/playbooks/t1.md"), "utf8").replace(/<[^>\n]*>/g, "A real paragraph of strategy for this request.");
  assert.deepEqual(playbookProblems(text), []);
  put(root, "docs/room/playbooks/t1.md", text);
  assert.equal((await send()).code, 0);

  const no = await run("gate", "waive", "--task", "t1", "--seat", "planner", "--gate", "needs", "--reason", "x", "--from", "cos");
  assert.equal(no.code, 1);
  assert.match(no.err, /only the orchestrator/);
  assert.equal((await run("gate", "waive", "--task", "t1", "--seat", "planner", "--gate", "needs", "--reason", "research is offline", "--from", "orc")).code, 0);
  const after = await run("gate", "check", "--task", "t1", "--from", "pl", "--to", "chief-of-staff", "--ruflo", "task-0");
  assert.doesNotMatch(after.err, /research report|brainstorm/);
  assert.match(after.err, /skills not loaded/);
});

test("the audit shows the chief of staff which sessions are not using their skills, Ruflo and the code map, and nudges them", async () => {
  const { root, run } = await world();
  await task(run);
  const old = new Date(Date.now() - 30 * 60000).toISOString();
  put(root, ".room/board/sessions/s-fe.json", { version: 1, data: { id: "s-fe", seat: "prod-frontend", task: "t1", agents: ["fe1"], started: old, state: "running" } });
  put(root, ".room/board/sessions/s-new.json", { version: 1, data: { id: "s-new", seat: "prod-frontend", task: "t1", agents: ["fe9"], started: new Date().toISOString(), state: "running" } });
  const a = await run("audit", "--nudge", "--from", "cos");
  assert.equal(a.code, 1);
  assert.match(a.out, /s-fe  prod-frontend  t1/);
  assert.match(a.out, /skills not loaded/);
  assert.match(a.out, /no Ruflo proof/);
  assert.match(a.out, /0 subagent row\(s\) for t1, needs 2/);
  assert.match(a.out, /nudged/);
  const inbox = await run("msg", "inbox", "--to", "s-fe");
  assert.match(inbox.out, /nudge \| off-playbook/);
});

test("the seat prompt prints the same gate the check reads", () => {
  const doc = JSON.parse(readFileSync(join(REPO, ".room/seats/researcher.json"), "utf8"));
  const text = gateLines("researcher", doc, doc.required).join("\n");
  assert.match(text, /REFUSES your handoff or report/);
  assert.match(text, /team of at least 3/);
  assert.match(text, /at least 8 sources/);
  assert.match(text, /room skill load <name> --agent rs/);
  const pl = JSON.parse(readFileSync(join(REPO, ".room/seats/planner.json"), "utf8"));
  assert.match(gateLines("planner", pl, pl.required).join("\n"), /the researcher's report; the brainstorm report \(ideas\); the brainstorm critique/);
});

test("every seat is on the routes, and only the chief of staff reaches the orchestrator", () => {
  const { routes } = JSON.parse(readFileSync(join(REPO, ".room/routes.json"), "utf8"));
  for (const [seat, to] of Object.entries(routes)) {
    if (seat !== "chief-of-staff") assert.ok(!to.includes("orchestrator"), `${seat} must not reach the orchestrator`);
  }
  assert.deepEqual(routes.orchestrator, ["chief-of-staff"]);
  for (const team of ["prod-frontend", "prod-backend", "prod-info"]) assert.equal(routes[team][0], "prod-manager");
});
