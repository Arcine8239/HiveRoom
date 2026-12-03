#!/usr/bin/env node
// Self-maintenance (`room maintain ...`): keeps YOUR copy of HiveRoom current. Plain Node 22, no dependencies.
//   check            report what is out of date (HiveRoom release, Ruflo/Graphify pins, vendored skills). Writes .room/maintain/report-<date>.md
//   apply            safe updates on a new branch room/maintain-<date>: --room (new HiveRoom release) and --tools (Ruflo/Graphify pins).
//                    Your tests must pass or the change is rolled back. Never pushes, never touches your default branch.
//   status           print the latest report
//   watch --every 24h  loop: check (and apply, if room.config.json says maintain.auto = "apply")
//   init             record the current managed files as "unmodified" (done automatically on the first run)
// It writes files only. It never posts to the board and never messages a session, so it does not wake the room.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_UPSTREAM = "https://github.com/Arcine8239/HiveRoom.git";
// Files HiveRoom owns. Your own config, rules and project files are never in this list.
export const MANAGED = ["scripts/room", "scripts/maintain", "skills", ".room/seats", ".room/rules.md", ".room/routes.json", ".room/overnight.md", "AGENTS.md", "room.config.example.json", "view", ".github/workflows/room-check.yml", "docs/CLI.md", "docs/ARCHITECTURE.md", "docs/ROLES.md", "docs/MODELS.md"];
const SKIP = new Set(["node_modules", ".git", "fixtures"]);

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const day = () => new Date().toISOString().slice(0, 10);

export function semverKey(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? m.slice(1).map(Number) : null;
}
export const newer = (a, b) => {
  const x = semverKey(a), y = semverKey(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
export function latestTag(lsRemoteOut) {
  const tags = lsRemoteOut.split("\n").map((l) => /refs\/tags\/(v?\d+\.\d+\.\d+)$/.exec(l)?.[1]).filter(Boolean);
  return tags.sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))[0] ?? null;
}

export function walk(root, rel, out = []) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return out;
  if (statSync(abs).isFile()) return out.push(rel), out;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const r = join(rel, e.name);
    if (e.isDirectory()) walk(root, r, out);
    else if (e.isFile()) out.push(r);
    // symlinks (skill links) are left alone
  }
  return out;
}
export const managedFiles = (root) => MANAGED.flatMap((m) => walk(root, m)).sort();

export function readManifest(root) {
  const p = join(root, ".room/maintain/manifest.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
}
export function writeManifest(root, m) {
  const p = join(root, ".room/maintain/manifest.json");
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(m, null, 2)}\n`);
}
export function initManifest(root) {
  const files = {};
  for (const f of managedFiles(root)) files[f] = sha(join(root, f));
  const m = { version: localVersion(root), files };
  writeManifest(root, m);
  return m;
}
export const localVersion = (root) => (existsSync(join(root, "scripts/room/VERSION")) ? readFileSync(join(root, "scripts/room/VERSION"), "utf8").trim() : "0.0.0");

// Decide what a new release does to this project. Pure: reads two folders and a manifest, returns a plan.
export function planUpdate({ root, upstream, manifest }) {
  const plan = { add: [], update: [], remove: [], conflict: [], same: 0 };
  // files that became managed after this copy was installed are not in its manifest: the release lists every hash they ever shipped with
  let known = {};
  try {
    known = JSON.parse(readFileSync(join(upstream, "scripts/maintain/known-hashes.json"), "utf8")).files ?? {};
  } catch {
    known = {};
  }
  const untouched = (f, local) => (manifest.files[f] !== undefined ? sha(local) === manifest.files[f] : (known[f] ?? []).includes(sha(local)));
  const up = managedFiles(upstream);
  const upSet = new Set(up);
  for (const f of up) {
    const local = join(root, f);
    const uh = sha(join(upstream, f));
    const mh = manifest.files[f];
    if (!existsSync(local)) {
      if (mh === undefined) plan.add.push(f); // new in this release
      // else you deleted it on purpose: leave it deleted
    } else if (sha(local) === uh) plan.same++;
    else if (untouched(f, local)) plan.update.push(f); // untouched by you, so safe
    else plan.conflict.push(f); // you changed it
  }
  for (const f of new Set([...Object.keys(manifest.files), ...Object.keys(known)])) {
    if (upSet.has(f) || !existsSync(join(root, f))) continue;
    if (untouched(f, join(root, f))) plan.remove.push(f);
    else plan.conflict.push(f);
  }
  return plan;
}

export function applyPlan({ root, upstream, manifest, plan, version }) {
  const next = { version, files: { ...manifest.files } };
  const put = (f) => {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    copyFileSync(join(upstream, f), join(root, f));
    chmodSync(join(root, f), statSync(join(upstream, f)).mode & 0o777);
    next.files[f] = sha(join(root, f));
  };
  for (const f of [...plan.add, ...plan.update]) put(f);
  for (const f of plan.remove) {
    rmSync(join(root, f), { force: true });
    delete next.files[f];
  }
  const inc = join(root, ".room/maintain/incoming");
  rmSync(inc, { recursive: true, force: true });
  for (const f of plan.conflict) {
    if (!existsSync(join(upstream, f))) continue;
    mkdirSync(dirname(join(inc, f)), { recursive: true });
    copyFileSync(join(upstream, f), join(inc, f));
  }
  writeManifest(root, next);
  return next;
}

/** Bring a room.config.json written for an older release up to this one. Returns the list of changes made (empty when none were needed). */
export function migrateConfig(cfg) {
  const changes = [];
  for (const key of ["models", "areas"]) {
    const o = cfg[key];
    if (o && Object.hasOwn(o, "prod-ai") && !Object.hasOwn(o, "prod-info")) {
      o["prod-info"] = o["prod-ai"];
      delete o["prod-ai"];
      changes.push(`${key}.prod-ai is now ${key}.prod-info (the information science team)`);
    }
  }
  if (cfg.models?.["plan-critic"]) {
    delete cfg.models["plan-critic"];
    changes.push("models.plan-critic removed (the brainstorm seat critiques plans now)");
  }
  if (cfg.models?.researcher && !cfg.models.researcher.scouts) {
    cfg.models.researcher.scouts = cfg.models.researcher.lead ?? "standard";
    changes.push("models.researcher.scouts added (the researcher's scout team)");
  }
  return changes;
}

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const config = (root) => {
  const p = join(root, "room.config.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
};

function setupPins(root) {
  const p = join(root, "scripts/room/setup.sh");
  return { path: p, text: readFileSync(p, "utf8") };
}

export async function check({ root, network = true } = {}) {
  const cfg = config(root).maintain ?? {};
  const upstream = cfg.upstream ?? DEFAULT_UPSTREAM;
  const lines = [`# Self-maintenance report ${day()}`, ""];
  const result = { release: null, drift: "", needsAttention: false };
  if (!readManifest(root)) {
    initManifest(root);
    lines.push("Recorded the current HiveRoom files as your baseline (first run).", "");
  }
  lines.push("## HiveRoom release", `- yours: ${localVersion(root)}`);
  if (network) {
    try {
      const latest = latestTag(execFileSync("git", ["ls-remote", "--tags", "--refs", upstream], { encoding: "utf8", timeout: 30000 }));
      result.release = latest;
      if (latest && newer(latest, localVersion(root))) {
        result.needsAttention = true;
        lines.push(`- **newer release ${latest}** at ${upstream}. Run \`room maintain apply --room\` to bring it in.`);
      } else lines.push(`- up to date${latest ? ` (latest ${latest})` : ""}`);
    } catch (e) {
      lines.push(`- could not check (${String(e.message).split("\n")[0]})`);
    }
    try {
      const { drift } = await import("../maintain/drift.mjs");
      result.drift = await drift({ root });
      if (/\*\*latest|upstream moved/.test(result.drift)) result.needsAttention = true;
      lines.push("", result.drift.replace(/^# .*\n+/, ""));
    } catch (e) {
      lines.push("", `Tool drift: could not check (${String(e.message).split("\n")[0]})`);
    }
  } else lines.push("- network checks skipped");
  lines.push("", "## What to do", result.needsAttention ? "Run `room maintain apply` (it works on its own branch and runs your tests), then review the branch. For model names and CLI flags, ask your AI to use the `self-maintain` skill." : "Nothing needed.");
  const dir = join(root, ".room/maintain");
  mkdirSync(dir, { recursive: true });
  const text = lines.join("\n");
  writeFileSync(join(dir, `report-${day()}.md`), `${text}\n`);
  return { ...result, text };
}

function runTests(root, cfg) {
  const cmds = ["node --test 'scripts/**/*.test.mjs'"];
  if (cfg.repoChecks && !/^</.test(cfg.repoChecks) && cfg.repoChecks !== "none") cmds.push(cfg.repoChecks);
  for (const c of cmds) {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("ROOM_"))), HIVEROOM_IN_PROJECT: "1" }; // the tests build their own rooms; HIVEROOM_IN_PROJECT skips the checks that only hold in the official repo
    const r = spawnSync("bash", ["-c", c], { cwd: root, encoding: "utf8", timeout: 600000, env });
    if (r.status !== 0) return { ok: false, cmd: c, output: `${r.stdout}\n${r.stderr}`.split("\n").filter((l) => /^(not ok|# fail|# pass| +(error|expected|actual))/.test(l)).slice(0, 25).join("\n") };
  }
  return { ok: true };
}

export async function apply({ root, room = true, tools = true, dry = false, log = console.log } = {}) {
  const cfg = config(root);
  const upstream = cfg.maintain?.upstream ?? DEFAULT_UPSTREAM;
  const isRepo = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: root }).status === 0;
  if (!dry) {
    if (!isRepo) throw new Error("apply needs a git repository (it works on its own branch so you can undo it)");
    if (git(root, "status", "--porcelain")) throw new Error("your working tree has uncommitted changes; commit or stash them first");
  }
  const manifest = readManifest(root) ?? initManifest(root);
  const changes = [];
  let tmp;
  let plan = null, latest = null;
  if (room) {
    latest = latestTag(execFileSync("git", ["ls-remote", "--tags", "--refs", upstream], { encoding: "utf8", timeout: 30000 }));
    if (latest && newer(latest, localVersion(root))) {
      tmp = mkdtempSync(join(tmpdir(), "hiveroom-up-"));
      execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", latest, upstream, tmp], { stdio: "ignore", timeout: 120000 });
      // A release is applied by ITS OWN updater, not this older one: the new code knows which files it manages and how to bring a config
      // forward. So hand over to the copy we just fetched (once: the handed-over run sees ROOM_MAINTAIN_DELEGATED and does the work itself).
      const theirs = join(tmp, "scripts/room/maintain.mjs");
      if (!dry && !process.env.ROOM_MAINTAIN_DELEGATED && existsSync(theirs) && sha(theirs) !== sha(fileURLToPath(import.meta.url))) {
        const flags = [room ? "--room" : null, tools ? "--tools" : null].filter(Boolean);
        const r = spawnSync(process.execPath, [theirs, "apply", ...flags], { cwd: root, stdio: "inherit", env: { ...process.env, ROOM_ROOT: root, ROOM_MAINTAIN_DELEGATED: "1" } });
        rmSync(tmp, { recursive: true, force: true });
        if (r.status !== 0) throw new Error(`the ${latest} updater stopped (see above); nothing was merged`);
        return { branch: `room/maintain-${day()}`, plan: null, pinBumps: [], delegated: true };
      }
      plan = planUpdate({ root, upstream: tmp, manifest });
      log(`HiveRoom ${localVersion(root)} -> ${latest}: ${plan.add.length} new, ${plan.update.length} updated, ${plan.remove.length} removed, ${plan.conflict.length} you changed (kept)`);
    } else log("HiveRoom: already on the latest release");
  }
  const pinBumps = [];
  if (tools) {
    const { pinned } = await import("../maintain/drift.mjs");
    const { text } = setupPins(root);
    const pins = pinned(text);
    try {
      const rl = execFileSync("npm", ["view", "ruflo", "version"], { encoding: "utf8", timeout: 30000 }).trim();
      if (rl && pins.ruflo && rl !== pins.ruflo) pinBumps.push(["RUFLO_VERSION", pins.ruflo, rl]);
    } catch { log("Ruflo: could not check"); }
    try {
      const gl = (await (await fetch("https://pypi.org/pypi/graphifyy/json", { signal: AbortSignal.timeout(30000) })).json()).info.version;
      if (gl && pins.graphify && gl !== pins.graphify) pinBumps.push(["GRAPHIFY_VERSION", pins.graphify, gl]);
    } catch { log("Graphify: could not check"); }
    for (const [k, from, to] of pinBumps) log(`${k}: ${from} -> ${to}`);
  }
  if (dry || (!plan && !pinBumps.length)) {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    if (!plan && !pinBumps.length) log("nothing to apply");
    return { branch: null, plan, pinBumps };
  }
  const base = git(root, "rev-parse", "--abbrev-ref", "HEAD");
  const branch = `room/maintain-${day()}`;
  try { git(root, "checkout", "-b", branch); } catch { git(root, "checkout", branch); }
  try {
    if (plan) {
      applyPlan({ root, upstream: tmp, manifest, plan, version: latest });
      changes.push(`HiveRoom ${latest}`);
      // new skills need their links (.claude/skills, .agents/skills); links are not copied, they are made
      spawnSync(process.execPath, [join(root, "scripts/room/seat.mjs"), "link-skills"], { cwd: root, stdio: "ignore", timeout: 60000 });
      const moved = migrateConfig(cfg);
      if (moved.length) {
        writeFileSync(join(root, "room.config.json"), `${JSON.stringify(cfg, null, 2)}\n`);
        changes.push(...moved.map((m) => `room.config.json: ${m}`));
        for (const m of moved) log(`room.config.json: ${m}`);
      }
    }
    if (pinBumps.length) {
      const { path, text } = setupPins(root);
      let t = text;
      for (const [k, , to] of pinBumps) t = t.replace(new RegExp(`^${k}="[^"]+"`, "m"), `${k}="${to}"`);
      writeFileSync(path, t);
      for (const [k, from, to] of pinBumps) bumpEverywhere(root, k === "RUFLO_VERSION" ? "ruflo@" : "graphifyy==", from, to);
      changes.push(pinBumps.map(([k, f, to]) => `${k} ${f} -> ${to}`).join(", "));
    }
    const t = runTests(root, cfg);
    if (!t.ok) {
      git(root, "checkout", "--", ".");
      git(root, "clean", "-fdq", "--", ...MANAGED, ".claude/skills", ".agents/skills", ".room/maintain/incoming");
      git(root, "checkout", base);
      git(root, "branch", "-D", branch);
      throw new Error(`rolled back: \`${t.cmd}\` failed after the update\n${t.output}`);
    }
    git(root, "add", "-A");
    git(root, "-c", "user.name=HiveRoom maintain", "-c", "user.email=maintain@hiveroom.invalid", "commit", "-q", "-m", `chore(room): self-maintenance ${day()}\n\n${changes.join("\n")}`);
    log(`done on branch ${branch}: ${changes.join("; ")}. Tests passed. Review it, then merge when happy (nothing was pushed).`);
    if (plan?.conflict.length) log(`Files you changed were kept. HiveRoom's new versions are in .room/maintain/incoming/ if you want to merge them by hand:\n${plan.conflict.map((f) => `  ${f}`).join("\n")}`);
    return { branch, plan, pinBumps };
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

// The version is written in more places than setup.sh (MCP config, hook messages, docs). Change every copy.
export function bumpEverywhere(root, prefix, from, to) {
  for (const f of [...managedFiles(root), ".mcp.json", "skills/room-setup/templates/mcp.snippet.json"]) {
    const p = join(root, f);
    if (!existsSync(p) || /\.test\.mjs$/.test(f) || /\.(png|csv)$/.test(f)) continue;
    const t = readFileSync(p, "utf8");
    if (t.includes(`${prefix}${from}`)) writeFileSync(p, t.split(`${prefix}${from}`).join(`${prefix}${to}`));
  }
}

export function latestReport(root) {
  const dir = join(root, ".room/maintain");
  if (!existsSync(dir)) return null;
  const f = readdirSync(dir).filter((n) => /^report-.*\.md$/.test(n)).sort().pop();
  return f ? readFileSync(join(dir, f), "utf8") : null;
}

const hours = (s) => {
  const m = /^(\d+)(h|m|d)?$/.exec(String(s ?? "24h"));
  return m ? Number(m[1]) * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2] ?? "h"] : 86400e3;
};

export async function main(argv, root = process.env.ROOM_ROOT ?? process.cwd()) {
  const [sub = "check", ...rest] = argv;
  const flag = (n) => rest.includes(`--${n}`);
  const value = (n) => rest[rest.indexOf(`--${n}`) + 1];
  try {
    if (sub === "init") {
      const m = initManifest(root);
      console.log(`recorded ${Object.keys(m.files).length} files at version ${m.version}`);
    } else if (sub === "check") {
      const r = await check({ root, network: !flag("no-network") });
      console.log(r.text);
    } else if (sub === "status") {
      console.log(latestReport(root) ?? "no report yet; run `room maintain check`");
    } else if (sub === "apply") {
      const any = flag("room") || flag("tools");
      await apply({ root, room: any ? flag("room") : true, tools: any ? flag("tools") : true, dry: flag("dry") });
    } else if (sub === "watch") {
      const every = hours(value("every"));
      const once = flag("once");
      do {
        const r = await check({ root });
        console.log(`[${new Date().toISOString()}] ${r.needsAttention ? "updates available" : "up to date"}`);
        if (r.needsAttention && config(root).maintain?.auto === "apply") {
          try { await apply({ root }); } catch (e) { console.error(`apply: ${e.message}`); }
        }
        if (!once) await new Promise((res) => setTimeout(res, every));
      } while (!once);
    } else {
      console.error("usage: room maintain <check|apply|status|watch|init> [--room] [--tools] [--dry] [--every 24h]");
      return 2;
    }
    return 0;
  } catch (e) {
    console.error(`room maintain: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
