// node --test scripts/room/view/build.test.mjs
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { MODELS } from "../lib/board.mjs";
import { neutralConfig } from "../pack.mjs";
import { PAGE_PATH, buildLayout, injectLayout, readLayoutBlock, readRoom, run } from "./build.mjs";

const ROOT = new URL("../../../", import.meta.url).pathname;

/** The example config with neutral values (what the committed page is built from), standing in for a project's room.config.json. */
const exampleConfig = async () => neutralConfig(JSON.parse(await readFile(`${ROOT}room.config.example.json`, "utf8")));

// A small room with nothing project-specific in it: the layout must come from these values alone.
const CONFIG = {
  project: "Test Project",
  sessionCap: 5,
  timeZone: "Europe/Paris",
  models: { orchestrator: { lead: "deep" }, planner: { lead: "deep" }, "prod-backend": { lead: "standard", scout: "light" } },
};
const SEATS = [
  { seat: "orchestrator", name: "Orchestrator", alwaysOn: true, agents: [{ id: "orc", name: "Orchestrator", model: "deep" }] },
  { seat: "planner", name: "Planner", alwaysOn: true, agents: [{ id: "pl", name: "Planner", model: "deep" }] },
  {
    seat: "prod-backend",
    name: "Prod backend and data",
    alwaysOn: false,
    // Only the first (the lead) is placed in the layout; the rest are the seat file's helpers, which the page seats as they spawn.
    agents: [
      { id: "be1", name: "Backend lead", model: "standard" },
      { id: "be2", name: "Backend builder", model: "standard" },
      { id: "be3", name: "Backend scout", model: "light" },
    ],
  },
];

const box = (a) => ({ l: a.x - 5, r: a.x + 5, t: a.y - 15, b: a.y });
const hits = (p, q) => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b;
const rugBox = (t) => ({ l: t.rug.x, r: t.rug.x + t.rug.w, t: t.rug.y, b: t.rug.y + t.rug.h });

/** Every sprite position in the layout: agents, empty spare places and the user's figure. */
function sprites(layout) {
  const all = layout.agents.map((a) => ({ who: a.id, x: a.x, y: a.y }));
  for (const t of layout.tables) for (const [i, s] of t.spares.entries()) all.push({ who: `${t.id} spare ${i}`, x: s.x, y: s.y });
  if (layout.owner) all.push({ who: "user", x: layout.owner.x, y: layout.owner.y });
  return all;
}

function assertSound(layout) {
  const { w, h } = layout.world;
  const all = sprites(layout);
  for (const s of all) {
    assert.ok(Number.isInteger(s.x) && Number.isInteger(s.y), `${s.who} sits on whole pixels`);
    const b = box(s);
    assert.ok(b.l >= 6 && b.r <= w - 6 && b.t >= 26 && b.b <= h - 14, `${s.who} is inside the room (${s.x}, ${s.y})`);
    for (const d of layout.decor) assert.ok(!hits(b, { l: d.x, r: d.x + d.w, t: d.y, b: d.y + d.h }), `${s.who} stands in the ${d.kind}`);
  }
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) assert.ok(!hits(box(all[i]), box(all[j])), `${all[i].who} and ${all[j].who} overlap`);
  }
  const rugs = layout.tables.filter((t) => t.rug);
  for (let i = 0; i < rugs.length; i++) {
    for (let j = i + 1; j < rugs.length; j++) assert.ok(!hits(rugBox(rugs[i]), rugBox(rugs[j])), `the ${rugs[i].id} and ${rugs[j].id} rugs overlap`);
  }
  for (const t of rugs) {
    const r = rugBox(t);
    assert.ok(r.l >= 6 && r.r <= w - 6 && r.t >= 26 && r.b <= h - 6, `the ${t.id} rug is inside the room`);
    for (const d of layout.decor) assert.ok(!hits(r, { l: d.x, r: d.x + d.w, t: d.y, b: d.y + d.h }), `the ${t.id} rug covers the ${d.kind}`);
  }
}

test("every seat gets a table and its lead a place, once; helpers are left to the page", () => {
  const layout = buildLayout({ config: CONFIG, seats: SEATS });
  assert.deepEqual(layout.seats.map((s) => s.seat), ["orchestrator", "planner", "prod-backend"]);
  for (const s of layout.seats) assert.ok(layout.tables.some((t) => t.id === s.table && t.seats.includes(s.seat)), `${s.seat} has a table`);
  assert.deepEqual(layout.agents.map((a) => a.id).sort(), ["be1", "orc", "pl"]);
  const be1 = layout.agents.find((a) => a.id === "be1");
  assert.equal(be1.model, "standard");
  assert.equal(be1.seat, "prod-backend");
  assert.equal(be1.name, "Backend lead");
  assertSound(layout);
});

test("the sign, the cap and the time zone come from the config, never from the page", () => {
  const layout = buildLayout({ config: CONFIG, seats: SEATS });
  assert.equal(layout.sign, "TEST PROJECT HQ");
  assert.equal(layout.project, "Test Project");
  assert.equal(layout.sessionCap, 5);
  assert.equal(layout.timeZone, "Europe/Paris");
  assert.ok(!JSON.stringify(layout).includes(["Mo", "dus"].join("")), "nothing from this project leaks into a stranger's room");
});

test("the layout is deterministic: same seats, same room, whatever order they are read in", () => {
  const a = JSON.stringify(buildLayout({ config: CONFIG, seats: SEATS }));
  const b = JSON.stringify(buildLayout({ config: CONFIG, seats: SEATS }));
  const c = JSON.stringify(buildLayout({ config: CONFIG, seats: [...SEATS].reverse() }));
  assert.equal(a, b);
  assert.equal(a, c, "the config's seat order decides, not the order of the files");
});

test("the user's figure stands at the orchestrator's desk, and only when there is one", () => {
  const withDesk = buildLayout({ config: CONFIG, seats: SEATS });
  const desk = withDesk.tables.find((t) => t.seats.includes("orchestrator"));
  assert.ok(withDesk.owner, "the user is in the room");
  assert.equal(withDesk.owner.x, desk.x);
  assert.ok(withDesk.owner.y > desk.y, "the user is on the visitor's side of the counter");
  const config = { ...CONFIG, models: { planner: { lead: "fable" } } };
  const noDesk = buildLayout({ config, seats: SEATS.filter((s) => s.seat === "planner") });
  assert.equal(noDesk.owner, null);
});

test("a seat the room plan doesn't know still gets a free table", () => {
  const extra = ["alpha-team", "beta-team", "gamma-team"];
  const config = { ...CONFIG, models: { ...CONFIG.models, ...Object.fromEntries(extra.map((s) => [s, { lead: "standard" }])) } };
  const seats = [
    ...SEATS,
    ...extra.map((seat, i) => ({ seat, name: `Team ${i}`, alwaysOn: false, agents: [{ id: `${seat}-1`, name: "Lead", model: "standard" }] })),
  ];
  const layout = buildLayout({ config, seats });
  for (const s of extra) assert.ok(layout.tables.some((t) => t.seats.includes(s)), `${s} has a table`);
  assertSound(layout);
});

test("a seat that joins another seat's table sits there, or gets its own table when the host is missing", () => {
  const config = { ...CONFIG, models: { ...CONFIG.models, "chief-of-staff": { lead: "standard" } } };
  const chief = { seat: "chief-of-staff", name: "Chief of staff", alwaysOn: true, agents: [{ id: "cos", name: "Chief of staff", model: "standard" }] };
  const shared = buildLayout({ config, seats: [...SEATS, chief] });
  const table = shared.tables.find((t) => t.seats.includes("chief-of-staff"));
  assert.deepEqual(table.seats, ["planner", "chief-of-staff"]);
  assert.equal(table.label, "PLANNER + CHIEF OF STAFF");
  assertSound(shared);
  const alone = buildLayout({ config: { ...config, models: { "chief-of-staff": { lead: "standard" } } }, seats: [chief] });
  assert.deepEqual(alone.tables.find((t) => t.seats.includes("chief-of-staff")).seats, ["chief-of-staff"]);
});

test("bad input stops the build with a plain reason", () => {
  assert.throws(() => buildLayout({ config: CONFIG, seats: SEATS.slice(1) }), /orchestrator/);
  const twice = [...SEATS.slice(0, 2), { ...SEATS[2], agents: [{ id: "orc", name: "Again", model: "deep" }] }];
  assert.throws(() => buildLayout({ config: CONFIG, seats: twice }), /orc.*twice|twice.*orc/);
  const badModel = [...SEATS.slice(0, 2), { ...SEATS[2], agents: [{ id: "be1", name: "B", model: "gpt" }] }];
  assert.throws(() => buildLayout({ config: CONFIG, seats: badModel }), /tier/);
  assert.throws(() => buildLayout({ config: { ...CONFIG, project: "" }, seats: SEATS }), /project/);
});

test("the layout carries the board's document rules, so the page skips what validateDoc would refuse", () => {
  const layout = buildLayout({ config: CONFIG, seats: SEATS });
  assert.deepEqual(layout.schemas.agents.required, ["id", "seat", "model", "session", "state", "activity"]);
  assert.deepEqual(layout.schemas.agents.oneOf.model, MODELS);
  assert.ok(layout.schemas.events.oneOf.kind.includes("map_read"));
});

test("this repo's room: every seat in the example config is placed, soundly", async () => {
  const { config, seats } = await readRoom(ROOT, { load: exampleConfig });
  const layout = buildLayout({ config, seats });
  assert.deepEqual(layout.seats.map((s) => s.seat), Object.keys(config.models));
  const ids = seats.map((s) => s.agents[0].id);
  assert.deepEqual(layout.agents.map((a) => a.id).sort(), [...ids].sort());
  for (const a of layout.agents) assert.ok(MODELS.includes(a.model), `${a.id} has a real model`);
  assertSound(layout);
});

test("injectLayout replaces only the layout block, and escapes it for a script tag", () => {
  const html = `<p>before</p>\n<script type="application/json" id="room-layout">{"old":true}</script>\n<p>after</p>`;
  const layout = { project: "</script><b>x</b>" };
  const out = injectLayout(html, layout);
  assert.ok(out.startsWith("<p>before</p>\n") && out.endsWith("\n<p>after</p>"));
  assert.ok(!out.includes("</script><b>"), "a value can't close the script tag");
  assert.deepEqual(readLayoutBlock(out), layout);
  assert.throws(() => injectLayout("<p>no block</p>", layout), /room-layout/);
});

// In a project that installed HiveRoom the page is rebuilt with the project's own config, so this holds only in the official repo.
test("the committed page carries the layout of the committed seats and the neutral example config (run the build after changing a seat)", { skip: process.env.HIVEROOM_IN_PROJECT === "1" }, async () => {
  const lines = [];
  const code = await run(["--check"], { root: ROOT, loadConfig: exampleConfig, out: (t) => lines.push(t), err: (t) => lines.push(t) });
  assert.equal(code, 0, lines.join("\n"));
  const page = await readFile(PAGE_PATH, "utf8");
  assert.ok(page.startsWith("<title>"), "the page starts with its title, as the artifact contract asks");
});

test("--check reports a stale page without writing it", async () => {
  const writes = [];
  const lines = [];
  const code = await run(["--check"], {
    root: ROOT,
    loadConfig: exampleConfig,
    readText: async (path) => (path.endsWith("index.html") ? '<script type="application/json" id="room-layout">{}</script>' : readFile(path, "utf8")),
    writeText: async (path) => writes.push(path),
    out: (t) => lines.push(t),
    err: (t) => lines.push(t),
  });
  assert.equal(code, 1);
  assert.equal(writes.length, 0);
  assert.match(lines.join("\n"), /out of date/);
});

test("Z's only while the session is open and the work is finished; grey once the session is closed", async () => {
  const page = await readFile(PAGE_PATH, "utf8");
  const grab = (re) => { const m = re.exec(page); assert.ok(m, `page lost ${re}`); return m[0]; };
  const src = [
    grab(/const STATES = \{[\s\S]*?\n  \};/),
    grab(/const normState = .*;/),
    grab(/const isEnded = .*;/),
    grab(/const isFinished = .*;/),
    grab(/const isQueued = .*;/),
    grab(/function botState\([\s\S]*?\n  \}/),
  ].join("\n");
  const botState = new Function(`${src}\nreturn botState;`)();
  const row = (state) => ({ state });
  // (b) closed or archived, or no session: grey
  for (const s of ["closed", "archived", "ended", "stopped", "failed"]) assert.equal(botState({ state: s }, row("resting"), null), "off", s);
  assert.equal(botState(null, row("working"), "work"), "off");
  // (a) open session, work finished: Z's
  assert.equal(botState({ state: "done" }, row("working"), null), "rest");
  assert.equal(botState({ state: "running" }, row("resting"), null), "rest");
  assert.equal(botState({ state: "running" }, row("working"), "rest"), "rest");
  // (c) open session still working or waiting
  assert.equal(botState({ state: "running" }, row("working"), "work"), "work");
  assert.equal(botState({ state: "running" }, row("waiting"), null), "wait");
  assert.equal(botState({ state: "running" }, null, null), "wait");
  assert.equal(botState({ state: "queued" }, row("working"), "work"), "wait");
  // the legend says the same
  assert.match(page, /Floating Z's: finished its work, session still open/);
  assert.match(page, /Grey, eyes shut: session closed, or not started/);
});
