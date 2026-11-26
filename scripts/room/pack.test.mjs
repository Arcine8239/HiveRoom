// node --test scripts/room/pack.test.mjs
// The portable room kit. These tests copy this tree into a throw-away git repo (so they work whether or not the tree is itself a repo),
// build the real zip from it into a temp folder and read it back with the system `unzip` (-Z1 lists it, -p prints a file). The zip ships
// inside itself (this file is in it), so this file holds no project string and no key-shaped text: every such value below is built from
// pieces.
import { strict as assert } from "node:assert";
import { execFile, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { SECRET_PATTERNS, forbiddenStrings, gitIn, isSpecific, neutralConfig, run } from "./pack.mjs";
import { loadConfig } from "./seat.mjs";
import { buildLayout, readRoom } from "./view/build.mjs";

const sh = promisify(execFile);

/** The tools the zip tests need: pack writes the zip with `zip`, and these tests read it back with `unzip`. */
const missingTools = ["zip", "unzip"].filter((program) => spawnSync(program, ["-v"], { stdio: "ignore" }).error);
const skipZip = missingTools.length ? `${missingTools.join(" and ")} ${missingTools.length > 1 ? "are" : "is"} not on the PATH, and the tests that build or read a real zip need it (for example: apt-get install zip unzip)` : false;
/** A test that builds or reads a real zip: skipped, with the reason, where zip or unzip is missing. */
const zipTest = (name, fn) => test(name, { skip: skipZip }, fn);
const SOURCE = fileURLToPath(new URL("../../", import.meta.url));

// ---- the kit's allow-list, written out again here on purpose (the test must not trust the code it checks)

const ALLOWED_DIRS = [".room/", "scripts/room/", "skills/", "view/", "docs/"];
const ALLOWED_FILES = ["room.config.example.json", "DEFAULT-RULES.md", "PROJECT-RULES.md", "AGENTS.md", "ROOM-KIT-README.md"];
const REQUIRED_FILES = ["view/index.html", "room.config.example.json", ".room/rules.md", "skills/room-setup/SKILL.md", "skills/room-start/SKILL.md", "skills/room-end/SKILL.md"];
const allowed = (p) => ALLOWED_FILES.includes(p) || ALLOWED_DIRS.some((d) => p.startsWith(d));

/** Text that must never ship, built from pieces so this file does not hold it. Matched in any letter case. */
const FORBIDDEN = [["Acme", "Private", "Project"].join(" "), ["acme", "private", "project"].join("-")];
/** The key prefixes the pack looks for. */
const PREFIXES = ["sk-", "eyJ", "ghp_", "github_pat_", "gsk_", "AIza"];

// ---- a throw-away repo holding a copy of this tree

const dirs = [];
const temp = async (name) => {
  const dir = await mkdtemp(join(tmpdir(), `room-pack-${name}-`));
  dirs.push(dir);
  return dir;
};
after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" };
// Built from pieces, like the other project strings: this file ships in the kit, which must hold none of the live config's values.
const PROJECT = ["Zanzibar", "Quasar", "Works"].join(" ");
const LIVE_CONFIG = { project: PROJECT, repoUrl: ["https://example.test", "zq", "works"].join("/"), workBranch: ["zq", "work-branch-1"].join("/"), deployBranch: "main", sessionCap: 6 };

let fixture;
/** { root, git }: a git repo holding this tree plus a room.config.json of an invented project. */
function repo() {
  fixture ??= (async () => {
    const root = await temp("repo");
    await cp(SOURCE, root, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (src) => !/(^|\/)(node_modules|dist|graphify-out|\.git)(\/|$)/.test(src.slice(SOURCE.length)),
    });
    await writeFile(join(root, "room.config.json"), JSON.stringify(LIVE_CONFIG));
    const git = (args) => sh("git", args, { cwd: root, env: { ...process.env, ...GIT_ENV } }).then((r) => r.stdout);
    await git(["init", "-q"]);
    await git(["add", "-A"]);
    await git(["commit", "-q", "-m", "fixture"]);
    return { root, git: gitIn(root) };
  })();
  return fixture;
}

const capture = () => {
  const out = [];
  const err = [];
  return { out, err, deps: { out: (t) => out.push(t), err: (t) => err.push(t) } };
};

let built;
/** Builds the kit once: { zip, files, extracted, out, err, code, root, was, rawWas } (`was` is the repo's Room View page as text, `rawWas` as bytes). */
function build() {
  built ??= (async () => {
    const { root } = await repo();
    const dir = await temp("kit");
    const zip = join(dir, "room-kit.zip");
    const rawWas = await readFile(join(root, "view/index.html"));
    const c = capture();
    const code = await run(["--out", zip], { ...c.deps, root });
    const rawNow = await readFile(join(root, "view/index.html"));
    if (code !== 0) throw new Error(`pack failed (exit ${code}): ${c.err.join(" | ")}`); // every test below needs the zip
    const files = (await sh("unzip", ["-Z1", zip], { maxBuffer: 1 << 24 })).stdout.split("\n").filter(Boolean);
    const extracted = join(dir, "x");
    await sh("unzip", ["-q", zip, "-d", extracted], { maxBuffer: 1 << 24 });
    return { root, zip, files, extracted, out: c.out, err: c.err, code, was: rawWas.toString("utf8"), rawWas, rawNow };
  })();
  return built;
}
const unzipText = async (zip, path) => (await sh("unzip", ["-p", zip, path], { maxBuffer: 1 << 26 })).stdout;

// ---- what the zip holds

zipTest("pack builds the zip and says so in one room: line", async () => {
  const b = await build();
  assert.equal(b.code, 0, b.err.join("\n"));
  assert.deepEqual(b.err, []);
  assert.equal(b.out.length, 1);
  const m = /^room: kit written to (.+) \((\d+) files, ([\d.]+ (?:B|KB|MB))\)$/.exec(b.out[0]);
  assert.ok(m, b.out[0]);
  assert.equal(m[1], b.zip);
  assert.equal(Number(m[2]), b.files.length, "the count is the number of files in the zip");
});

zipTest("the zip lists only the kit's paths, none twice, none a directory", async () => {
  const b = await build();
  assert.ok(b.files.length > 100);
  assert.equal(new Set(b.files).size, b.files.length, "no path twice");
  for (const p of b.files) {
    assert.ok(allowed(p), `${p} is not a kit path`);
    assert.ok(!p.endsWith("/") && !p.startsWith("/") && !p.split("/").includes(".."), `${p} is not a plain relative file path`);
  }
  for (const p of [...REQUIRED_FILES, "ROOM-KIT-README.md"]) assert.ok(b.files.includes(p), `${p} is missing from the zip`);
});

zipTest("everything in the zip but the generated README is tracked by git (untracked and ignored files never ship)", async () => {
  const b = await build();
  const tracked = new Set((await sh("git", ["-C", b.root, "ls-files", "-z"], { maxBuffer: 1 << 28 })).stdout.split("\0"));
  for (const p of b.files) if (p !== "ROOM-KIT-README.md") assert.ok(tracked.has(p), `${p} is not tracked by git`);
  for (const p of b.files) assert.ok(!/(^|\/)(node_modules|graphify-out|dist)\//.test(p), p);
  assert.ok(!b.files.includes("room.config.json"), "the project's own config never ships");
});

zipTest("the zip is the same bytes every time (a fixed order and fixed dates)", async () => {
  const b = await build();
  const again = join(await temp("again"), "room-kit.zip");
  const c = capture();
  assert.equal(await run(["--out", again], { ...c.deps, root: b.root }), 0, c.err.join("\n"));
  assert.ok((await readFile(again)).equals(await readFile(b.zip)), "two builds differ");
});

zipTest("the build leaves the repo's own Room View page as it was", async () => {
  const b = await build();
  assert.ok(b.rawNow.equals(b.rawWas), "the page changed, byte for byte");
});

// ---- no secrets, nothing from this project

/** Every file in the zip as { path, text }, read from the extracted copy. */
async function everything(b) {
  return Promise.all(b.files.map(async (path) => ({ path, text: await readFile(join(b.extracted, path), "utf8") })));
}

test("the secret patterns catch every key prefix, and leave ordinary words alone", () => {
  const body = "a1B2c3D4e5F6g7H8i9J0";
  for (const prefix of PREFIXES) {
    const token = prefix === "eyJ" ? `eyJ${body}.${body}` : `${prefix}${body}`;
    for (const text of [token, `KEY=${token}`, `"${token}"`, `see ${token} here`]) {
      assert.ok(SECRET_PATTERNS.some((p) => p.rx.test(text)), `${prefix} token not caught in: ${prefix}…`);
    }
  }
  for (const text of ["task-force-planning-ahead-of-time", "desk-checking-the-results-carefully", "rfc-9110-http-semantics-document", "risk-based-testing-of-everything", "Kafka eyJ", "an AIza", "the sk- prefix", "mask-xxxxxxxxxxxxxxxxxxxx"]) {
    assert.ok(!SECRET_PATTERNS.some((p) => p.rx.test(text)), `a false alarm on: ${text}`);
  }
  for (const prefix of PREFIXES) assert.ok(SECRET_PATTERNS.some((p) => p.name === prefix), `no pattern for ${prefix}`);
});

zipTest("the zip holds no key-shaped text", async () => {
  const b = await build();
  const hits = [];
  for (const { path, text } of await everything(b)) for (const { name, rx } of SECRET_PATTERNS) if (rx.test(text)) hits.push(`${path} (${name})`);
  assert.deepEqual(hits, []);
});

zipTest("the zip names nothing from the old project or from the live config, in any letter case", async () => {
  const b = await build();
  const own = forbiddenStrings(LIVE_CONFIG).filter((w) => !FORBIDDEN.includes(w));
  assert.ok(own.length >= 1, "the live config gave no project value to look for, beyond the fixed list");
  const words = [...FORBIDDEN, ...own];
  const hits = [];
  for (const { path, text } of await everything(b)) {
    const lower = text.toLowerCase();
    for (const word of words) if (lower.includes(word.toLowerCase())) hits.push(`${path} holds "${word}"`);
  }
  assert.deepEqual(hits, []);
  // This file and the seat test ship in the zip, so their own source must be clean too.
  for (const p of ["scripts/room/pack.test.mjs", "scripts/room/pack.mjs", "scripts/room/seat.test.mjs"]) assert.ok(b.files.includes(p), p);
});

test("forbiddenStrings: the project's own specific values, without empty, placeholder, short or common ones", () => {
  const config = {
    project: PROJECT,
    repoUrl: LIVE_CONFIG.repoUrl,
    workBranch: LIVE_CONFIG.workBranch,
    deployBranch: "main",
    defaultBranch: "",
    board: { remote: `${LIVE_CONFIG.repoUrl}-board.git` },
  };
  const words = forbiddenStrings(config);
  for (const w of [PROJECT, LIVE_CONFIG.repoUrl, LIVE_CONFIG.workBranch, config.board.remote]) assert.ok(words.includes(w), w);
  assert.ok(!words.includes("main"), "a branch called main would match ordinary words");
  for (const common of ["room/setup", "production", "development", "release/1", "staging", "Acme"]) {
    const w = forbiddenStrings({ project: common, workBranch: common, deployBranch: common });
    assert.ok(!w.includes(common), `${common} is a common value, not a leak`);
  }
  assert.ok(forbiddenStrings({ workBranch: "some/branch-1" }).includes("some/branch-1"));
  assert.ok(forbiddenStrings({ deployBranch: "release/production-1" }).includes("release/production-1"));
  assert.ok(!words.includes(""));
  assert.ok(!words.some((w) => w.startsWith("<")));
  assert.deepEqual(forbiddenStrings({}), forbiddenStrings(undefined), "no config gives just the fixed list");
  assert.ok(forbiddenStrings({}).length >= 2);
});

// ---- the files the pack rewrites

test("neutralConfig: the example config with a neutral project, UTC, a cap of 8 and real tier names", async () => {
  const example = JSON.parse(await readFile(join(SOURCE, "room.config.example.json"), "utf8"));
  const n = neutralConfig(example);
  assert.equal(n.project, "Your project");
  assert.equal(n.timeZone, "UTC");
  assert.equal(n.sessionCap, 8);
  assert.equal(n.models.orchestrator.lead, "deep");
  assert.equal(n.localStack.serve, example.localStack.serve, "other values stay as they are");
  assert.equal(example.project, "<your project's name>", "the example it was given is not changed");
  // A real room can be laid out from it.
  const { config, seats } = await readRoom(SOURCE, { load: async () => n });
  assert.ok(buildLayout({ config, seats }).tables.length > 5);
});

zipTest("the kit's Room View page reads YOUR PROJECT HQ and is the layout build.mjs makes from the neutral config", async () => {
  const b = await build();
  const kit = await unzipText(b.zip, "view/index.html");
  const block = /<script type="application\/json" id="room-layout">([\s\S]*?)<\/script>/.exec(kit);
  assert.ok(block, "the page has its layout block");
  const layout = JSON.parse(block[1]);
  assert.equal(layout.sign, "YOUR PROJECT HQ");
  assert.equal(layout.project, "Your project");
  assert.equal(layout.timeZone, "UTC");
  assert.equal(layout.sessionCap, 8);
  // A short or common project name (isSpecific says no) can be ordinary page text; the any-case check above covers the specific ones.
  if (isSpecific(LIVE_CONFIG.project)) assert.ok(!kit.includes(LIVE_CONFIG.project), "the live project name is still on the page");

  // The kit's own build.mjs, in the extracted copy, says the page is up to date for the neutral config (and not for another one).
  const example = JSON.parse(await unzipText(b.zip, "room.config.example.json"));
  const dir = await temp("neutral");
  const neutral = join(dir, "neutral.json");
  await writeFile(neutral, JSON.stringify(neutralConfig(example)));
  const buildScript = join(b.extracted, "scripts/room/view/build.mjs");
  const ok = await sh(process.execPath, [buildScript, "--check", "--config", neutral]);
  assert.match(ok.stdout, /^room view: the layout is up to date/);
  const other = join(dir, "other.json");
  await writeFile(other, JSON.stringify({ ...neutralConfig(example), project: "Another Co" }));
  await assert.rejects(sh(process.execPath, [buildScript, "--check", "--config", other]), (e) => e.code === 1 && /out of date/.test(e.stderr));
});

// ---- the skills and the README

zipTest("the kit carries the setup, start and end skills with their frontmatter and Never lists", async () => {
  const b = await build();
  for (const name of ["room-setup", "room-start", "room-end"]) {
    const skill = await unzipText(b.zip, `skills/${name}/SKILL.md`);
    assert.match(skill, new RegExp(`^---\\nname: ${name}\\ndescription: .+\\n---\\n`), `${name} has its frontmatter`);
    assert.match(skill, /^## Never\b/m, `${name} has a Never list`);
  }
});

zipTest("the kit's README says what it is and how to start, for any AI assistant", async () => {
  const b = await build();
  const readme = await unzipText(b.zip, "ROOM-KIT-README.md");
  assert.match(readme, /^# /);
  assert.match(readme, /any AI coding assistant/i);
  assert.match(readme, /repo root|root of (your|the) repo/i);
  assert.ok(readme.includes("skills/room-setup/SKILL.md"));
  assert.match(readme, /unzip/i);
  assert.doesNotMatch(readme, /Claude Code cloud session/i);
});

zipTest("room.config.example.json carries the launchers, board and protected blocks, and no old project keys", async () => {
  const b = await build();
  const example = JSON.parse(await unzipText(b.zip, "room.config.example.json"));
  assert.deepEqual(Object.keys(example.launchers).sort(), ["aider", "claude", "codex", "gemini", "manual", "opencode"]);
  assert.deepEqual(Object.keys(example.board).sort(), ["branch", "mode", "remote"]);
  assert.deepEqual(Object.keys(example.localStack).sort(), ["build", "builtDir", "install", "readyPath", "serve"]);
  assert.match(example.localStack.serve, /\{port\}/);
  for (const gone of ["ciVars", "liveHosts", "supabase", "memory", "modelIds"]) assert.ok(!(gone in example), gone);
});

// ---- failures (the pack's own checks; nothing is written)

const failing = async (argv, deps) => {
  const { root } = await repo();
  const c = capture();
  const code = await run(argv, { ...c.deps, root, ...deps });
  return { code, out: c.out, err: c.err.join("\n") };
};
const realRead = async (p) => {
  const { root } = await repo();
  return { data: await readFile(join(root, p)), mode: (await stat(join(root, p))).mode & 0o777 };
};
const withFile = (path, change) => async (p) => {
  const r = await realRead(p);
  return p === path ? { ...r, data: Buffer.from(change(r.data.toString("utf8"))) } : r;
};

test("pack gives its usage and exits 2 on bad arguments", async () => {
  for (const argv of [["--bogus"], ["--out"], ["--out", "a.zip", "b.zip"], ["extra"]]) {
    const r = await failing(argv, {});
    assert.equal(r.code, 2, argv.join(" "));
    assert.match(r.err, /^usage: node scripts\/room\/pack\.mjs \[--out <path>\]/);
    assert.deepEqual(r.out, []);
  }
});

test("pack refuses to write a zip when a file holds a key-shaped token", async () => {
  const out = join(await temp("secret"), "room-kit.zip");
  const token = ["gsk", "_", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("");
  const r = await failing(["--out", out], { read: withFile("scripts/room/seat.mjs", (t) => `${t}\n// ${token}\n`) });
  assert.equal(r.code, 1);
  assert.match(r.err, /^room: scripts\/room\/seat\.mjs holds text that looks like a key \(gsk_\); the kit was not written/);
  assert.ok(!r.err.includes(token), "the token itself is never printed");
  await assert.rejects(stat(out), { code: "ENOENT" });
});

test("pack refuses to write a zip that names the old project, however it is cased", async () => {
  const out = join(await temp("name"), "room-kit.zip");
  const name = FORBIDDEN[0].toUpperCase();
  const r = await failing(["--out", out], { read: withFile("docs/CLI.md", (t) => `${t}\n${name} HQ\n`) });
  assert.equal(r.code, 1);
  assert.match(r.err, /^room: docs\/CLI\.md names the project's own text \("[^"]+"\); the kit was not written/);
  await assert.rejects(stat(out), { code: "ENOENT" });
  // A value from the live config is caught too.
  const r2 = await failing(["--out", out], { loadConfig: async () => ({ project: "Borealis Nimbus Labs" }), read: withFile("docs/CLI.md", (t) => `${t}\nborealis nimbus labs\n`) });
  assert.equal(r2.code, 1);
  assert.match(r2.err, /docs\/CLI\.md names the project's own text/);
});

/** pack's config loader pointed at a temp folder, so the real loadConfig tells a missing file from a broken one. */
const configIn = (dir) => ({ loadConfig: () => loadConfig(join(dir, "room.config.json")) });

test("a room.config.json that is there but broken stops the pack with the loader's message, and writes nothing", async () => {
  // Treating any load error as "no config yet" would switch off the project-text half of the guard without a word.
  const cases = [
    ["not JSON", (dir) => writeFile(join(dir, "room.config.json"), "{ not json"), /^room: .*room\.config\.json is not valid JSON/],
    ["not an object", (dir) => writeFile(join(dir, "room.config.json"), "[]"), /^room: .*room\.config\.json is not valid JSON \(not an object\)/],
    ["unreadable", (dir) => mkdir(join(dir, "room.config.json")), /^room: .*room\.config\.json could not be read/],
  ];
  for (const [name, breakIt, message] of cases) {
    const dir = await temp("config");
    await breakIt(dir);
    const out = join(await temp("config-out"), "room-kit.zip");
    const r = await failing(["--out", out], configIn(dir));
    assert.equal(r.code, 1, name);
    assert.match(r.err, message, name);
    assert.deepEqual(r.out, [], name);
    await assert.rejects(stat(out), { code: "ENOENT" });
  }
});

zipTest("with no room.config.json at all (a fresh repo) the pack still builds, and still checks the fixed list", async () => {
  const dir = await temp("fresh");
  const out = join(await temp("fresh-out"), "room-kit.zip");
  const r = await failing(["--out", out], configIn(dir));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out[0], /^room: kit written to /);
  assert.ok((await stat(out)).size > 0);
  const leak = await failing(["--out", join(await temp("fresh-leak"), "x.zip")], { ...configIn(dir), read: withFile("docs/CLI.md", (t) => `${t}\n${FORBIDDEN[1]}\n`) });
  assert.equal(leak.code, 1);
  assert.match(leak.err, /^room: docs\/CLI\.md names the project's own text/);
});

test("pack's git ignores a stray GIT_DIR, GIT_WORK_TREE or GIT_INDEX_FILE in the environment", async () => {
  const { root } = await repo();
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE };
  process.env.GIT_DIR = join(tmpdir(), "room-pack-nowhere.git");
  process.env.GIT_WORK_TREE = join(tmpdir(), "room-pack-nowhere");
  process.env.GIT_INDEX_FILE = join(tmpdir(), "room-pack-nowhere-index");
  try {
    const top = (await gitIn(root)(["rev-parse", "--show-toplevel"])).trim();
    assert.equal(top, root.replace(/\/$/, ""));
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("pack says which required file git does not track", async () => {
  const { git } = await repo();
  const r = await failing(["--out", join(await temp("req"), "x.zip")], {
    git: async (args) => (await git(args)).split("\0").filter((l) => !l.endsWith("\tview/index.html")).join("\0"),
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /^room: the kit needs view\/index\.html, and git does not track it/);
});

test("pack refuses a symbolic link in the kit's folders", async () => {
  const { git } = await repo();
  const r = await failing(["--out", join(await temp("link"), "x.zip")], {
    git: async (args) => `${await git(args)}120000 0000000000000000000000000000000000000000 0\t.room/link\0`,
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /^room: \.room\/link is a symbolic link/);
});

test("pack says plainly when the zip program is not installed", async () => {
  const r = await failing(["--out", join(await temp("nozip"), "x.zip")], { zipProgram: "room-pack-test-no-such-zip" });
  assert.equal(r.code, 1);
  assert.match(r.err, /^room: pack needs the zip program on the PATH/);
});

zipTest("the output folder is made when it is missing, and the old zip is replaced whole", async () => {
  const dir = await temp("nested");
  const out = join(dir, "a", "b", "kit.zip");
  assert.equal((await failing(["--out", out], {})).code, 0);
  await writeFile(out, "not a zip");
  assert.equal((await failing(["--out", out], {})).code, 0);
  assert.ok((await readFile(out)).equals(await readFile((await build()).zip)));
  assert.deepEqual((await readdir(join(dir, "a", "b"))).sort(), ["kit.zip"], "no half-written file is left beside it");
});
