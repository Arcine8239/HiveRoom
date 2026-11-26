// node --test scripts/room/view/serve.test.mjs
// `room view` end to end: a real board folder, the real server, the real page in Chromium. The message board panel shows seeded
// messages, and a message written after the page opened appears without a reload. Skipped when Chromium is not installed.
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { Store } from "../lib/store.mjs";
import { createViewServer } from "./serve.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
let PLAYWRIGHT = process.env.ROOM_PLAYWRIGHT || "playwright";
const CHROMIUM = process.env.ROOM_CHROMIUM || "";
let pw = null;
try { pw = createRequire(import.meta.url)(PLAYWRIGHT); } catch { /* skipped below */ }
const skip = pw && (!CHROMIUM || existsSync(CHROMIUM)) ? false : "Playwright or its Chromium is not installed in this container";

let dir, server, store, browser, url;
before(async () => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), "room-serve-"));
  store = Store.init({ dir: join(dir, "board") });
  store.set("sessions", "s1", { id: "s1", seat: "planner", task: "t1", agents: ["pl"], started: new Date().toISOString(), state: "running" });
  store.set("agents", "pl", { id: "pl", seat: "planner", model: "deep", session: "s1", state: "working", activity: "planning" });
  store.set("messages", "m1", { task: "t1", from: "pl", to: "chief-of-staff", kind: "handoff", body: "t1 | pl → chief-of-staff | handoff | ready | - | - | route", rufloTask: "rf-1", at: new Date().toISOString() });
  server = createViewServer({ root: ROOT, boardDir: join(dir, "board"), pollMs: 100 });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await pw.chromium.launch({ ...(CHROMIUM ? { executablePath: CHROMIUM } : {}), args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });
});
after(async () => {
  await browser?.close();
  server?.closeAllConnections?.();
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("the page shows the message board and picks up a new message live", { skip }, async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector("#msglist li");
  assert.match(await page.textContent("#msglist"), /pl → chief-of-staff/);
  assert.match(await page.textContent("#msglist"), /Ruflo task rf-1/);
  assert.match(await page.textContent("#live"), /./);
  store.set("messages", "m2", { task: "t1", from: "be1", to: "verification", kind: "question", body: "t1 | be1 → verification | question | open | - | - | which db?", at: new Date().toISOString() });
  await page.waitForFunction(() => document.querySelectorAll("#msglist li").length === 2, null, { timeout: 8000 });
  assert.match(await page.textContent("#msglist"), /which db\?/);
  assert.deepEqual(errors, []);
  await page.close();
});

test("the server is read-only and serves only the board", { skip }, async () => {
  assert.equal((await fetch(url, { method: "POST" })).status, 405);
  assert.equal((await fetch(`${url}api/nope`)).status, 404);
  assert.equal((await fetch(`${url}../../etc/passwd`)).status, 404);
  const rows = await (await fetch(`${url}api/messages`)).json();
  assert.ok(rows.length >= 1);
});
