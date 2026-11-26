#!/usr/bin/env node
// `room view`: serves the Room View (view/index.html) and the message board from the room's board folder, on 127.0.0.1.
//   room view [--port 4747] [--open] [--sync 5]      --sync N: in git mode, fetch the board every N seconds (default 5)
// The page is unchanged: a small shim (view/shim.js) gives it the board through /api/<collection> and a server-sent-events feed.
// Read-only. Plain Node 22, no dependencies.
import { createServer } from "node:http";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COLLECTIONS } from "../lib/board.mjs";
import { Store } from "../lib/store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A cheap fingerprint of one collection: file names and mtimes. */
function fingerprint(dir, col) {
  const d = join(dir, col);
  if (!existsSync(d)) return "";
  return readdirSync(d).map((f) => { try { return `${f}:${statSync(join(d, f)).mtimeMs}`; } catch { return f; } }).join("|");
}

export function createViewServer({ root, boardDir, syncSeconds = 5, pollMs = 700 }) {
  const store = new Store({ dir: boardDir });
  const page = () => readFileSync(join(root, "view/index.html"), "utf8");
  const shim = () => readFileSync(join(HERE, "shim.js"), "utf8");
  const clients = new Set();
  let last = {};
  const tick = () => {
    const changed = [];
    for (const c of COLLECTIONS) {
      const f = fingerprint(boardDir, c);
      if (f !== last[c]) { if (c in last) changed.push(c); last[c] = f; }
    }
    if (changed.length) for (const res of clients) res.write(`event: change\ndata: ${JSON.stringify(changed)}\n\n`);
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (code, type, body) => { res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'" }); res.end(body); };
    if (req.method !== "GET") return send(405, "text/plain", "read-only");
    if (url.pathname === "/" || url.pathname === "/index.html") {
      // the shim must run before the page's own scripts
      return send(200, "text/html; charset=utf-8", page().replace("<main>", '<script src="/shim.js"></script>\n<main>'));
    }
    if (url.pathname === "/shim.js") return send(200, "text/javascript", shim());
    if (url.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    const m = /^\/api\/([a-z]+)$/.exec(url.pathname);
    if (m && COLLECTIONS.includes(m[1])) return send(200, "application/json", JSON.stringify(store.list(m[1], { sync: false })));
    send(404, "text/plain", "not found");
  });
  let timers = [];
  server.on("listening", () => {
    timers.push(setInterval(tick, pollMs));
    if (store.mode === "git") timers.push(setInterval(() => { try { store.sync(); } catch { /* offline: keep the last copy */ } }, syncSeconds * 1000));
  });
  server.on("close", () => timers.forEach(clearInterval));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
  const root = process.env.ROOM_ROOT || process.cwd();
  const boardDir = process.env.ROOM_BOARD_DIR || join(root, ".room/board");
  if (!existsSync(join(boardDir, ".mode"))) { console.error("room view: no board yet. Run `room board init` first."); process.exit(1); }
  const port = Number(opt("port", 4747));
  const server = createViewServer({ root, boardDir, syncSeconds: Number(opt("sync", 5)) });
  server.listen(port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log(`Room View: ${url}  (Ctrl-C to stop)`);
    if (argv.includes("--open")) spawn(process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open", process.platform === "win32" ? ["/c", "start", url] : [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  });
}
