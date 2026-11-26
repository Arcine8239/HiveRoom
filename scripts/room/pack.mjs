#!/usr/bin/env node
// Agent room: build the portable kit, dist/room-kit.zip. A friend unzips it at the root of their own repo and asks their AI coding
// assistant (any that can run a shell) to follow skills/room-setup/SKILL.md.
//
//   node scripts/room/pack.mjs [--out <path>]      write the kit (default dist/room-kit.zip, which is git-ignored and never committed)
//
// What goes in: the files git tracks under .room/ (seats, rules, tools), scripts/room/ (tests included), skills/ (every skill folder,
// including the setup, start and end skills), view/ (the Room View page), docs/, plus room.config.example.json and the default and
// project rule files, and a ROOM-KIT-README.md that this script writes.
// Only files git tracks are packed (`git ls-files`), so nothing untracked or ignored (node_modules, the code map) ships.
//
// Two files are rewritten in the zip only; the repo's own copies are never touched:
//   view/index.html   the Room View's layout block is rebuilt from the example config with neutral values (project "Your project", time
//                     zone UTC, a cap of 8), so the sign reads YOUR PROJECT HQ. The skill reruns scripts/room/view/build.mjs.
//   ROOM-KIT-README.md  written here.
//
// Before it writes anything it reads every file it is about to pack and refuses (nothing is written) if one holds key-shaped text
// (SECRET_PATTERNS) or any text of this project's own: the fixed list below, in any letter case, and each project value in the live
// room.config.json (its name, repo URL and branches; short or common values such as "main" or "room/setup" are left out, see
// isSpecific, because they match the kit's own ordinary text). It never prints a key: it names the file and the kind of key only. With no
// room.config.json at all (a fresh repo) only the fixed list is checked; a room.config.json that is there but cannot be read, or is not
// JSON, stops the pack (exit 1, the loader's message) instead of switching half the guard off.
//
// The zip is made with the system `zip`, in sorted order with fixed dates and no extra attributes, so the same files always give the
// same bytes. Exit codes: 0 done, 1 refused or failed, 2 wrong arguments. Plain Node 22, no dependencies. `run(argv, deps)` takes what it
// touches as `deps` for the tests: { root, cwd, git(args) → stdout, read(path) → { data, mode }, loadConfig(path), zipProgram, out, err }.
import { execFile, spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfig } from "./seat.mjs";
import { gitEnv } from "./ship.mjs";
import { buildLayout, injectLayout, readRoom } from "./view/build.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// ---- what the kit holds

/** Folders whose tracked files all go in. */
export const KIT_DIRS = [".room/", "scripts/room/", "skills/", "view/", "docs/"];
/** Single files that go in. */
export const KIT_FILES = ["room.config.example.json", "DEFAULT-RULES.md", "PROJECT-RULES.md", "AGENTS.md"];
/** Written by this script. */
export const README_PATH = "ROOM-KIT-README.md";
const PAGE = "view/index.html";
const EXAMPLE = "room.config.example.json";
/** Files the kit cannot work without. */
const REQUIRED = [PAGE, EXAMPLE, ".room/rules.md", "skills/room-setup/SKILL.md", "skills/room-start/SKILL.md", "skills/room-end/SKILL.md"];

export const isKitPath = (p) => KIT_FILES.includes(p) || KIT_DIRS.some((d) => p.startsWith(d));

const USAGE = "usage: node scripts/room/pack.mjs [--out <path>]   (default dist/room-kit.zip)";
const DEFAULT_OUT = "dist/room-kit.zip";
const PLACEHOLDER = '"<deploy-branch>"';
/** Every file gets this date, so two builds of the same files are the same bytes. */
const FIXED_DATE = new Date("2026-01-01T00:00:00Z");

const fail = (message) => new Error(`room: ${message}`);
const firstLine = (e) => String(e?.message ?? e).split("\n").find((l) => l.trim()) ?? "";

// ---- the checks

const escapeRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const KEY_TAIL = "[A-Za-z0-9_-]{16,}";
/**
 * Key-shaped text: one of the prefixes at the start of a word and then at least 16 key characters (so "task-18", "desk-checking" and
 * "rfc-9110" are fine), or a JWT. Covers sk-, eyJ, ghp_, github_pat_, gsk_ and AIza.
 */
export const SECRET_PATTERNS = [
  ...["sk-", "ghp_", "github_pat_", "gsk_", "AIza"].map((prefix) => ({
    name: prefix,
    rx: new RegExp(`(?<![A-Za-z0-9])${escapeRx(prefix)}${KEY_TAIL}`),
  })),
  { name: "eyJ", rx: /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
];

/** Text that names a project this kit came from. None is built in: the project's own values come from its config (see `forbiddenStrings`). */
const FIXED_FORBIDDEN = [["Acme", "Private", "Project"].join(" "), ["acme", "private", "project"].join("-")]; // stand-ins (built from pieces so this file does not hold them): list your own project's names in `packForbid` in room.config.json
/**
 * True when a config value is specific enough to look for in the kit: a phrase (it has a space) of 8 or more characters, a word with a
 * digit or a symbol in it ("some/branch-1", a URL, a host) of 12 or more, or a plain word of 16 or more (a project ref). Short or
 * common values ("main", "production", "room/setup") are left out, because they match the kit's own ordinary text.
 */
export const isSpecific = (v) => (/\s/.test(v) ? v.length >= 8 : /[^A-Za-z]/.test(v) ? v.length >= 12 : v.length >= 16);

/** The text that must not be in the kit: the fixed list, then the project's own values from the config (those that are specific enough). */
export function forbiddenStrings(config) {
  const c = config && typeof config === "object" ? config : {};
  const values = [c.project, c.repoUrl, c.workBranch, c.deployBranch, c.defaultBranch, c.board?.remote];
  const extra = Array.isArray(c.packForbid) ? c.packForbid : [];
  const own = [...values, ...extra].filter((v) => typeof v === "string").map((v) => v.trim()).filter((v) => !/^<.*>$/.test(v) && isSpecific(v));
  return [...new Set([...FIXED_FORBIDDEN, ...own])];
}

/** One line per problem in `entries` ({path, data}): key-shaped text, or the project's own text. Never quotes a key. */
export function findProblems(entries, words) {
  const lowered = words.map((w) => [w, w.toLowerCase()]);
  const problems = [];
  for (const { path, data } of entries) {
    const text = data.toString("utf8");
    for (const { name, rx } of SECRET_PATTERNS) {
      if (rx.test(text)) problems.push(`room: ${path} holds text that looks like a key (${name}); the kit was not written`);
    }
    const lower = text.toLowerCase();
    for (const [word, low] of lowered) {
      if (lower.includes(low)) problems.push(`room: ${path} names the project's own text ("${word}"); the kit was not written`);
    }
  }
  return problems;
}

// ---- the files that change in the zip

/** The example config with neutral values: project "Your project", UTC, a cap of 8, and the tier names without their angle brackets. */
export function neutralConfig(example) {
  const n = structuredClone(example);
  n.project = "Your project";
  n.timeZone = "UTC";
  n.sessionCap = 8;
  for (const seat of Object.values(n.models ?? {})) {
    for (const [role, value] of Object.entries(seat)) if (typeof value === "string") seat[role] = value.replace(/^<(.+)>$/, "$1");
  }
  return n;
}

/** The Room View page with its layout block rebuilt from the neutral config. */
async function neutralPage(html, example, root, read) {
  const neutral = neutralConfig(example);
  const readText = async (p) => (await read(relative(root, p))).data.toString("utf8");
  const { config, seats } = await readRoom(root, { load: async () => neutral, readText });
  return injectLayout(html, buildLayout({ config, seats }));
}

const KIT_README = `# The agent room kit

This kit sets up an "agent room" in your own project. The room is a small team of AI coding sessions, each in a set seat, with one orchestrator that you talk to. You say what you want built. The room plans it, builds it, checks it and ships it, and the orchestrator tells you what happened in plain English. A live page, the Room View, shows who is doing what. It works with any AI coding assistant that can run a shell: the \`launchers\` in \`room.config.json\` say how each one is started, and a \`manual\` launcher prints a prompt you paste into any chat.

## How to use it

1. Unzip this kit at the root of your own repo (the repo root; one you can push to): \`unzip room-kit.zip\`.
2. Open your AI coding assistant in that repo and ask it to follow \`skills/room-setup/SKILL.md\`.

The \`room-setup\` skill asks you for the details of your project, checks the tools it needs, and writes \`room.config.json\`. Then it tells you to start the room: that session becomes your orchestrator, starts the other seats that stay open while the room is open, and asks what the team should work on. A small test job proves the room works. The skill asks you before it puts anything on your default branch.

## Opening and closing the room

You open and close the room by hand. Nothing restarts on a schedule, so a job can run overnight.

- Start (\`skills/room-start/SKILL.md\`, or \`/room-start\` where your assistant supports it): makes the session you start it in the orchestrator, starts the chief of staff and the archivist (the planner starts with the first full-lane request), reads where the last room stopped, and asks what the team should work on.
- End (\`skills/room-end/SKILL.md\`): run in the orchestrator. Every session finishes what it is doing and saves its work and its log, the archivist writes one log for the whole room, and then every session ends.

## What is in the kit

- \`.room/\`: the standing rules, one instruction file per seat, and the tools the seats need.
- \`scripts/room/\`: the room's scripts and their tests (the \`room\` CLI, seats, shipping, the code map, the Room View builder).
- \`skills/\`: the skills the seats use, including the setup, start and end skills. \`node scripts/room/seat.mjs link-skills\` links them where your platform looks (\`.claude/skills\`, \`.agents/skills\`).
- \`view/\`: the Room View page.
- \`docs/\`: the \`room\` CLI contract and the other notes.
- \`room.config.example.json\`: every setting that belongs to your project, as placeholders. Setup turns it into \`room.config.json\`.

## What it needs from you

- An AI coding assistant that can run a shell, with your repo checked out.
- Node 22 or newer. Setup installs the other tools it uses (\`bash scripts/room/setup.sh\`).
- Your answers to the setup questions.

## What it never holds

No keys, no tokens and no session ids. Keys stay in environment variables, and nothing in the room prints one.
`;

// ---- reading the repo and writing the zip

/** `git` run in `cwd` as the function the pack wants: `(args) → Promise<stdout>`. Never prompts. */
export function gitIn(cwd) {
  return (args) =>
    new Promise((resolveGit, reject) => {
      execFile("git", args, { cwd, env: { ...gitEnv(process.env), GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
        if (!error) return resolveGit(stdout);
        reject(new Error(String(stderr).split("\n").find((l) => l.trim()) || error.message));
      });
    });
}

/** Reads a file of the repo as { data, mode }. */
const readIn = (root) => async (path) => {
  const full = join(root, path);
  return { data: await readFile(full), mode: (await stat(full)).mode & 0o777 };
};

/** The kit's tracked paths, sorted. Refuses a symbolic link; says which required file is not tracked. */
async function trackedPaths(git) {
  const pathspecs = [...KIT_DIRS.map((d) => d.replace(/\/$/, "")), ...KIT_FILES];
  let listing;
  try {
    listing = await git(["ls-files", "-s", "-z", "--", ...pathspecs]);
  } catch (e) {
    throw fail(`git could not list the files (${firstLine(e)}); run pack inside the repo`);
  }
  const paths = new Set();
  for (const record of listing.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const path = record.slice(tab + 1);
    if (record.startsWith("120000 ")) throw fail(`${path} is a symbolic link; the kit holds plain files only`);
    if (isKitPath(path)) paths.add(path);
  }
  for (const need of REQUIRED) if (!paths.has(need)) throw fail(`the kit needs ${need}, and git does not track it`);
  return [...paths].sort();
}

function runZip(program, args, { cwd, input }) {
  return new Promise((resolveZip, reject) => {
    const child = spawn(program, args, { cwd, env: { ...process.env, TZ: "UTC" }, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => reject(e.code === "ENOENT" ? fail("pack needs the zip program on the PATH (for example: apt-get install zip)") : e));
    child.on("close", (code) => (code === 0 ? resolveZip() : reject(fail(`zip failed (${stderr.split("\n").find((l) => l.trim()) || `exit ${code}`})`))));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** Writes `entries` ({path, data, mode}) to `out` as a zip: staged in a temp folder, fixed dates, sorted, no extra attributes. */
async function writeZip(entries, out, { zipProgram = "zip" } = {}) {
  const stage = await mkdtemp(join(tmpdir(), "room-kit-"));
  try {
    for (const { path, data, mode } of entries) {
      const file = join(stage, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, data);
      await chmod(file, mode & 0o111 ? 0o755 : 0o644);
      await utimes(file, FIXED_DATE, FIXED_DATE);
    }
    const names = entries.map((e) => e.path).sort();
    await runZip(zipProgram, ["-X", "-D", "-q", "kit.zip", "-@"], { cwd: stage, input: `${names.join("\n")}\n` });
    await mkdir(dirname(out), { recursive: true });
    const partial = `${out}.partial`;
    try {
      await copyFile(join(stage, "kit.zip"), partial);
      await rename(partial, out);
    } finally {
      await rm(partial, { force: true });
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

const sizeText = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export async function run(argv, deps = {}) {
  const root = deps.root ?? ROOT;
  const out = deps.out ?? ((t) => process.stdout.write(`${t}\n`));
  const err = deps.err ?? ((t) => process.stderr.write(`${t}\n`));
  const read = deps.read ?? readIn(root);
  const git = deps.git ?? gitIn(root);
  const load = deps.loadConfig ?? loadConfig;

  let target;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out" && target === undefined && argv[i + 1] && !argv[i + 1].startsWith("-")) target = argv[++i];
    else {
      err(USAGE);
      return 2;
    }
  }
  const outPath = target === undefined ? join(root, DEFAULT_OUT) : resolve(deps.cwd ?? process.cwd(), target);
  const shown = target ?? DEFAULT_OUT;

  try {
    const entries = new Map();
    for (const path of await trackedPaths(git)) {
      let file;
      try {
        file = await read(path);
      } catch (e) {
        throw fail(`${path} is tracked by git but could not be read (${firstLine(e)})`);
      }
      entries.set(path, { path, data: file.data, mode: file.mode });
    }

    // Only a config that does not exist (a fresh repo) leaves the live-config half of the guard off; only the fixed list is checked then.
    // A config that is there but cannot be read or is not JSON stops the pack with the loader's own message: a broken file must never
    // quietly switch the guard off.
    let config;
    try {
      config = await load(join(root, "room.config.json"));
    } catch (e) {
      if (e?.code !== "ENOENT") throw e;
      config = undefined;
    }
    let example;
    try {
      example = JSON.parse(entries.get(EXAMPLE).data.toString("utf8"));
    } catch (e) {
      throw fail(`${EXAMPLE} is not valid JSON (${firstLine(e)})`);
    }

    const page = entries.get(PAGE);
    page.data = Buffer.from(await neutralPage(page.data.toString("utf8"), example, root, read));
    entries.set(README_PATH, { path: README_PATH, data: Buffer.from(KIT_README), mode: 0o644 });

    const list = [...entries.values()];
    const problems = findProblems(list, forbiddenStrings(config));
    if (problems.length) {
      for (const line of problems.slice(0, 20)) err(line);
      if (problems.length > 20) err(`room: ... and ${problems.length - 20} more`);
      return 1;
    }

    await writeZip(list, outPath, { zipProgram: deps.zipProgram });
    out(`room: kit written to ${shown} (${list.length} files, ${sizeText((await stat(outPath)).size)})`);
    return 0;
  } catch (e) {
    const line = firstLine(e);
    err(line.startsWith("room: ") ? line : `room: ${line}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
