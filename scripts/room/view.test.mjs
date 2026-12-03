// node --test scripts/room/view.test.mjs
// The Room View page (view/index.html) in a real Chromium, wrapped the way the artifact host wraps it, with `window.claude`
// replaced by a fake board whose collections feed fixtures and can take new documents mid-test.
// Set ROOM_VIEW_SHOTS=<folder> to save screenshots of each width while it runs.
import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

const PAGE = new URL("../../view/index.html", import.meta.url);
let PLAYWRIGHT = process.env.ROOM_PLAYWRIGHT || "playwright";
const CHROMIUM = process.env.ROOM_CHROMIUM || "";
const SHOTS = process.env.ROOM_VIEW_SHOTS || "";
const EMPTY_TEXT = "The room is empty. Seats appear here when they start.";
const LONG_SIGN = "THE EXTRAORDINARILY LONG NAMED WIDGET COMPANY OF THE SOUTHERN HEMISPHERE HQ";

let playwright = null;
try {
  playwright = createRequire(import.meta.url)(PLAYWRIGHT);
} catch {
  // reported by `skip` below
}
const skip = playwright && (!CHROMIUM || existsSync(CHROMIUM)) ? false : "Playwright or its Chromium is not installed in this container";

let browser;
let dir;
let pageUrl;
let CAP; // the session cap the page carries (from the config it was built from), so the top bar's "Sessions n/CAP" is not tied to one project
let ZONE; // the time zone the page carries: "today" on the page is today in this zone, so the tests count days in it too
let longSignUrl;
before(async () => {
  if (skip) return;
  browser = await playwright.chromium.launch({ ...(CHROMIUM ? { executablePath: CHROMIUM } : {}), args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
  dir = await mkdtemp(join(tmpdir(), "room-view-"));
  const body = await readFile(PAGE, "utf8");
  const layout = JSON.parse(/<script type="application\/json" id="room-layout">([\s\S]*?)<\/script>/.exec(body)[1]);
  CAP = layout.sessionCap;
  ZONE = layout.timeZone;
  // The host's skeleton: doctype, charset and viewport, then the page as written.
  const wrap = (b) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>${b}</body></html>`;
  await writeFile(join(dir, "index.html"), wrap(body));
  pageUrl = pathToFileURL(join(dir, "index.html")).href;
  // The same page for a project with a very long name.
  const long = body.replace(/"sign":"[^"]*"/, `"sign":"${LONG_SIGN}"`);
  assert.notEqual(long, body, "the layout block has a sign");
  await writeFile(join(dir, "long-sign.html"), wrap(long));
  longSignUrl = pathToFileURL(join(dir, "long-sign.html")).href;
});
after(async () => {
  await browser?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

// ---- the fake board (runs inside the page, before its scripts)

function installFakeBoard({ mode, seed, delay = {}, cacheFirst = false }) {
  const cols = new Map(Object.entries(seed ?? {}).map(([c, docs]) => [c, new Map(Object.entries(docs))]));
  const subs = new Set();
  const writes = [];
  const full = Object.freeze({ fromCache: false, hasPendingWrites: false });
  const cached = Object.freeze({ fromCache: true, hasPendingWrites: false });
  const snapOf = (id, data) => Object.freeze({ id, exists: true, data: () => data, metadata: full });
  const compare = (op, a, b) =>
    ({ "==": a === b, "!=": a !== b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b, in: Array.isArray(b) && b.includes(a) })[op] ?? false;
  const write = (op, path) => async () => {
    writes.push(`${op} ${path}`);
  };
  function matched(q) {
    let docs = [...(cols.get(q.col) ?? new Map())].map(([id, data]) => ({ id, data }));
    for (const [f, op, v] of q.filters) docs = docs.filter((d) => compare(op, d.data?.[f], v));
    if (q.order) {
      const [f, dir] = q.order;
      docs.sort((a, b) => {
        const x = a.data?.[f];
        const y = b.data?.[f];
        if (x === y) return a.id < b.id ? -1 : 1;
        if (x === undefined) return 1;
        if (y === undefined) return -1;
        return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
      });
    } else docs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return q.lim ? docs.slice(0, q.lim) : docs;
  }
  function deliver(sub) {
    const docs = matched(sub.q);
    const changes = [];
    const ids = new Set(docs.map((d) => d.id));
    for (const [id, old] of sub.prev) if (!ids.has(id)) changes.push({ type: "removed", doc: old.snap, oldIndex: old.i, newIndex: -1 });
    const snaps = docs.map((d, i) => {
      const old = sub.prev.get(d.id);
      const snap = old && old.data === d.data ? old.snap : snapOf(d.id, d.data);
      if (!old) changes.push({ type: "added", doc: snap, oldIndex: -1, newIndex: i });
      else if (old.data !== d.data) changes.push({ type: "modified", doc: snap, oldIndex: old.i, newIndex: i });
      return snap;
    });
    sub.prev = new Map(docs.map((d, i) => [d.id, { data: d.data, snap: snaps[i], i }]));
    if (sub.delivered && !changes.length) return;
    sub.delivered = true;
    sub.next(Object.freeze({ docs: snaps, size: snaps.length, empty: !snaps.length, docChanges: () => changes, metadata: full }));
  }
  const docRef = (path) => ({
    id: path.split("/").pop(),
    path,
    get: async () => ({ id: path.split("/").pop(), exists: false, data: () => undefined, metadata: full }),
    set: write("set", path),
    update: write("update", path),
    delete: write("delete", path),
    acquire: write("acquire", path),
    onSnapshot: () => () => {},
  });
  function query(col, filters = [], order = null, lim = null) {
    const q = { col, filters, order, lim };
    return {
      where: (f, op, v) => query(col, [...filters, [f, op, v]], order, lim),
      orderBy: (f, dir = "asc") => query(col, filters, [f, dir], lim),
      limit: (n) => query(col, filters, order, n),
      get: async () => {
        const docs = matched(q).map((d) => snapOf(d.id, d.data));
        return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: full };
      },
      onSnapshot(next, error) {
        const sub = { q, next, error, prev: new Map(), delivered: false, ready: false };
        subs.add(sub);
        board.subscriptions.push(col);
        // A cache-first runtime hands over an empty, not-yet-definitive snapshot before the real one.
        if (cacheFirst) setTimeout(() => subs.has(sub) && next(Object.freeze({ docs: [], size: 0, empty: true, docChanges: () => [], metadata: cached })), 5);
        setTimeout(() => {
          sub.ready = true;
          if (subs.has(sub)) deliver(sub);
        }, delay[col] ?? 20);
        return () => subs.delete(sub);
      },
    };
  }
  const db = Object.freeze({
    collection: (path) => Object.assign(query(path), { path, doc: (id) => docRef(`${path}/${id}`), add: write("add", path) }),
    doc: (path) => docRef(path),
  });
  const board = {
    subscriptions: [],
    writes,
    putMany(col, entries) {
      if (!cols.has(col)) cols.set(col, new Map());
      for (const [id, data] of Object.entries(entries)) cols.get(col).set(id, Object.freeze({ ...data }));
      for (const s of subs) if (s.q.col === col && s.ready) deliver(s);
    },
    put(col, id, data) {
      board.putMany(col, { [id]: data });
    },
    fail(col, code) {
      for (const s of [...subs]) if (s.q.col === col) {
        subs.delete(s);
        s.error?.({ code, message: `fake ${code}` });
      }
    },
  };
  window.__fakeBoard = board;
  window.claude = Object.freeze({ use: async (name) => (mode === "db" && name === "db" ? db : null) });
}

// ---- fixtures

const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const SEED = {
  sessions: {
    "frontend-1": { id: "frontend-1", seat: "prod-frontend", task: "t17", agents: ["fe1", "fe2"], started: iso(3600e3), state: "running" },
    "orchestrator-1": { id: "orchestrator-1", seat: "orchestrator", task: "-", agents: ["orc"], started: iso(7200e3), state: "running" },
    "backend-1": { id: "backend-1", seat: "prod-backend", task: "t18", agents: ["be1"], started: iso(9000e3), state: "closed" },
  },
  agents: {
    fe1: { id: "fe1", seat: "prod-frontend", model: "deep", session: "frontend-1", state: "working", activity: "Building drag and drop for scheduler blocks." },
    fe2: { id: "fe2", seat: "prod-frontend", model: "standard", session: "frontend-1", state: "waiting", activity: "Waiting for the lead's block component." },
    orc: { id: "orc", seat: "orchestrator", model: "deep", session: "orchestrator-1", state: "talking", activity: "Turning your message into a request." },
    be1: { id: "be1", seat: "prod-backend", model: "standard", session: "backend-1", state: "working", activity: "Saving every commitment at setup." },
  },
  events: {
    // Before the page opened: counted, never replayed.
    "fe1-old": { agent: "fe1", kind: "map_read", detail: { scope: "apps/web/src/features/plan", files: 12, ktok: 4 }, at: iso(90e3) },
  },
  messages: {
    "t17-pm-old": { task: "t17", from: "pm", to: "fe1", kind: "handoff", body: "t17 | pm → fe1 | handoff | ready | - | - | build" },
  },
  locks: { deploy: { holder: null, since: null, branch: null } },
  tasks: { t20: { id: "t20", title: "Backend run", seat: "prod-backend", status: "queued", branch: "-", plan: "-", userApproved: true, lane: "full" } },
};
const sameDay = (a, b) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
  return f.format(a) === f.format(b);
};

// ---- helpers

async function open({ width = 1240, height = 900, mode = "db", seed = SEED, reducedMotion = "no-preference", delay, cacheFirst, init, url, waitReady = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion, deviceScaleFactor: 1 });
  await context.route(/^https?:\/\//, (route) => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e?.message ?? e)));
  page.on("console", (m) => m.type() === "error" && !/net::ERR_FAILED|Failed to load resource/.test(m.text()) && errors.push(m.text()));
  if (init) await page.addInitScript(init);
  await page.addInitScript(installFakeBoard, { mode, seed, delay, cacheFirst });
  await page.goto(url ?? pageUrl);
  if (waitReady) await page.waitForFunction(() => window.__room?.state().ready === true, null, { timeout: 5000 });
  else await page.waitForFunction(() => Boolean(window.__room), null, { timeout: 5000 });
  return { page, errors, close: () => context.close() };
}

const state = (page) => page.evaluate(() => window.__room.state());
const agent = async (page, id) => (await state(page)).agents.find((a) => a.id === id);
const frames = (page, n = 2) => page.evaluate((k) => new Promise((done) => {
  const step = (i) => (i ? requestAnimationFrame(() => step(i - 1)) : done()); step(k);
}), n);

/** Nothing went wrong: no page errors, no drawing layer threw, no piece of the room's logic threw. */
async function assertClean(page, errors) {
  assert.deepEqual(errors, []);
  const s = await state(page);
  assert.equal(s.drawError, null, "no drawing layer threw");
  assert.equal(s.logicError, null, "no piece of the room's logic threw");
}

/** Whether the canvas is drawn at its current size: its bitmap matches its box, and a grid of samples shows many colours. */
const painted = (page) =>
  page.evaluate(() => {
    const c = document.querySelector("#room");
    const box = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const sized = Math.abs(c.width - Math.round(box.width * dpr)) <= 1 && Math.abs(c.height - Math.round(box.height * dpr)) <= 1;
    const data = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const colours = new Set();
    let blank = 0;
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        const i = (Math.floor(((y + 0.5) / 24) * c.height) * c.width + Math.floor(((x + 0.5) / 24) * c.width)) * 4;
        if (data[i + 3] === 0) blank++;
        colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
      }
    }
    return { sized, colours: colours.size, blank, width: c.width, height: c.height };
  });

/** The pop-up's box lies inside the scene's box. */
async function popInside(page) {
  const pop = await page.locator("#pop").boundingBox();
  const scene = await page.locator("#scene").boundingBox();
  return pop.x >= scene.x - 1 && pop.y >= scene.y - 1 && pop.x + pop.width <= scene.x + scene.width + 1 && pop.y + pop.height <= scene.y + scene.height + 1;
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

// ---- the tests

test("laptop and phone widths: no page errors, and the canvas is painted again after every resize", { skip }, async () => {
  const { page, errors, close } = await open({ width: 1240 });
  try {
    await frames(page);
    let p = await painted(page);
    assert.ok(p.sized && p.blank === 0 && p.colours > 12, `laptop: ${JSON.stringify(p)}`);
    await shot(page, "laptop-1240");
    await page.setViewportSize({ width: 390, height: 844 });
    await frames(page);
    p = await painted(page);
    assert.ok(p.sized && p.blank === 0 && p.colours > 8, `phone: ${JSON.stringify(p)}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(wide <= 390, `no sideways page scroll at phone width (scrollWidth ${wide})`);
    assert.equal(await page.isVisible("#hint"), true, "a phone is told it can drag to look around");
    await shot(page, "phone-390");
    await page.setViewportSize({ width: 1240, height: 900 });
    await frames(page);
    p = await painted(page);
    assert.ok(p.sized && p.blank === 0 && p.colours > 12, `back to laptop: ${JSON.stringify(p)}`);
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("phone width pans by dragging the room sideways", { skip }, async () => {
  const { page, errors, close } = await open({ width: 390, height: 844 });
  try {
    const before = (await state(page)).camX;
    const box = await page.locator("#room").boundingBox();
    await page.mouse.move(box.x + 300, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 150, box.y + 205, { steps: 6 });
    await page.mouse.up();
    const later = (await state(page)).camX;
    assert.ok(later > before + 40, `the camera moved right (${before} → ${later})`);
    assert.equal(await page.isVisible("#pop"), false, "a drag is not a click");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("an empty board shows the designed empty room, with every seat asleep", { skip }, async () => {
  const { page, errors, close } = await open({ seed: {} });
  try {
    assert.equal((await page.locator("#empty").textContent()).trim(), EMPTY_TEXT);
    assert.equal(await page.isVisible("#empty"), true);
    const s = await state(page);
    assert.ok(s.agents.length > 10, "the seats are drawn");
    assert.ok(s.agents.every((a) => a.state === "off" && a.mode === "seat"), "nobody works or walks in an empty room");
    assert.match(s.hud, /^Sessions 0\/\d+ · 0 queued · Deploy lock free$/);
    await frames(page);
    const p = await painted(page);
    assert.ok(p.blank === 0 && p.colours > 12, "the room itself is still drawn");
    await shot(page, "empty-1240");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a malformed agents row is skipped; the other sprites still render", { skip }, async () => {
  const seed = structuredClone(SEED);
  seed.agents.fe2 = { id: "fe2", seat: "prod-frontend", model: "gpt-9", state: "working" }; // unknown model, no session or activity
  seed.agents.junk = { nonsense: true };
  const { page, errors, close } = await open({ seed });
  try {
    const s = await state(page);
    const by = Object.fromEntries(s.agents.map((a) => [a.id, a]));
    assert.equal(by.fe1.state, "work", "the good row is live");
    assert.equal(by.orc.state, "talk");
    assert.equal(by.fe2, undefined, "the bad row is ignored: no subagent sprite for it");
    assert.equal(s.empty, false);
    assert.equal(await page.isVisible("#empty"), false);
    await frames(page);
    assert.ok((await painted(page)).colours > 12);
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("an unknown or prototype-named agent state is shown as unknown, never as working", { skip }, async () => {
  const seed = structuredClone(SEED);
  seed.agents.fe2.state = "frobnicating";
  seed.agents.orc.state = "constructor";
  seed.agents.be1 = { ...seed.agents.be1, session: "frontend-1", state: "__proto__" };
  const { page, errors, close } = await open({ seed });
  try {
    const by = Object.fromEntries((await state(page)).agents.map((a) => [a.id, a]));
    assert.equal(by.fe2.state, "unknown");
    assert.equal(by.orc.state, "unknown");
    assert.equal(by.be1.state, "unknown");
    await page.focus("#roster button[data-id='orc']");
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    const text = await page.locator("#pop .state").textContent();
    assert.equal(text.trim(), "Unknown: constructor");
    assert.doesNotMatch(await page.locator("#pop").textContent(), /Working/);
    assert.match(await page.locator("#roster button[data-id='fe2']").textContent(), /unknown state frobnicating/);
    await frames(page);
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("board state drives the sprites, the top bar and the deploy lock", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    const s = await state(page);
    const by = Object.fromEntries(s.agents.map((a) => [a.id, a]));
    assert.equal(by.fe1.state, "work");
    assert.equal(by.fe2.state, "wait");
    assert.equal(by.be1.state, "off", "an agent whose session is closed goes grey (t13)");
    assert.equal(by.pl.state, "off", "a seat with no row has not started");
    assert.equal(s.hud, `Sessions 2/${CAP} · 1 queued · Deploy lock free`);
    assert.equal(s.walkers, 0, "the map read from before the page opened is not replayed");
    assert.equal(s.envelopes, 0, "nor is the old message");
    await page.evaluate(() => window.__fakeBoard.put("locks", "deploy", { holder: "integrator", since: new Date().toISOString(), branch: "x" }));
    await page.waitForFunction(() => window.__room.state().hud.endsWith("Deploy lock held"), null, { timeout: 1000 });
    assert.equal((await state(page)).lockHolder, "in");
    await page.evaluate(() => window.__fakeBoard.put("agents", "fe2", { id: "fe2", seat: "prod-frontend", model: "standard", session: "frontend-1", state: "working", activity: "Styling the move hints." }));
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "fe2").state === "work", null, { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("every desk shows only its lead; a subagent row pops up at its parent's desk, shows its facts, and fades out when done; extras get a +N badge", { skip }, async () => {
  const seed = structuredClone(SEED);
  seed.agents.fe2 = { id: "fe2", seat: "prod-frontend", model: "standard", session: "frontend-1", state: "working", activity: "Styling the move hints.", parent: "fe1", name: "Styler", updatedAt: iso(120e3) };
  const { page, errors, close } = await open({ seed });
  try {
    const lead = await agent(page, "fe1");
    let s = await state(page);
    assert.equal(s.agents.filter((a) => a.seat === "prod-frontend").length, 2, "the lead and its one subagent");
    const sub = await agent(page, "fe2");
    assert.ok(sub.guest && sub.parent === "fe1");
    assert.ok(Math.abs(sub.x - lead.x) < 60 && sub.y > lead.y, "it stands at its lead's desk, in front of it");
    await page.focus("#roster button[data-id='fe2']");
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    const pop = await page.locator("#pop").textContent();
    for (const w of ["Parent lead", "Styler", "Standard tier", "Styling the move hints.", "Running for", "Last update"]) assert.ok(pop.includes(w), `the pop-up says ${w}`);
    // Twelve more than the desk has places for: a +N badge, and nobody silently dropped.
    await page.evaluate(() => { for (let i = 0; i < 12; i++) window.__fakeBoard.put("agents", `x${i}`, { id: `x${i}`, seat: "prod-frontend", model: "light", session: "frontend-1", state: "working", activity: `job ${i}`, parent: "fe1", name: `Helper ${i}` }); });
    await page.waitForFunction(() => window.__room.state().overflow.length === 1, null, { timeout: 1000 });
    s = await state(page);
    assert.equal(s.agents.filter((a) => a.guest).length + s.overflow[0], 13, "every subagent has a place or is counted in the badge");
    // Done: it fades out, then is gone.
    await page.evaluate(() => window.__fakeBoard.put("agents", "fe2", { id: "fe2", seat: "prod-frontend", model: "standard", session: "frontend-1", state: "done", activity: "-", parent: "fe1", name: "Styler" }));
    await page.waitForFunction(() => !window.__room.state().agents.some((a) => a.id === "fe2"), null, { timeout: 2000 });
    // Its place goes to a waiting subagent: twelve are live, the desk has ten places.
    await page.waitForFunction(() => window.__room.state().overflow[0] === 2, null, { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("with Reduce Motion on, a finished subagent leaves at once", { skip }, async () => {
  const seed = structuredClone(SEED);
  seed.agents.fe2 = { id: "fe2", seat: "prod-frontend", model: "standard", session: "frontend-1", state: "working", activity: "x", parent: "fe1" };
  const { page, errors, close } = await open({ seed, reducedMotion: "reduce" });
  try {
    assert.ok(await agent(page, "fe2"));
    await page.evaluate(() => window.__fakeBoard.put("agents", "fe2", { id: "fe2", seat: "prod-frontend", model: "standard", session: "frontend-1", state: "closed", activity: "x", parent: "fe1" }));
    await page.waitForFunction(() => !window.__room.state().agents.some((a) => a.id === "fe2"), null, { timeout: 500 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("the top bar counts a session toward the cap only while it is running or closing, the same rule as the room rules and the chief of staff (final review M8)", { skip }, async () => {
  const at = (state) => ({ seat: "prod-frontend", task: "t17", agents: [], started: iso(3600e3), state });
  const sessions = Object.fromEntries(
    ["running", "closing", "done", "closed", "working", "queued", "RUNNING", ""].map((state, i) => [`s${i}`, { id: `s${i}`, ...at(state) }]),
  );
  const { page, errors, close } = await open({ seed: { ...SEED, sessions } });
  try {
    const s = await state(page);
    assert.equal(s.hud, `Sessions 3/${CAP} · 2 queued · Deploy lock free`, "(the queued session and the queued task are two queued tasks) running, closing and RUNNING count; done, closed, a state nobody defined, queued and an empty one do not");
    // A running session finishing takes it off the count at once.
    await page.evaluate(() => window.__fakeBoard.put("sessions", "s0", { id: "s0", seat: "prod-frontend", task: "t17", agents: [], started: new Date().toISOString(), state: "done" }));
    await page.waitForFunction(() => window.__room.state().hud.startsWith("Sessions 2/"), null, { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("the room claims nothing until each feed has answered in full", { skip }, async () => {
  // locks and tasks answer late, and every feed first hands over an empty cached snapshot.
  const { page, errors, close } = await open({ delay: { locks: 700, tasks: 700 }, cacheFirst: true, waitReady: false });
  try {
    await page.waitForFunction(() => window.__room.state().hud.startsWith("Sessions 2/"), null, { timeout: 2000 });
    let s = await state(page);
    assert.equal(s.ready, false, "not ready while locks and tasks are still out");
    assert.equal(s.hud, `Sessions 2/${CAP} · – queued · Deploy lock unknown`, "only what is known is shown");
    assert.equal(await page.isVisible("#empty"), false, "an empty cached snapshot never shows the empty room");
    await page.waitForFunction(() => window.__room.state().ready === true, null, { timeout: 2000 });
    s = await state(page);
    assert.equal(s.hud, `Sessions 2/${CAP} · 1 queued · Deploy lock free`);
    assert.equal(s.status, "live");
    // A listener the platform revokes: the top bar and the cards follow at once.
    await page.evaluate(() => window.__fakeBoard.fail("agents", "revoked"));
    s = await state(page);
    assert.equal(s.status, "absent");
    assert.equal(s.hud, `Sessions –/${CAP} · – queued · Deploy lock unknown`);
    assert.equal(await page.isVisible("#offline"), true);
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a failed listener marks the room as not updating, and what it fed as unknown", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.evaluate(() => window.__fakeBoard.fail("locks", "resource_exhausted"));
    const s = await state(page);
    assert.equal(s.status, "stalled");
    assert.equal(s.hud, `Sessions 2/${CAP} · 1 queued · Deploy lock unknown`);
    assert.match(await page.locator("#live").textContent(), /Not updating/);
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a new map_read event for fe1 starts its walk to the brain within a second", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.waitForTimeout(300);
    assert.equal((await agent(page, "fe1")).mode, "seat", "no walk before the event");
    const t0 = Date.now();
    await page.evaluate(() =>
      window.__fakeBoard.put("events", "fe1-new", { agent: "fe1", kind: "map_read", detail: { scope: "apps/web/src/features/plan", files: 9, ktok: 3 }, at: new Date().toISOString() }),
    );
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "fe1").mode === "go", null, { timeout: 1000, polling: 25 });
    assert.ok(Date.now() - t0 < 1000);
    const start = await agent(page, "fe1");
    await page.waitForTimeout(400);
    const moved = await agent(page, "fe1");
    assert.ok(moved.x !== start.x || moved.y !== start.y, "it is walking");
    assert.equal(moved.reads, sameDay(NOW - 90e3, Date.now()) ? 2 : 1, "today's map reads count both reads");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("an event stamped by a clock that runs behind still animates", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.evaluate(() =>
      window.__fakeBoard.put("events", "fe1-skew", { agent: "fe1", kind: "map_read", detail: { scope: "x" }, at: new Date(Date.now() - 30_000).toISOString() }),
    );
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "fe1").mode === "go", null, { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("an odd event row can't drop the good event that arrives with it, or stop the loop", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.evaluate(() =>
      window.__fakeBoard.putMany("events", {
        // Schema-valid, but its scope can't be turned into text.
        "be1-odd": { agent: "be1", kind: "map_read", detail: { scope: [{ toString: 1 }] }, at: new Date(Date.now() - 10).toISOString() },
        "fe1-good": { agent: "fe1", kind: "map_read", detail: { scope: "apps/web/src/features/plan" }, at: new Date().toISOString() },
      }),
    );
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "fe1").mode === "go", null, { timeout: 1000 });
    const t1 = (await state(page)).ticks;
    await page.waitForTimeout(300);
    assert.ok((await state(page)).ticks > t1, "the loop keeps running");
    // Pause and play: the loop restarts.
    await page.click("#play");
    await page.click("#play");
    const t2 = (await state(page)).ticks;
    await page.waitForTimeout(300);
    assert.ok((await state(page)).ticks > t2, "the loop runs again after Pause and Play");
    // The brain's pop-up shows the odd read without breaking.
    await page.focus("#roster button[data-id='brain']");
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a burst of map reads never sends more than three bots walking at once", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.evaluate(() => {
      const ids = ["fe1", "fe2", "orc", "be1", "be2", "be3", "info1", "info2", "vf", "rs"];
      ids.forEach((id, i) => window.__fakeBoard.put("events", `${id}-burst`, { agent: id, kind: "map_read", detail: { scope: "x" }, at: new Date(Date.now() + i).toISOString() }));
    });
    let most = 0;
    for (let i = 0; i < 12; i++) {
      const s = await state(page);
      most = Math.max(most, s.walkers);
      await page.waitForTimeout(100);
    }
    assert.ok(most >= 1 && most <= 3, `walkers at once: ${most}`);
    assert.ok((await state(page)).queue > 0, "the rest wait their turn");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a new message flies an envelope; a deploy event sends a parcel out the door", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.evaluate(() =>
      window.__fakeBoard.put("messages", "t17-fe1-new", { task: "t17", from: "fe1", to: "verification", kind: "handoff", body: "t17 | fe1 → verification | handoff | ready | - | - | verify" }),
    );
    await page.waitForFunction(() => window.__room.state().envelopes > 0, null, { timeout: 1000 });
    await page.evaluate(() => window.__fakeBoard.put("events", "in-deploy", { agent: "in", kind: "deploy", detail: { branch: "x" }, at: new Date().toISOString() }));
    await page.waitForFunction(() => window.__room.state().parcels > 0, null, { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("clicking a sprite opens the in-scene pop-up with its name, model, team, state, activity, session and map reads", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    const fe1 = await agent(page, "fe1");
    const box = await page.locator("#room").boundingBox();
    await page.mouse.click(box.x + fe1.screen.x, box.y + fe1.screen.y);
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    const text = await page.locator("#pop").textContent();
    for (const part of ["Frontend lead", "Deep tier", "Prod frontend", "Working", "Building drag and drop for scheduler blocks.", "frontend-1", "Map reads today"]) {
      assert.ok(text.includes(part), `the pop-up shows "${part}" (got: ${text})`);
    }
    const reads = sameDay(NOW - 90e3, Date.now()) ? "1" : "0";
    assert.equal((await page.locator("#pop [data-fact='Map reads today']").textContent()).trim(), reads);
    assert.ok(await popInside(page), "the pop-up stays inside the room");
    await shot(page, "popup-1240");
    await page.keyboard.press("Escape");
    assert.equal(await page.isVisible("#pop"), false, "Escape closes it");
    // The brain has a pop-up too.
    const s = await state(page);
    await page.mouse.click(box.x + s.brain.x, box.y + s.brain.y);
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    assert.match(await page.locator("#pop").textContent(), /Graphify/);
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a very long activity keeps the pop-up inside the room, at phone and laptop widths", { skip }, async () => {
  const seed = structuredClone(SEED);
  seed.agents.orc.activity = "Turning the user's message into a request. ".repeat(24).trim(); // over 1,000 characters
  for (const [width, height] of [[390, 844], [1240, 900]]) {
    const { page, errors, close } = await open({ width, height, seed });
    try {
      await page.focus("#roster button[data-id='orc']");
      await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
      await frames(page);
      assert.ok(await popInside(page), `the pop-up stays inside the room at ${width} wide`);
      if (width === 390) await shot(page, "popup-long-390");
      await assertClean(page, errors);
    } finally {
      await close();
    }
  }
});

test("the keyboard reaches every agent: tabbing into the room opens each one's pop-up", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    await page.focus("#roster button[data-id='fe1']");
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    assert.match(await page.locator("#pop").textContent(), /Frontend lead/);
    await page.keyboard.press("Tab");
    assert.doesNotMatch(await page.locator("#pop").textContent(), /Frontend lead/, "the next agent's pop-up follows the focus");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("with Reduce Motion on: a still frame and a Play animations button", { skip }, async () => {
  const { page, errors, close } = await open({ reducedMotion: "reduce" });
  try {
    assert.equal(await page.isVisible("#play"), true);
    assert.equal((await page.locator("#play").textContent()).trim(), "Play animations");
    assert.equal((await state(page)).playing, false);
    const grab = () => page.evaluate(() => document.querySelector("#room").toDataURL());
    const a = await grab();
    await page.waitForTimeout(600);
    assert.equal(await grab(), a, "nothing moves");
    await page.evaluate(() => window.__fakeBoard.put("events", "fe1-still", { agent: "fe1", kind: "map_read", detail: { scope: "x" }, at: new Date().toISOString() }));
    await page.waitForTimeout(300);
    assert.equal((await agent(page, "fe1")).mode, "seat", "a still room doesn't walk");
    await shot(page, "reduced-motion-1240");
    await page.click("#play");
    assert.equal((await state(page)).playing, true);
    assert.equal((await page.locator("#play").textContent()).trim(), "Pause animations");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("with Reduce Motion on, a resize repaints the still frame at the new size", { skip }, async () => {
  const { page, errors, close } = await open({ reducedMotion: "reduce" });
  try {
    const grab = () => page.evaluate(() => document.querySelector("#room").toDataURL());
    for (const [width, height] of [[390, 844], [800, 900], [1240, 900]]) {
      await page.setViewportSize({ width, height });
      await frames(page);
      const p = await painted(page);
      assert.ok(p.sized && p.blank === 0 && p.colours > 8, `${width}: ${JSON.stringify(p)}`);
      const a = await grab();
      await page.waitForTimeout(300);
      assert.equal(await grab(), a, `still at ${width}`);
    }
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a browser without roundRect still paints the room", { skip }, async () => {
  const { page, errors, close } = await open({ init: () => { delete CanvasRenderingContext2D.prototype.roundRect; } });
  try {
    assert.equal(await page.evaluate(() => typeof document.createElement("canvas").getContext("2d").roundRect), "undefined");
    await frames(page, 3);
    const p = await painted(page);
    assert.ok(p.sized && p.blank === 0 && p.colours > 12, JSON.stringify(p));
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a long project name stays on its sign", { skip }, async () => {
  for (const width of [1240, 390]) {
    const { page, errors, close } = await open({ width, height: 900, url: longSignUrl });
    try {
      await frames(page);
      const { sign } = await state(page);
      assert.ok(sign && sign.width <= sign.room + 0.5, `the text fits the plate at ${width} wide: ${JSON.stringify(sign)}`);
      assert.ok(sign.text.endsWith("…"), "it is cut, and says so");
      await assertClean(page, errors);
    } finally {
      await close();
    }
  }
});

test("when the board can't be read here, a calm note sits over the empty room", { skip }, async () => {
  const { page, errors, close } = await open({ mode: "none" });
  try {
    assert.equal(await page.isVisible("#offline"), true);
    assert.match(await page.locator("#offline").textContent(), /can.t be read in this view/);
    assert.equal(await page.isVisible("#empty"), false, "it doesn't claim the room is empty");
    assert.equal(await page.locator("#hud").textContent(), `Sessions –/${CAP} · – queued · Deploy lock unknown`, "nor that the lock is free");
    const s = await state(page);
    assert.ok(s.agents.every((a) => a.state === "off"));
    await frames(page);
    assert.ok((await painted(page)).colours > 12, "the room is still drawn under the note");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("the page subscribes once per query, keeps every unsubscribe, and never writes", { skip }, async () => {
  const { page, errors, close } = await open();
  try {
    // Use the page: open pop-ups, pause and play, take new rows.
    await page.focus("#roster button[data-id='fe1']");
    await page.focus("#roster button[data-id='brain']");
    await page.click("#play");
    await page.click("#play");
    await page.evaluate(() => {
      window.__fakeBoard.put("events", "fe1-w", { agent: "fe1", kind: "map_read", detail: { scope: "x" }, at: new Date().toISOString() });
      window.__fakeBoard.put("messages", "m-w", { task: "t1", from: "pm", to: "fe1", kind: "handoff", body: "t1 | pm → fe1 | handoff | - | - | - | -" });
      window.__fakeBoard.put("locks", "deploy", { holder: "integrator", since: new Date().toISOString(), branch: "x" });
    });
    await page.waitForTimeout(300);
    const subs = await page.evaluate(() => window.__fakeBoard.subscriptions);
    assert.deepEqual([...subs].sort(), ["agents", "events", "locks", "messages", "sessions", "tasks"]);
    assert.equal((await state(page)).subscriptions, 6, "every unsubscribe is kept");
    assert.deepEqual(await page.evaluate(() => window.__fakeBoard.writes), [], "no set, update, delete, add or acquire");
    await assertClean(page, errors);
  } finally {
    await close();
  }
});

test("a bot sleeps only when it has finished in a session still open, and goes grey once that session is closed (t13); a stale row's running session wins, and messages say working or waiting", { skip }, async () => {
  const seed = structuredClone(SEED);
  // pm's row still names its old, closed session, but the new running prod-manager session lists pm (the 21 Oct "prod shows sleeping" case).
  seed.sessions["pm-old"] = { id: "pm-old", seat: "prod-manager", task: "t2", agents: ["pm", "pm1"], started: iso(9000e3), state: "closed" };
  seed.sessions["pm-new"] = { id: "pm-new", seat: "prod-manager", task: "t2", agents: ["pm", "pm1"], started: iso(600e3), state: "running" };
  seed.agents.pm = { id: "pm", seat: "prod-manager", model: "deep", session: "pm-old", state: "resting", activity: "Handed off." };
  // pm1 has no row at all, but the running session lists it.
  // in labels itself resting while its session runs: it has finished its work, so it sleeps (t13).
  seed.sessions["in-1"] = { id: "in-1", seat: "integrator", task: "t2", agents: ["in"], started: iso(900e3), state: "running" };
  seed.agents.in = { id: "in", seat: "integrator", model: "standard", session: "in-1", state: "resting", activity: "-" };
  // prod-manager's newest message is one it sent: it waits on the chief of staff.
  const stamp = (ms) => iso(ms).replace(/\.\d{3}Z$/, "Z");
  seed.messages[`t2-chief-of-staff-${stamp(300e3)}`] = { task: "t2", from: "chief-of-staff", to: "prod-manager", kind: "handoff", body: "t2 | cos → pm | handoff | - | - | - | go" };
  seed.messages[`t2-prod-manager-${stamp(120e3)}`] = { task: "t2", from: "prod-manager", to: "chief-of-staff", kind: "question", body: "t2 | pm → cos | question | - | - | - | ?" };
  const { page, errors, close } = await open({ seed });
  try {
    const by = Object.fromEntries((await state(page)).agents.map((a) => [a.id, a]));
    assert.equal(by.pm.state, "wait", "pm's session is running, and its seat sent the last message");
    assert.equal(by.in.state, "rest", "resting on its own row while its session is open: finished, Z's");
    assert.equal(by.be1.state, "off", "a closed session goes grey");
    await page.focus("#roster button[data-id='pm']");
    await page.waitForSelector("#pop:not([hidden])", { timeout: 1000 });
    assert.match(await page.locator("#pop").textContent(), /pm-new \(running\)/);
    // A message to the seat, newer than its question: it is working again.
    await page.evaluate((id) => window.__fakeBoard.put("messages", id, { task: "t2", from: "chief-of-staff", to: "prod-manager", kind: "reply", body: "t2 | cos → pm | reply | - | - | - | yes" }), `t2-chief-of-staff-${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}`);
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "pm").state === "work", null, { timeout: 1000 });
    // Its session handing off puts it to sleep.
    await page.evaluate(() => window.__fakeBoard.put("sessions", "pm-new", { id: "pm-new", seat: "prod-manager", task: "t2", agents: ["pm", "pm1"], started: new Date().toISOString(), state: "done" }));
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "pm").state === "rest", null, { timeout: 1000 });
    // Archiving it turns it grey.
    await page.evaluate(() => window.__fakeBoard.put("sessions", "pm-new", { id: "pm-new", seat: "prod-manager", task: "t2", agents: ["pm", "pm1"], started: new Date().toISOString(), state: "closed" }));
    await page.waitForFunction(() => window.__room.state().agents.find((a) => a.id === "pm").state === "off", null, { timeout: 1000 });
    await assertClean(page, errors);
  } finally {
    await close();
  }
});
