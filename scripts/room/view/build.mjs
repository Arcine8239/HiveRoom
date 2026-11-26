#!/usr/bin/env node
// Agent room: the Room View's floor plan. The page (view/index.html) draws the room from a layout
// that this script writes into it, as the JSON block <script type="application/json" id="room-layout">, so the published page needs no
// repo access when it runs. The layout comes from room.config.json (the project's name for the sign, the session cap, the time zone,
// and the seats, which are the keys of `models`) and from each seat's .room/seats/<seat>.json (its agents) and <seat>.md (its
// name, from the "# Seat: …" heading). Run it after changing a seat or the config:
//
//   node scripts/room/view/build.mjs            write the layout into the page
//   node scripts/room/view/build.mjs --check    exit 1 if the page's layout is out of date (the tests run this)
//   [--config <path>]                           another room.config.json
//
// The floor plan below places the kit's seats where the approved sketch put them: the planner's office at the top, the
// brainstorm round table top left, the orchestrator by the door, the prod teams on the right, the archivist beside the brain. It names
// seats, never a project. A seat the plan doesn't name gets one of the free tables, in config order. Everything here is deterministic:
// the same config and seats always give the same layout, whatever order the files are read in. Each seat puts only its lead (the first
// agent in its seat file) at its desk; subagents are not in the layout, the page seats them around the lead's desk as they appear on the board.
//
// Exit codes: 0 done, 1 a problem (bad seat, the page is out of date, a file can't be read), 2 wrong arguments.
// Plain Node 22, no dependencies. `buildLayout`, `injectLayout` and `run(argv, deps)` take what they touch as arguments, for the tests.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MODELS, SCHEMAS } from "../lib/board.mjs";
import { loadConfig } from "../seat.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PAGE = "view/index.html";
export const PAGE_PATH = join(ROOT, PAGE);
const SEATS_DIR = ".room/seats";
const USAGE = "usage: node scripts/room/view/build.mjs [--check] [--config <path>]";

// ---- the room (world pixels; the page scales them up)

const WORLD = { w: 544, h: 320 };
const BRAIN = { x: 272, y: 146 };
const DOOR = { x: 272, y: 312 };
/** Rows of open floor between the tables, where bots walk to the brain. */
const CORRIDORS = [112, 232];
/** Where a bot stands to read the brain: its left, its right, and above it. */
const APPROACHES = [{ x: 248, y: 156 }, { x: 296, y: 156 }, { x: 272, y: 130 }];
const GAP = 18; // between neighbours at a table
const ROUND_GAP = 12;
const PAD = 6; // rug margin around a table and its bots
const CAP_AT = { rect: 6, round: 6, counter: 3, console: 2, standing: 4 };

/** Places a table can stand. Kept clear of the decor, the brain's plinth and each other (the tests check). */
const SPOTS = {
  "top-center": { x: 272, y: 66 },
  "top-left": { x: 84, y: 78 },
  "mid-left": { x: 84, y: 166 },
  "bottom-left": { x: 84, y: 262 },
  "bottom-inner-left": { x: 180, y: 262 },
  front: { x: 272, y: 268 },
  "top-right": { x: 460, y: 76 },
  "mid-right": { x: 460, y: 166 },
  "bottom-right": { x: 460, y: 262 },
  "inner-right": { x: 372, y: 206 },
  "door-right": { x: 356, y: 286 },
  "inner-right-high": { x: 372, y: 128 },
  "brain-side": { x: 310, y: 174 },
};
/** Tables for seats the plan doesn't name, used in this order. */
const FREE_SPOTS = [{ x: 176, y: 76 }, { x: 372, y: 62 }, { x: 176, y: 200 }];

const RUGS = {
  wine: ["#5b3b46", "#6e4a57"],
  slate: ["#3e4a6b", "#4c5a80"],
  moss: ["#3b5a4e", "#486b5d"],
  sandbox: ["#3a3036", "#4a3f46"],
  amber: ["#5a4a2e", "#6b5a38"],
  teal: ["#2f4f5f", "#3b6073"],
  plum: ["#5a3550", "#6b4262"],
  steel: ["#33343a", "#41434a"],
  neutral: ["#4a3f3a", "#574a44"],
};

/** The kit's seats (spec §3) and where each sits. `joins` shares another seat's table when that seat is in the room. */
const PLAN = {
  planner: { spot: "top-center", kind: "rect", rug: "wine", papers: true },
  "chief-of-staff": { joins: "planner" },
  brainstorm: { spot: "top-left", kind: "round", rug: "slate" },
  "plan-critic": { joins: "brainstorm" },
  researcher: { spot: "mid-left", kind: "rect", rug: "moss", papers: true },
  efficiency: { spot: "bottom-inner-left", kind: "rect", rug: "amber", papers: true },
  orchestrator: { spot: "front", kind: "counter", rug: "wine", owner: true },
  "prod-frontend": { spot: "top-right", kind: "rect", rug: "teal", monitors: true },
  "prod-backend": { spot: "mid-right", kind: "rect", rug: "teal", monitors: true },
  "prod-ai": { spot: "bottom-right", kind: "rect", rug: "teal", monitors: true },
  verification: { spot: "inner-right", kind: "rect", rug: "plum", monitors: true },
  integrator: { spot: "door-right", kind: "console", rug: "steel" },
  "prod-manager": { spot: "inner-right-high", kind: "standing" },
  archivist: { spot: "brain-side", kind: "standing", label: false, spares: 0 },
};

const plant = (x, y) => ({ kind: "plant", x: x - 5, y: y - 8, w: 11, h: 14 });
const DECOR = [
  plant(18, 40),
  plant(WORLD.w - 18, 40),
  plant(18, 294),
  plant(WORLD.w - 18, 294),
  plant(214, 40),
  plant(330, 40),
  { kind: "couch", x: 150, y: 138, w: 34, h: 14 },
  { kind: "coffee", x: 194, y: 128, w: 10, h: 14 },
  { kind: "shelf", x: 322, y: 146, w: 16, h: 22 },
];

// ---- geometry

/** `k` x positions centred on `cx`, `gap` apart. */
const row = (cx, k, gap = GAP) => Array.from({ length: k }, (_, i) => cx + Math.round((i - (k - 1) / 2) * gap));
/** The lead (first agent) takes the middle of a row of three; the others fill in from the left. */
const leadFirst = (xs) => (xs.length < 3 ? xs : [xs[1], xs[0], ...xs.slice(2)]);
const freeOf = (xs, taken) => xs.filter((x) => !taken.some((t) => Math.abs(t - x) < 12));

/** A table's shape, the places its agents take (first `n`), and its empty spare places. */
function furnish(kind, at, n, { spares: spareCount = 2 } = {}) {
  if (kind === "round") {
    const r = 13;
    const back = Math.ceil(n / 2);
    const backY = (x) => at.y - r - 1 + Math.round(Math.abs(x - at.x) / 4);
    const frontY = (x) => at.y + r + 10 - Math.round(Math.abs(x - at.x) / 4);
    const backXs = leadFirst(row(at.x, back, ROUND_GAP));
    const frontXs = row(at.x, n - back, ROUND_GAP);
    const slots = [...backXs.map((x) => ({ x, y: backY(x), row: "back" })), ...frontXs.map((x) => ({ x, y: frontY(x), row: "front" }))];
    const spares = [
      ...freeOf(row(at.x, 3, ROUND_GAP), backXs).map((x) => ({ x, y: backY(x), row: "back" })),
      ...freeOf(row(at.x, 3, ROUND_GAP), frontXs).map((x) => ({ x, y: frontY(x), row: "front" })),
    ];
    return { w: r * 2, h: r * 2, r, slots, spares };
  }
  if (kind === "standing") {
    const xs = row(at.x, n, 16);
    const spares = [];
    for (let i = 0; i < spareCount; i++) spares.push({ x: i % 2 ? xs[0] - 16 * Math.ceil((i + 1) / 2) : xs[xs.length - 1] + 16 * (i / 2 + 1), y: at.y, row: "back" });
    return { w: 0, h: 0, r: 0, slots: xs.map((x) => ({ x, y: at.y, row: "back" })), spares };
  }
  if (kind === "counter" || kind === "console") {
    const w = kind === "counter" ? 62 : 30;
    const h = 10;
    const y = at.y - h / 2 + 1;
    const xs = leadFirst(row(at.x, n));
    const around = kind === "counter" ? row(at.x, 3) : [at.x - GAP, at.x + GAP];
    const spares = freeOf(around, xs).map((x) => ({ x, y, row: "back" }));
    const extra = kind === "console" ? { rack: { x: at.x + 36, y: at.y - 24, w: 12, h: 32 } } : {};
    return { w, h, r: 0, slots: xs.map((x) => ({ x, y, row: "back" })), spares, ...extra };
  }
  const h = 14;
  const back = Math.min(n, 3);
  const cols = Math.max(back, 2);
  const backY = at.y - h / 2 + 2;
  const frontY = at.y + h / 2 + 13;
  const backXs = leadFirst(row(at.x, back));
  const frontXs = row(at.x, n - back);
  return {
    w: cols * GAP + 4,
    h,
    r: 0,
    slots: [...backXs.map((x) => ({ x, y: backY, row: "back" })), ...frontXs.map((x) => ({ x, y: frontY, row: "front" }))],
    spares: freeOf(row(at.x, cols), frontXs).map((x) => ({ x, y: frontY, row: "front" })),
  };
}

/** The smallest box around a table, its rack and every bot that stands at it, plus a margin. */
function rugAround(table, sprites) {
  const boxes = sprites.map((s) => [s.x - 5, s.y - 16, s.x + 5, s.y + 1]);
  if (table.w) boxes.push([table.x - table.w / 2, table.y - table.h / 2, table.x + table.w / 2, table.y + table.h / 2 + (table.r ? 2 : 0)]);
  if (table.rack) boxes.push([table.rack.x, table.rack.y, table.rack.x + table.rack.w, table.rack.y + table.rack.h]);
  const l = Math.min(...boxes.map((b) => b[0])) - PAD;
  const t = Math.min(...boxes.map((b) => b[1])) - PAD;
  const r = Math.max(...boxes.map((b) => b[2])) + PAD;
  const b = Math.max(...boxes.map((b) => b[3])) + PAD;
  return { x: Math.floor(l), y: Math.floor(t), w: Math.ceil(r - l), h: Math.ceil(b - t) };
}

// ---- the layout

const fail = (message) => new Error(`room: ${message}`);

/**
 * The room's layout from the config and the seats ({seat, name, alwaysOn, agents: [{id, name, model}]}, models already filled in).
 * Seats are taken in the config's order (the keys of `models`). Throws, in words, on a missing seat, a repeated agent id, an unknown
 * tier, a table with too many leads, or more seats than the room has tables.
 */
export function buildLayout({ config, seats }) {
  if (!config || typeof config !== "object") throw fail("no config");
  const project = typeof config.project === "string" ? config.project.trim() : "";
  if (!project) throw fail("room.config.json has no project name (`project`), which the room's sign shows");
  const cap = config.sessionCap;
  if (!Number.isInteger(cap) || cap < 1) throw fail("room.config.json has no session cap (`sessionCap`, a whole number)");
  const order = Object.keys(config.models ?? {});
  if (!order.length) throw fail("room.config.json lists no seats (`models`)");
  const bySeat = new Map(seats.map((s) => [s.seat, s]));
  for (const name of order) if (!bySeat.has(name)) throw fail(`no seat file for ${name} (.room/seats/${name}.json)`);

  const seen = new Set();
  for (const name of order) {
    const seat = bySeat.get(name);
    if (!Array.isArray(seat.agents) || !seat.agents.length) throw fail(`seat ${name} has no agents`);
    // Only the lead (the first agent) is placed, so only it is checked; the others are the seat file's roster of helpers, not drawn.
    for (const a of seat.agents.slice(0, 1)) {
      if (typeof a.id !== "string" || !a.id) throw fail(`seat ${name} has an agent with no id`);
      if (seen.has(a.id)) throw fail(`agent id ${a.id} is used twice`);
      seen.add(a.id);
      if (!MODELS.includes(a.model) || a.model === "human") throw fail(`agent ${a.id} (seat ${name}) has no known tier (${a.model})`);
    }
  }

  // Seats that share a table sit with their host, host first.
  const groups = new Map();
  for (const name of order) {
    const host = PLAN[name]?.joins && bySeat.has(PLAN[name].joins) && order.includes(PLAN[name].joins) ? PLAN[name].joins : name;
    if (!groups.has(host)) groups.set(host, []);
    if (name !== host) groups.get(host).push(name);
  }
  const hosts = order.filter((name) => groups.has(name));

  const taken = new Set();
  let nextFree = 0;
  const tables = [];
  const agents = [];
  let owner = null;
  for (const host of hosts) {
    const members = [host, ...groups.get(host)];
    const hint = PLAN[host]?.spot && !taken.has(PLAN[host].spot) ? PLAN[host] : null;
    let at;
    if (hint) {
      taken.add(hint.spot);
      at = SPOTS[hint.spot];
    } else {
      if (nextFree >= FREE_SPOTS.length) throw fail(`the room has no table left for seat ${host} (it seats ${Object.keys(SPOTS).length + FREE_SPOTS.length} teams)`);
      at = FREE_SPOTS[nextFree++];
    }
    const kind = hint?.kind ?? "rect";
    const crew = members.map((m) => ({ ...bySeat.get(m).agents[0], seat: m }));
    if (crew.length > CAP_AT[kind]) throw fail(`the ${host} table seats at most ${CAP_AT[kind]} leads (it has ${crew.length})`);
    const shape = furnish(kind, at, crew.length, { spares: hint?.spares ?? 2 });
    const table = {
      id: host,
      seats: members,
      label: hint?.label === false ? null : members.map((m) => bySeat.get(m).name || m).join(" + ").toUpperCase(),
      kind,
      x: at.x,
      y: at.y,
      w: shape.w,
      h: shape.h,
      r: shape.r,
      rack: shape.rack ?? null,
      monitors: Boolean(hint?.monitors),
      papers: Boolean(hint?.papers),
      sandbox: Boolean(hint?.sandbox),
      spares: shape.spares,
      rug: null,
    };
    crew.forEach((a, i) => agents.push({ id: a.id, name: a.name || a.id, model: a.model, seat: a.seat, table: host, ...shape.slots[i] }));
    if (hint?.owner) owner = { x: at.x, y: at.y + table.h / 2 + 21, table: host };
    if (kind !== "standing") {
      const people = [...shape.slots, ...shape.spares, ...(hint?.owner ? [owner] : [])];
      const [fill, edge] = RUGS[hint?.rug] ?? RUGS.neutral;
      table.rug = { ...rugAround(table, people), fill, edge };
    }
    tables.push(table);
  }

  const schemas = Object.fromEntries(["agents", "sessions", "events", "messages", "locks", "tasks"].map((c) => [c, SCHEMAS[c]]));
  return {
    v: 1,
    project,
    sign: `${project.toUpperCase()} HQ`,
    sessionCap: cap,
    timeZone: typeof config.timeZone === "string" && config.timeZone ? config.timeZone : "UTC",
    world: WORLD,
    brain: BRAIN,
    door: DOOR,
    corridors: CORRIDORS,
    approaches: APPROACHES,
    decor: DECOR,
    seats: order.map((name) => ({
      seat: name,
      name: bySeat.get(name).name || name,
      table: tables.find((t) => t.seats.includes(name)).id,
      alwaysOn: Boolean(bySeat.get(name).alwaysOn),
    })),
    tables,
    agents,
    owner,
    schemas,
  };
}

// ---- reading the repo's seats

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)\s*\}\}/g;

function lookup(config, path) {
  let value = config;
  for (const part of path.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** A seat's model string with its {{placeholder}} filled from the config (left as it is when the config has no string there). */
const fillModel = (text, config) => String(text ?? "").replace(PLACEHOLDER, (whole, path) => (typeof lookup(config, path) === "string" ? lookup(config, path) : whole));

/** "prod AI layer" → "Prod AI layer". */
const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The config and every configured seat, read from the repo at `root`, with each agent's model filled in. */
export async function readRoom(root = ROOT, { configPath, readText = (p) => readFile(p, "utf8"), load = loadConfig } = {}) {
  const config = await load(configPath ?? join(root, "room.config.json"));
  const seats = [];
  for (const seat of Object.keys(config.models ?? {})) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(seat)) throw fail(`${seat} is not a seat name`);
    let doc;
    try {
      doc = JSON.parse(await readText(join(root, SEATS_DIR, `${seat}.json`)));
    } catch (e) {
      throw fail(`${SEATS_DIR}/${seat}.json could not be read (${String(e?.message ?? e).split("\n")[0]})`);
    }
    let name = seat.replace(/-/g, " ");
    try {
      const heading = (await readText(join(root, SEATS_DIR, `${seat}.md`))).match(/^#\s*Seat:\s*(.+?)\s*$/m);
      if (heading) name = heading[1];
    } catch {
      // no instructions file: the seat's id names it
    }
    seats.push({
      seat,
      name: sentence(name),
      alwaysOn: Boolean(doc.alwaysOn),
      agents: (Array.isArray(doc.agents) ? doc.agents : []).map((a) => ({ id: a?.id, name: a?.name, model: fillModel(a?.model, config) })),
    });
  }
  return { config, seats };
}

// ---- the page

const BLOCK = /(<script type="application\/json" id="room-layout">)([\s\S]*?)(<\/script>)/;

/** `html` with its layout block holding `layout`. JSON is escaped so no value can end the script tag. */
export function injectLayout(html, layout) {
  if (!BLOCK.test(html)) throw fail(`the page has no <script type="application/json" id="room-layout"> block`);
  const json = JSON.stringify(layout).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return html.replace(BLOCK, (_, open, _old, close) => `${open}${json}${close}`);
}

/** The layout a page carries, or null when it has none. */
export function readLayoutBlock(html) {
  const m = BLOCK.exec(html);
  return m ? JSON.parse(m[2]) : null;
}

export async function run(argv, deps = {}) {
  const root = deps.root ?? ROOT;
  const out = deps.out ?? ((t) => process.stdout.write(`${t}\n`));
  const err = deps.err ?? ((t) => process.stderr.write(`${t}\n`));
  const readText = deps.readText ?? ((p) => readFile(p, "utf8"));
  const writeText = deps.writeText ?? ((p, t) => writeFile(p, t));
  let check = false;
  let configPath;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--check") check = true;
    else if (argv[i] === "--config" && argv[i + 1] && !argv[i + 1].startsWith("-")) configPath = argv[++i];
    else {
      err(USAGE);
      return 2;
    }
  }
  try {
    const { config, seats } = await readRoom(root, { configPath, readText, load: deps.loadConfig ?? loadConfig });
    const layout = buildLayout({ config, seats });
    const pagePath = join(root, PAGE);
    const html = await readText(pagePath);
    const next = injectLayout(html, layout);
    const what = `${layout.tables.length} tables, ${layout.agents.length} agents`;
    if (check) {
      if (next !== html) {
        err(`room: ${PAGE} is out of date; run node scripts/room/view/build.mjs`);
        return 1;
      }
      out(`room view: the layout is up to date (${what})`);
      return 0;
    }
    if (next !== html) await writeText(pagePath, next);
    out(`room view: ${next === html ? "the layout was already up to date" : "wrote the layout"} (${what})`);
    return 0;
  } catch (e) {
    err(String(e?.message ?? e).split("\n")[0]);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
