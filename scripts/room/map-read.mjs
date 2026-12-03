#!/usr/bin/env node
// Agent room: read the Graphify map before opening files (the standing rules; `room read` runs this script).
//
//   node scripts/room/map-read.mjs --agent <id> <scope…>
//
// It asks Graphify for the part of the map around the first scope path (`graphify query "<scope>" --seed <path> --graph graphify-out/graph.json`),
// prints the answer, then a short `Files to open:` list (the seed's own file first, then the
// files the answer names most), then one `ROOM_EVENT` line (kind map_read) saying what was read: {scope, files, ktok, stale}. The board picks
// that line up. If the first scope path is a folder, Graphify is not asked: the files the map knows under it are listed from graph.json, each
// with a few of its symbols (60 files at most), followed by the same `Files to open:` list.
//
// The script does not write to the board itself. After the `ROOM_EVENT` line it prints one `ROOM_EVENT_WRITE <json>` line, where json is
// {"collection":"events","doc_id":"<agent>-<at>","data":{agent,kind,detail,at}}: one board record, the same fields `room event add` takes,
// for a caller (or `room board set`) to store. The `ROOM_EVENT` line itself is unchanged.
// If the map is still building, it waits (one note, then every 10 s, up to 3 minutes) for it.
//
// The map is built per machine, in the background, by the setup script (scripts/room/setup.sh, step `map`), which also writes
// graphify-out/.room-meta.json {commit, builtAt} and keeps a lock file, graphify-out/.building, while it runs. Nothing under graphify-out/
// is committed. A map is read anyway but flagged stale when it has no meta file, or when code files (not docs) changed since the commit
// it was built from, committed or not, or git cannot tell.
//
// Exit codes: 0 answered, 1 no map yet / still building / the map had no node for the path / it could not be read, 2 wrong arguments.
//
// This only ever runs `graphify query`: read-only and offline, nothing is built here. As a second guard the real Graphify is started
// without any AI-provider key in its environment and with GRAPHIFY_BACKEND=none (`graphifyEnv`), so no subcommand could send code to a
// model. (GRAPHIFY_BACKEND=none is Graphify's own switch that turns every model backend off; without it Graphify would fall back to the
// local model CLI it finds, which needs no key. graphifyy 0.9.120, llm.py `_graphify_backend_setting`.) The setup script sets the same variable
// for the session. setup.sh strips the same keys with `env -u` and sets the same variable; keep the rule below and the one there in step.
// Plain Node 22, no dependencies. `run(argv, deps)` takes everything it touches as `deps`, for the tests.
import { execFile } from "node:child_process";
import { access, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { formatEvent } from "./lib/events.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const GRAPH_PATH = fileURLToPath(new URL("../../graphify-out/graph.json", import.meta.url));
const META_PATH = fileURLToPath(new URL("../../graphify-out/.room-meta.json", import.meta.url));
const LOCK_PATH = fileURLToPath(new URL("../../graphify-out/.building", import.meta.url));

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|sql|sh|css|html|vue|svelte)$/;
const WAIT_MS = 10_000;
const WAIT_TRIES = 18;
const MAX_FOLDER_FILES = 60;
const MAX_OPEN = 8;
const MODES = ["query", "impact", "explain", "path"];
const USAGE = "usage: map-read --agent <id> [--mode impact|explain|path] [--depth N] <scope>";
const WAITING = "room: the map is still building; waiting…";
/** The stale warning; `changed` is the list of changed code paths, or null when none are known. */
const staleWarning = (changed) =>
  `room: the map is out of date: code changed since it was built${changed?.length ? ` (${changed.slice(0, 5).join(", ")}${changed.length > 5 ? ", …" : ""})` : ""}; ask the archivist to check it if it matters`;
const BUILDING = "room: the map is still building (about a minute); try again shortly";
const NO_MAP = "room: there is no map yet; run bash scripts/room/setup.sh";
const NO_MATCH = "No unique node match for --seed";

const AI_KEY_NAME = /(^|_)(GEMINI|GOOGLE|GROQ|OPENROUTER|OPENAI|ANTHROPIC|MISTRAL|COHERE|DEEPSEEK|XAI|TOGETHER|FIREWORKS)_?API_KEY$/i;

/** `env` without any AI-provider key (and the Google credentials file), so a tool started with it cannot reach a model. */
export function aiKeyFreeEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !AI_KEY_NAME.test(name) && name.toUpperCase() !== "GOOGLE_APPLICATION_CREDENTIALS"));
}

/** The environment Graphify is started with: no AI key, and GRAPHIFY_BACKEND=none whatever the session had set. */
export function graphifyEnv(env) {
  return { ...aiKeyFreeEnv(env), GRAPHIFY_BACKEND: "none" };
}

/** `{agent, scope}` from the command line, or null if either is missing (or a scope word looks like a flag meant for Graphify). */
function parseArgs(argv) {
  let agent = null;
  let mode = "query";
  let depth = null;
  const scope = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--agent") {
      agent = argv[++i] ?? null;
      if (!agent || agent.startsWith("-")) return null;
    } else if (argv[i] === "--mode") {
      mode = argv[++i] ?? "";
      if (!MODES.includes(mode)) return null;
    } else if (argv[i] === "--depth") {
      depth = argv[++i] ?? "";
      if (!/^[1-9]$/.test(depth)) return null;
    } else if (argv[i].startsWith("-")) {
      return null;
    } else {
      scope.push(argv[i]);
    }
  }
  if (mode === "path" && scope.length !== 2) return null;
  return agent && scope.length ? { agent, scope, mode, depth } : null;
}

/** A code file: a known extension, and not under docs/. */
const isCodePath = (p) => CODE_EXT.test(p) && !p.startsWith("docs/");

/**
 * The map is stale when there is no meta file, or when code changed since the commit it was built from (`changedSince` gives the paths,
 * or null when git cannot tell). Returns {stale, changed}.
 */
async function staleness(meta, deps) {
  if (!meta) return { stale: true, changed: null };
  const paths = await deps.changedSince(meta.commit);
  if (!paths) return { stale: true, changed: null };
  const changed = paths.filter(isCodePath);
  return { stale: changed.length > 0, changed };
}

/** The paths the NODE lines name, with how many lines name each. The path comes from `src=` (labels repeat); external imports have none. */
function nodeFiles(stdout) {
  const counts = new Map();
  for (const line of stdout.split("\n")) {
    const m = /^NODE .* \[src=(.*?)(?: loc=(?:L\d+)?)?(?: community=\d+)?\]\s*$/.exec(line);
    if (m && m[1]) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  return counts;
}

/** `Files to open:` and up to 8 `- path` lines, or null when there is nothing. `counts` is path -> weight; `first` (the seed's file) leads if present. */
function openList(counts, first) {
  const rest = [...counts].filter(([p]) => p !== first).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([p]) => p);
  const paths = [...(counts.has(first) ? [first] : []), ...rest].slice(0, MAX_OPEN);
  return paths.length ? ["Files to open:", ...paths.map((p) => `- ${p}`)].join("\n") : null;
}

/** The folder case: every file the map knows under `dir`, from graph.json. Returns {text, shown, total} or null if the map knows none. */
function folderListing(graph, dir) {
  const prefix = `${dir.replace(/^\.\//, "").replace(/\/+$/, "")}/`;
  const files = new Map(); // path -> [{label, line}]
  for (const n of graph?.nodes ?? []) {
    const src = n?.source_file;
    if (typeof src !== "string" || !src.startsWith(prefix)) continue;
    if (!files.has(src)) files.set(src, []);
    if (n.label === src.split("/").pop()) continue; // the file node itself
    files.get(src).push({ label: String(n.label), line: Number.parseInt(/\d+/.exec(String(n.source_location ?? ""))?.[0] ?? "0", 10) });
  }
  if (!files.size) return null;
  const paths = [...files.keys()].sort().slice(0, MAX_FOLDER_FILES);
  const lines = paths.map((p) => {
    const symbols = files.get(p).sort((a, b) => a.line - b.line).slice(0, 6).map((s) => s.label);
    return symbols.length ? `${p}: ${symbols.join(", ")}` : p;
  });
  if (files.size > paths.length) lines.push(`…and ${files.size - paths.length} more files under ${prefix}`);
  const counts = new Map(paths.map((p) => [p, files.get(p).length]));
  return { text: lines.join("\n"), open: openList(counts), shown: paths.length };
}

const firstLine = (e) => String(e?.message ?? e).split("\n")[0];

export async function run(argv, deps) {
  const args = parseArgs(argv);
  if (!args) {
    deps.err(USAGE);
    return 2;
  }
  const scope = args.scope.join(" ");
  const seed = args.scope[0];

  // No graph yet: if a build is running, wait for it; otherwise say why, and read nothing (so no event: nothing was read).
  if (!(await deps.graphExists())) {
    if (await deps.isBuilding()) {
      deps.err(WAITING);
      for (let i = 0; i < WAIT_TRIES && !(await deps.graphExists()) && (await deps.isBuilding()); i++) await deps.sleep(WAIT_MS);
    }
    if (!(await deps.graphExists())) {
      deps.err((await deps.isBuilding()) ? BUILDING : NO_MAP);
      return 1;
    }
  }

  const now = deps.now();
  const { stale, changed } = await staleness(await deps.readMeta(), deps);
  if (stale) deps.err(staleWarning(changed));

  let stdout;
  let files;
  let noMatch = false;
  let open = null;
  if (args.mode !== "query") {
    // The dependency views. impact = what depends on X (`graphify affected`: reverse traversal); explain = X and its neighbours;
    // path = how A reaches B. Still read-only and offline; the same key-free environment as a query.
    const call = args.mode === "impact" ? ["affected", scope, ...(args.depth ? ["--depth", args.depth] : [])] : args.mode === "explain" ? ["explain", scope] : ["path", args.scope[0], args.scope[1]];
    try {
      ({ stdout } = await deps.graphify([...call, "--graph", GRAPH_PATH]));
    } catch (e) {
      if (e?.exit === 3) {
        if (e.stdout) deps.out(e.stdout.trimEnd());
        deps.err("room: that name is in several files; ask again with one of the paths above, as <path>::<symbol>");
        return 1;
      }
      if (e?.exit !== 4) {
        deps.err(`room: the map could not be read (${firstLine(e)}); ask the archivist`);
        return 1;
      }
      stdout = "";
    }
    const counts = new Map();
    for (const m of stdout.matchAll(/(?:^|\s)((?:[\w@.-]+\/)*[\w@.-]+\.[A-Za-z0-9]+):L\d+/gm)) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    for (const m of stdout.matchAll(/^\s*Source:\s+(\S+)/gm)) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    files = counts.size;
    open = openList(counts);
    noMatch = !files && (!stdout.trim() || /no (?:node|unique node|match)|not found|No path/i.test(stdout));
  } else if (await deps.isDir(seed)) {
    let listing;
    try {
      listing = folderListing(await deps.readGraph(), seed);
    } catch (e) {
      deps.err(`room: the map could not be read (${firstLine(e)}); ask the archivist`);
      return 1;
    }
    noMatch = !listing;
    stdout = listing ? listing.text : "";
    open = listing?.open ?? null;
    files = listing ? listing.shown : 0;
  } else {
    try {
      // a path or a symbol leads the traversal (--seed); a plain question ("how does the store lock") lets Graphify pick where to start
      const question = args.scope.length > 1 && !/[\/.:]/.test(seed);
      ({ stdout } = await deps.graphify(["query", scope, ...(question ? [] : ["--seed", seed]), "--graph", GRAPH_PATH]));
    } catch (e) {
      deps.err(`room: the map could not be read (${firstLine(e)}); ask the archivist`);
      return 1;
    }
    // Graphify exits 0 when the seed matches nothing; the only sign is this text.
    noMatch = stdout.includes(NO_MATCH);
    const counts = nodeFiles(stdout);
    files = noMatch ? 0 : counts.size;
    open = noMatch ? null : openList(counts, seed);
  }

  if (stdout) deps.out(stdout);
  if (open) deps.out(open);
  const event = { agent: args.agent, kind: "map_read", detail: { scope, files, ktok: Math.ceil(stdout.length / 4 / 1000), stale, ...(args.mode !== "query" ? { mode: args.mode } : {}) }, at: now.toISOString() };
  deps.out(formatEvent(event));
  deps.out(`ROOM_EVENT_WRITE ${JSON.stringify({ collection: "events", doc_id: `${event.agent}-${event.at}`, data: event })}`);
  if (noMatch) {
    deps.err(`room: the map has no node for ${args.mode === "query" ? seed : scope}; try a path the map knows, or ask the archivist`);
    return 1;
  }
  return 0;
}

/** Start Graphify (on PATH, else ~/.local/bin) from the repo root, with no AI keys and no model backend in its environment. Resolves {stdout}. */
function spawnGraphify(args) {
  const start = (command) =>
    new Promise((resolve, reject) => {
      execFile(command, args, { cwd: ROOT, env: graphifyEnv(process.env), maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
        if (!error) return resolve({ stdout });
        if (error.code === "ENOENT") return reject(error);
        // exit 3 = the name matches several nodes (the candidates are on stdout or stderr); exit 4 = it matches none
        const e = new Error(String(stderr).trim().split("\n")[0] || `graphify stopped with ${error.code ?? error.signal}`);
        e.exit = error.code;
        e.stdout = `${stdout ?? ""}${stderr ?? ""}`;
        reject(e);
      });
    });
  return start("graphify").catch((e) => {
    if (e?.code !== "ENOENT") throw e;
    return start(`${homedir()}/.local/bin/graphify`).catch((e2) => {
      throw e2?.code === "ENOENT" ? new Error("graphify is not installed") : e2;
    });
  });
}

/** graphify-out/.room-meta.json as {commit, builtAt}, or null when it is missing or broken. */
async function readMeta() {
  try {
    return JSON.parse(await readFile(META_PATH, "utf8"));
  } catch {
    return null;
  }
}

/** True when graphify-out/graph.json is there. */
async function graphExists() {
  try {
    await access(GRAPH_PATH);
    return true;
  } catch {
    return false;
  }
}

/** True when the background build's lock file names a process that is still alive (a lock left by a dead build does not count). */
async function isBuilding() {
  let pid;
  try {
    pid = Number.parseInt((await readFile(LOCK_PATH, "utf8")).trim(), 10);
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM"; // alive, but not ours
  }
}

const git = (args) =>
  new Promise((resolve) => {
    execFile("git", args, { cwd: ROOT, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : String(stdout)));
  });

/** Paths changed since `commit` (committed up to HEAD, plus uncommitted and untracked), or null when git cannot tell (e.g. the commit is unknown). */
async function changedSince(commit) {
  if (!/^[0-9a-f]{7,64}$/.test(String(commit ?? ""))) return null;
  const committed = await git(["diff", "--name-only", commit, "HEAD"]);
  const dirty = await git(["status", "--porcelain", "-uall"]);
  if (committed === null || dirty === null) return null;
  const pending = dirty.split("\n").filter(Boolean).map((l) => l.slice(3).split(" -> ").pop().replace(/^"|"$/g, ""));
  return [...new Set([...committed.split("\n").filter(Boolean), ...pending])];
}

/** True when `path` (relative to the repo root) is a folder. */
async function isDir(path) {
  try {
    return (await stat(resolve(ROOT, path))).isDirectory();
  } catch {
    return false;
  }
}

async function readGraph() {
  return JSON.parse(await readFile(GRAPH_PATH, "utf8"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const line = (t) => `${t}${t.endsWith("\n") ? "" : "\n"}`;
  const code = await run(process.argv.slice(2), {
    graphify: spawnGraphify,
    readMeta,
    graphExists,
    isBuilding,
    changedSince,
    isDir,
    readGraph,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => new Date(),
    out: (t) => process.stdout.write(line(t)),
    err: (t) => process.stderr.write(line(t)),
  });
  process.exitCode = code;
}
