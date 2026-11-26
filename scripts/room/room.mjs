#!/usr/bin/env node
// The `room` command: the one interface every seat and skill uses, whatever AI runs it (docs/CLI.md is the contract).
// Plain Node 22, no dependencies. `main(argv, env)` returns the exit code, for the tests.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { formatMessage } from "./lib/board.mjs";
import { parseArgs } from "./lib/args.mjs";
import { runChecks } from "./lib/check.mjs";
import { parseEvents } from "./lib/events.mjs";
import { capture, hasTmux, kill, nudge, startCommand, startInTmux } from "./lib/launch.mjs";
import { appendLedger, checkBash, checkRead, filesNamed } from "./lib/readguard.mjs";
import { BoardError, Store } from "./lib/store.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = "usage: room <board|msg|task|session|agent|event|read|guard|check|spawn|seat|ship|view|sweep|maintain|hook|cost> ... (see docs/CLI.md)";

class Usage extends Error {}

const now = () => new Date().toISOString();
const stamp = () => now().replace(/[-:]/g, "").replace(/\.\d+/, "") + Math.random().toString(36).slice(2, 5);
const list = (v) => (v === undefined || v === true || v === "-" ? [] : String(v).split(",").map((s) => s.trim()).filter(Boolean));

export function findRoot(cwd, env = process.env) {
  if (env.ROOM_ROOT) return resolve(env.ROOM_ROOT);
  let d = resolve(cwd);
  for (;;) {
    if (existsSync(join(d, "room.config.json")) || existsSync(join(d, ".room"))) return d;
    const up = dirname(d);
    if (up === d) return resolve(cwd);
    d = up;
  }
}

function loadJson(p, fallback) {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function context(cwd, env) {
  const root = findRoot(cwd, env);
  const config = loadJson(join(root, "room.config.json"), {});
  const boardDir = env.ROOM_BOARD_DIR ? resolve(env.ROOM_BOARD_DIR) : join(root, ".room/board");
  const actor = env.ROOM_AGENT || env.ROOM_SESSION || "room";
  return { root, config, boardDir, actor, launchers: loadJson(join(HERE, "launchers.json"), {}), store: () => new Store({ dir: boardDir, branch: config.board?.branch ?? "room-board", actor }) };
}

function data(a) {
  if (a.file) return JSON.parse(readFileSync(a.file, "utf8"));
  if (typeof a.json === "string") return JSON.parse(a.json);
  throw new Usage("give the record with --json '<data>' or --file <path>");
}

const need = (a, ...keys) => {
  for (const k of keys) if (a[k] === undefined || a[k] === true) throw new Usage(`--${k} is required`);
};

function print(out, v, json, plain) {
  out(json ? JSON.stringify(v, null, 2) : plain(v));
}

function passthrough(script, args, ctx, io) {
  const r = spawnSync(process.execPath, [join(HERE, script), ...args], { cwd: ctx.root, stdio: "inherit", env: { ...process.env, ROOM_ROOT: ctx.root } });
  return r.status ?? 1;
}

export async function main(argv, env = process.env, io = {}) {
  const out = io.out ?? ((t) => process.stdout.write(`${t}\n`));
  const err = io.err ?? ((t) => process.stderr.write(`${t}\n`));
  const cwd = io.cwd ?? process.cwd();
  try {
    const [cmd, sub, ...rest] = argv;
    if (!cmd || cmd === "help" || cmd === "--help") {
      out(USAGE);
      return cmd ? 0 : 2;
    }
    const ctx = context(cwd, env);
    const a = parseArgs([sub, ...rest].filter((x) => x !== undefined));
    const json = !!a.json && typeof a.json === "boolean";
    const asJson = !!a.asJson || json;

    switch (cmd) {
      case "board": {
        const op = a._.shift();
        if (op === "init") {
          const remote = a.git === true ? spawnSync("git", ["remote", "get-url", "origin"], { cwd: ctx.root, encoding: "utf8" }).stdout.trim() : a.git;
          const s = Store.init({ dir: ctx.boardDir, mode: a.git ? "git" : "local", remote, branch: ctx.config.board?.branch ?? "room-board", actor: ctx.actor });
          out(`board ready (${s.mode}) at ${ctx.boardDir}`);
          return 0;
        }
        const s = ctx.store();
        if (op === "sync") {
          s.sync();
          out("synced");
          return 0;
        }
        const [col, id] = a._;
        if (op === "get") {
          const r = s.get(col, id);
          if (!r) throw new BoardError(`${col}/${id} not found`, "missing");
          print(out, r, true, () => "");
          return 0;
        }
        if (op === "set") return (print(out, s.set(col, id, data({ ...a, json: a.jsonData ?? a.json })), true, () => ""), 0);
        if (op === "update") {
          need(a, "ifVersion");
          print(out, s.update(col, id, data(a), { ifVersion: a.ifVersion }), true, () => "");
          return 0;
        }
        if (op === "delete") return (out(String(s.delete(col, id))), 0);
        if (op === "list") {
          const rows = s.list(col, { where: a.where, order: a.order, desc: !!a.desc, limit: a.limit ? Number(a.limit) : undefined });
          print(out, rows, true, () => "");
          return 0;
        }
        if (op === "acquire") {
          need(a, "holder");
          const name = String(col).replace(/^locks\//, "") === col ? col : String(col).replace(/^locks\//, "");
          const r = s.acquire(id ? id : name, a.holder, a.branch ? { branch: a.branch } : {});
          out(JSON.stringify(r));
          return r.ok ? 0 : 1;
        }
        if (op === "release") {
          need(a, "holder");
          out(JSON.stringify(s.release(id ? id : String(col).replace(/^locks\//, ""), a.holder)));
          return 0;
        }
        throw new Usage("board: init | sync | get | set | update | list | delete | acquire | release");
      }

      case "msg": {
        const op = a._.shift();
        const s = ctx.store();
        if (op === "send") {
          need(a, "task", "from", "to", "kind");
          const files = list(a.files);
          const body = formatMessage({ task: a.task, from: a.from, to: a.to, kind: a.kind, status: a.status, files, blockers: list(a.blockers), next: a.next });
          const id = `${a.task}-${a.from}-${stamp()}`;
          const rec = { task: a.task, from: a.from, to: a.to, kind: a.kind, body, files, at: now() };
          if (a.ruflo) rec.rufloTask = String(a.ruflo);
          const r = s.set("messages", id, rec);
          const sessions = s.list("sessions", { sync: false }).filter((x) => x.id === a.to || x.data.seat === a.to).filter((x) => ["running", "closing"].includes(x.data.state));
          let nudged = 0;
          for (const x of sessions) if (nudge(ctx.launchers, x.data, `New room message ${id}: run \`room msg inbox --to ${a.to}\` and act on it.`)) nudged++;
          out(`sent ${r.id} (${nudged} of ${sessions.length} session(s) nudged)${nudged < sessions.length || !sessions.length ? "; the receiver reads it with `room msg inbox`" : ""}`);
          return 0;
        }
        if (op === "inbox") {
          need(a, "to");
          const seats = new Set([a.to]);
          const sess = s.get("sessions", a.to);
          if (sess) seats.add(sess.data.seat);
          let rows = s.list("messages", { order: "at" }).filter((m) => seats.has(m.data.to));
          if (a.since) rows = rows.filter((m) => m.data.at > a.since);
          if (a.unread) rows = rows.filter((m) => !(m.data.ack ?? []).includes(a.to));
          print(out, rows, asJson, (r) => r.map((m) => `${m.id}  ${m.data.body}${m.data.rufloTask ? `  [ruflo ${m.data.rufloTask}]` : ""}`).join("\n") || "(no messages)");
          return 0;
        }
        if (op === "ack") {
          need(a, "by");
          const id = a._[0];
          const m = s.get("messages", id);
          if (!m) throw new BoardError(`message ${id} not found`, "missing");
          s.update("messages", id, { ack: [...new Set([...(m.data.ack ?? []), a.by])] }, { ifVersion: m.version });
          out("acked");
          return 0;
        }
        throw new Usage("msg: send | inbox | ack");
      }

      case "task": {
        const op = a._.shift();
        const s = ctx.store();
        if (op === "create") {
          need(a, "id", "title", "seat");
          const rec = { id: a.id, title: a.title, seat: a.seat, status: a.status ?? "queued", branch: a.branch ?? "-", plan: a.plan ?? "-", userApproved: a.approved === true || a.approved === "true", lane: a.lane ?? "full" };
          if (a.ruflo) rec.rufloTask = String(a.ruflo);
          if (rec.status !== "queued" && !rec.rufloTask) throw new BoardError("a task past queued needs --ruflo <Ruflo task id>", "invalid");
          if (a.request) rec.request = a.request;
          if (a.userWords) rec.userWords = a.userWords;
          return (print(out, s.set("tasks", a.id, rec), true, () => ""), 0);
        }
        if (op === "list") {
          let rows = s.list("tasks");
          if (a.status) rows = rows.filter((t) => t.data.status === a.status);
          if (a.mine) rows = rows.filter((t) => t.data.seat === ctx.actor || t.data.seat === env.ROOM_SEAT);
          print(out, rows, asJson, (r) => r.map((t) => `${t.id}  ${t.data.status}  ${t.data.seat}  ${t.data.branch}  ${t.data.title}${t.data.rufloTask ? `  [ruflo ${t.data.rufloTask}]` : ""}`).join("\n") || "(no tasks)");
          return 0;
        }
        const id = a._[0];
        const t = s.get("tasks", id);
        if (!t) throw new BoardError(`task ${id} not found`, "missing");
        if (op === "assign") {
          need(a, "seat", "ruflo");
          print(out, s.update("tasks", id, { seat: a.seat, rufloTask: String(a.ruflo), status: t.data.status === "queued" ? "assigned" : t.data.status }, { ifVersion: t.version }), true, () => "");
          return 0;
        }
        if (op === "status" || op === "complete") {
          const status = op === "complete" ? "done" : a._[1];
          if (!status) throw new Usage("task status <id> <status>");
          if (status !== "queued" && !t.data.rufloTask) throw new BoardError(`task ${id} has no rufloTask: assign it with \`room task assign ${id} --seat <seat> --ruflo <id>\` first`, "invalid");
          print(out, s.update("tasks", id, { status }, { ifVersion: t.version }), true, () => "");
          return 0;
        }
        throw new Usage("task: create | list | assign | status | complete");
      }

      case "session": {
        const op = a._.shift();
        const s = ctx.store();
        if (op === "register") {
          need(a, "id", "seat");
          const rec = { id: a.id, seat: a.seat, task: a.task ?? "-", agents: list(a.agents), started: now(), state: a.state ?? "running" };
          if (a.launcher) rec.launcher = a.launcher;
          if (a.handle) rec.handle = a.handle;
          const cur = s.get("sessions", a.id);
          print(out, cur ? s.update("sessions", a.id, rec, { ifVersion: cur.version }) : s.set("sessions", a.id, rec), true, () => "");
          return 0;
        }
        if (op === "list") {
          let rows = s.list("sessions");
          if (a.state) rows = rows.filter((x) => x.data.state === a.state);
          print(out, rows, asJson, (r) => r.map((x) => `${x.id}  ${x.data.seat}  ${x.data.state}  ${x.data.task}  ${x.data.launcher ?? "-"}`).join("\n") || "(no sessions)");
          return 0;
        }
        if (op === "count") {
          out(String(s.list("sessions").filter((x) => ["running", "closing"].includes(x.data.state)).length));
          return 0;
        }
        const id = a._[0];
        const cur = s.get("sessions", id);
        if (!cur) throw new BoardError(`session ${id} not found`, "missing");
        if (op === "status") return (print(out, cur, true, () => ""), 0);
        if (op === "log") {
          const text = cur.data.handle ? capture(cur.data.handle, Number(a.tail ?? 80)) : "";
          out(text || "(no live window for this session: check .room/run/ or ask the user)");
          return 0;
        }
        if (op === "close") {
          if (cur.data.handle) kill(cur.data.handle);
          s.update("sessions", id, { state: "closed" }, { ifVersion: cur.version });
          out(`closed ${id}`);
          return 0;
        }
        throw new Usage("session: register | list | count | status | log | close");
      }

      case "agent": {
        need(a, "id", "seat");
        const s = ctx.store();
        const rec = { id: a.id, seat: a.seat, model: a.model ?? "standard", session: a.session ?? ctx.actor, state: a.state ?? "working", activity: a.activity ?? "-" };
        if (a.parent) rec.parent = a.parent;
        if (a.name) rec.name = a.name;
        const cur = s.get("agents", a.id);
        print(out, cur ? s.update("agents", a.id, rec, { ifVersion: cur.version }) : s.set("agents", a.id, rec), true, () => "");
        return 0;
      }

      case "event": {
        const op = a._.shift();
        if (op !== "add") throw new Usage("event: add");
        need(a, "agent", "kind", "detail");
        const at = now();
        ctx.store().set("events", `${a.agent}-${at}`, { agent: a.agent, kind: a.kind, detail: String(a.detail), at });
        if (a.kind === "file_read") appendLedger(ctx.root, [{ agent: a.agent, path: String(a.detail).split(/\s+/)[0], at }]);
        out("event added");
        return 0;
      }

      case "read": {
        const agent = a.agent === undefined || a.agent === true ? ctx.actor : a.agent;
        const scope = a._.join(" ");
        if (!scope) throw new Usage("read <path-or-question> [--agent <id>]");
        const r = spawnSync(process.execPath, [join(HERE, "map-read.mjs"), "--agent", agent, scope], { cwd: ctx.root, encoding: "utf8", env: { ...process.env, ROOM_ROOT: ctx.root } });
        if (r.stdout) out(r.stdout.replace(/\n$/, ""));
        if (r.stderr) err(r.stderr.replace(/\n$/, ""));
        if (r.status === 0) {
          const named = filesNamed(r.stdout);
          appendLedger(ctx.root, [{ agent, scope: /\s/.test(scope) ? undefined : scope, at: now() }, ...named.map((p) => ({ agent, path: p, at: now() }))].filter((e) => e.path || e.scope));
          try {
            const s = ctx.store();
            for (const e of parseEvents(r.stdout)) {
              const id = `${e.agent ?? agent}-${e.at ?? now()}`;
              if (!s.get("events", id)) s.set("events", id, { agent: e.agent ?? agent, kind: e.kind ?? "map_read", detail: typeof e.detail === "string" ? e.detail : JSON.stringify(e.detail), at: e.at ?? now() });
            }
          } catch (e) {
            err(`room: read worked but the event could not be recorded (${e.message})`);
          }
        }
        return r.status ?? 1;
      }

      case "guard": {
        const op = a._.shift();
        const ledgerCtx = { root: ctx.root, cwd };
        const res = op === "read" ? checkRead(a._[0], ledgerCtx) : op === "bash" ? checkBash(a._.join(" "), ledgerCtx) : null;
        if (!res) throw new Usage("guard: read <file> | bash <command>");
        if (!res.ok) err(res.reason);
        return res.ok ? 0 : 1;
      }

      case "check": {
        const s = ctx.store();
        if (!existsSync(join(ctx.boardDir, ".mode"))) {
          if (!a.quiet) out("room check: no board here yet (run `room board init`); nothing to check");
          return 0;
        }
        const problems = runChecks(s, { root: ctx.root, branch: a.branch, all: !!a.all, tools: !a.noTools });
        if (!problems.length) {
          if (!a.quiet) out("room check: ok");
          return 0;
        }
        err(`room check: ${problems.length} problem(s)\n${problems.map((p) => `- ${p}`).join("\n")}`);
        return 1;
      }

      case "spawn": {
        const { spawnSeat } = await import("./spawn.mjs");
        return await spawnSeat([sub, ...rest], ctx, { out, err });
      }
      case "sweep": return passthrough("watchdog.mjs", [sub, ...rest].filter(Boolean), ctx, io);
      case "maintain": return passthrough("maintain.mjs", [sub, ...rest].filter(Boolean), ctx, io);
      case "seat": return passthrough("seat.mjs", [sub, ...rest].filter(Boolean), ctx, io);
      case "ship": return passthrough("ship.mjs", [sub, ...rest].filter(Boolean), ctx, io);
      case "cost": {
        // Cost tracking depends on the platform and is optional: register a tool for it with the tool-setup skill.
        if (existsSync(join(HERE, "cost.mjs"))) return passthrough("cost.mjs", [sub, ...rest].filter(Boolean), ctx, io);
        out("room cost: no cost tool is installed (optional). Skipping; use your platform's own usage report if you want a cost line.");
        return 0;
      }
      case "hook": {
        if (sub !== "install") throw new Usage("hook: install");
        const gitDir = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: ctx.root, encoding: "utf8" });
        if (gitDir.status !== 0) throw new BoardError("this folder is not a git repository", "usage");
        const dest = join(resolve(ctx.root, gitDir.stdout.trim()), "hooks/pre-push");
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(join(HERE, "hooks/pre-push"), dest);
        chmodSync(dest, 0o755);
        out(`installed the pre-push guard at ${dest}`);
        return 0;
      }
      case "view": return passthrough("view/serve.mjs", [sub, ...rest].filter(Boolean), ctx, io);
      default:
        throw new Usage(`unknown command ${cmd}\n${USAGE}`);
    }
  } catch (e) {
    err(e instanceof Usage ? `room: ${e.message}` : e instanceof BoardError ? `room: ${e.message}` : `room: ${e.message}`);
    return e instanceof Usage ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
