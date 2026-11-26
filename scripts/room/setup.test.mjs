// node --test scripts/room/setup.test.mjs
// scripts/room/setup.sh, the room's setup: what its install steps may see in their environment, and that the map build tells Graphify to use
// no model at all. The script runs here in a throw-away copy of the repo, with pretend npm, python3 and graphify programs on the PATH that
// write down the names of the variables they were started with.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./setup.sh", import.meta.url));
const GUARD = fileURLToPath(new URL("./hooks/pre-push", import.meta.url));

// Session secrets, invented. The values are checked for in everything the pretend tools write down.
const SECRETS = {
  EXAMPLE_API_KEY: "secret-example-1",
  OTHER_SERVICE_API_KEY: "secret-other-2",
  GITHUB_TOKEN: "secret-github-7",
  ANTHROPIC_API_KEY: "secret-anthropic-8",
  GEMINI_API_KEY: "secret-gemini-9",
  OPENAI_API_KEY: "secret-openai-10",
  npm_config__authToken: "secret-npm-auth-10",
  PIP_INDEX_URL: "https://user:secret-pip-pass-11@pypi.invalid/simple",
};
// What an installer needs in order to run and to reach the network through the session's proxy.
const NEEDED = {
  LANG: "C.UTF-8",
  HTTPS_PROXY: "http://proxy.invalid:3128",
  HTTP_PROXY: "http://proxy.invalid:3128",
  NO_PROXY: "localhost",
  https_proxy: "http://proxy.invalid:3128",
  no_proxy: "localhost",
  NODE_EXTRA_CA_CERTS: "/ca/bundle.pem",
  SSL_CERT_FILE: "/ca/bundle.pem",
  REQUESTS_CA_BUNDLE: "/ca/bundle.pem",
  npm_config_cache: "/cache/npm",
  NPM_CONFIG_USERCONFIG: "/etc/npmrc",
  npm_config_https_proxy: "http://proxy.invalid:3128",
  PIP_CACHE_DIR: "/cache/pip",
  PIP_CERT: "/ca/bundle.pem",
};

// The ordinary programs the script uses. They are linked into the pretend PATH one by one, so a ruflo or graphify installed on this
// machine is not found and the install steps really run.
const PLAIN_TOOLS = ["bash", "sh", "env", "git", "timeout", "grep", "sed", "tr", "head", "cat", "date", "mkdir", "rm", "mv", "cut", "sort", "dirname", "sleep", "nohup", "setsid", "kill", "cp", "chmod"];
const whereIs = (name) => spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();

/** A repo copy holding the script, and pretend tools in `bin/`. Returns where things are. */
async function setup(t, { graphify = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "room-hook-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  const logs = join(dir, "logs");
  await mkdir(join(repo, "scripts", "room"), { recursive: true });
  await mkdir(bin, { recursive: true });
  await mkdir(logs, { recursive: true });
  await mkdir(join(dir, "home"), { recursive: true });
  for (const name of PLAIN_TOOLS) {
    const real = whereIs(name);
    if (real.startsWith("/")) await symlink(real, join(bin, name));
  }
  await copyFile(HOOK, join(repo, "scripts", "room", "setup.sh"));
  await mkdir(join(repo, "scripts", "room", "hooks"), { recursive: true });
  await copyFile(GUARD, join(repo, "scripts", "room", "hooks", "pre-push"));
  // A git repo, so `git rev-parse HEAD` can name the commit for the map step.
  for (const args of [["init", "-q"], ["-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "x"]]) {
    spawnSync("git", args, { cwd: repo, stdio: "ignore" });
  }

  // Each pretend tool writes "<tool> <args>" and then its environment (names and values) to logs/<tool>.log.
  const tool = async (name, body) => {
    await writeFile(join(bin, name), `#!/bin/bash\n{ echo "ARGS $*"; env | sort; } >> "${join(logs, `${name}.log`)}"\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  };
  await tool("npm", "exit 0");
  await tool("python3", 'if [[ "$*" == *"pip show"* ]]; then exit 1; fi\nexit 0');
  if (graphify) {
    await tool("graphify", 'mkdir -p graphify-out && echo "{}" > graphify-out/graph.json\nexit 0');
  }
  const log = async (name) => readFile(join(logs, `${name}.log`), "utf8").catch(() => "");
  const env = {
    PATH: bin,
    HOME: join(dir, "home"),
    TMPDIR: dir,
    ...SECRETS,
    ...NEEDED,
  };
  return { dir, repo, env, log, hook: join(repo, "scripts", "room", "setup.sh") };
}

// Everything an installer may see: what it needs, plus the few a shell adds to any program it starts.
const ALLOWED = new Set([...Object.keys(NEEDED), "PATH", "HOME", "LANG", "TMPDIR", "PWD", "OLDPWD", "SHLVL", "_"]);
const names = (text) => new Set(text.split("\n").filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map((l) => l.slice(0, l.indexOf("="))));

test("the script's install steps run with a scrubbed environment: the session's keys are not visible to npm or pip, and what they need is", async (t) => {
  const r = await setup(t);
  const run = spawnSync("bash", [r.hook], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^room: ruflo failed$/m, "(the pretend npm installs nothing, so the step reports failed)");

  for (const tool of ["npm", "python3"]) {
    const text = await r.log(tool);
    assert.ok(text.length > 0, `${tool} was run`);
    for (const [name, value] of Object.entries(SECRETS)) {
      assert.ok(!names(text).has(name), `${tool} could see ${name}`);
      assert.ok(!text.includes(value), `${tool} could see the value of ${name}`);
    }
    for (const name of ["PATH", "HOME", "LANG", "TMPDIR"]) assert.ok(names(text).has(name), `${tool} lost ${name}`);
    for (const name of Object.keys(NEEDED)) assert.ok(names(text).has(name), `${tool} lost ${name}`);
    const extra = [...names(text)].filter((n) => !ALLOWED.has(n));
    assert.deepEqual(extra, [], `${tool} got variables it does not need`);
  }
});

test("the install lines keep their pinned versions and still run (the scrub changes the environment, not the command)", async (t) => {
  const r = await setup(t);
  spawnSync("bash", [r.hook], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
  const pins = { ruflo: /^RUFLO_VERSION="([^"]+)"/m.exec(await readFile(HOOK, "utf8"))[1], graphify: /^GRAPHIFY_VERSION="([^"]+)"/m.exec(await readFile(HOOK, "utf8"))[1] };
  const npm = await r.log("npm");
  assert.ok(npm.split("\n").includes(`ARGS install -g ruflo@${pins.ruflo}`), "ruflo pin");
  assert.doesNotMatch(npm, /beads/, "bd is no longer installed");
  assert.ok((await r.log("python3")).split("\n").includes(`ARGS -m pip install --user graphifyy==${pins.graphify}`), "graphify pin");
});

test("every third-party command the script starts (installs and version checks) goes through the scrub (a check on the file itself)", async () => {
  const text = await readFile(HOOK, "utf8");
  const code = text.split("\n").filter((l) => !l.trim().startsWith("#"));
  const guarded = code.filter((l) => l.includes('timeout "$STEP_TIMEOUT"'));
  assert.ok(guarded.length >= 4, `found the step commands: ${guarded.join(" | ")}`);
  for (const line of guarded) assert.ok(line.includes('"${SCRUB[@]}"'), `not scrubbed: ${line.trim()}`);
  for (const needle of ["npm install -g", "pip install --user", "--break-system-packages"]) {
    assert.ok(guarded.some((l) => l.includes(needle)), `no scrubbed line runs ${needle}`);
  }
  assert.ok(code.some((l) => /"\$\{SCRUB\[@\]\}" python3 -m pip show/.test(l)), "pip show is scrubbed");
  assert.ok(!code.some((l) => /\bnpx\b/.test(l)), "the script runs no npx of its own");
});

test("the scrub drops anything token-like even under an allowed prefix, and a URL that carries a password", async (t) => {
  const r = await setup(t);
  spawnSync("bash", [r.hook], { cwd: r.repo, env: { ...r.env, NPM_CONFIG_PASSWORD: "p", npm_config_always_auth: "true", PIP_KEY_FILE: "/k", PIP_PROXY_URL: "http://u:pw@proxy.invalid" }, encoding: "utf8", timeout: 60_000 });
  const seen = names(await r.log("npm"));
  for (const name of ["NPM_CONFIG_PASSWORD", "npm_config_always_auth", "PIP_KEY_FILE", "PIP_PROXY_URL", "npm_config__authToken", "PIP_INDEX_URL"]) assert.ok(!seen.has(name), `${name} got through`);
  assert.ok(seen.has("npm_config_cache") && seen.has("PIP_CERT"), "the cache and certificate settings did");
});

test("the map build tells Graphify to use no model (GRAPHIFY_BACKEND=none) and takes the AI keys out", async (t) => {
  const r = await setup(t, { graphify: true });
  const run = spawnSync("bash", [r.hook, "--build-map", "abc1234"], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const text = await r.log("graphify");
  assert.match(text, /^ARGS extract .* --code-only$/m);
  assert.match(text, /^GRAPHIFY_BACKEND=none$/m);
  for (const name of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY"]) assert.ok(!names(text).has(name), `${name} reached Graphify`);
});

test("a GRAPHIFY_BACKEND already set in the session is overridden, not trusted", async (t) => {
  const r = await setup(t, { graphify: true });
  spawnSync("bash", [r.hook, "--build-map", "abc1234"], { cwd: r.repo, env: { ...r.env, GRAPHIFY_BACKEND: "other" }, encoding: "utf8", timeout: 60_000 });
  const text = await r.log("graphify");
  assert.match(text, /^GRAPHIFY_BACKEND=none$/m);
  assert.doesNotMatch(text, /^GRAPHIFY_BACKEND=other$/m);
});

test("the script installs the pre-push guard where git says, mode 755, and does it again on the next start", async (t) => {
  const r = await setup(t);
  const run = spawnSync("bash", [r.hook], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
  assert.match(run.stdout, /^room: guard ready$/m, run.stdout + run.stderr);
  const dest = join(r.repo, ".git", "hooks", "pre-push");
  assert.equal(await readFile(dest, "utf8"), await readFile(GUARD, "utf8"));
  assert.equal((await stat(dest)).mode & 0o777, 0o755);
  await writeFile(dest, "stale\n");
  spawnSync("bash", [r.hook], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
  assert.equal(await readFile(dest, "utf8"), await readFile(GUARD, "utf8"), "an older copy is overwritten");
});

test("the script leaves the guard out and says so when core.hooksPath is set", async (t) => {
  const r = await setup(t);
  spawnSync("git", ["config", "core.hooksPath", join(r.dir, "elsewhere")], { cwd: r.repo });
  const run = spawnSync("bash", [r.hook], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
  assert.match(run.stdout, /^room: guard skipped$/m);
  assert.match(run.stderr, /core\.hooksPath is set/);
  assert.equal(run.status, 0, "the script never blocks a session from starting");
  await assert.rejects(stat(join(r.repo, ".git", "hooks", "pre-push")), { code: "ENOENT" });
});

test("the script prints only plain 'room: <tool> <state>' lines, never fails, and works twice in a row", async (t) => {
  const r = await setup(t);
  for (let i = 0; i < 2; i++) {
    const run = spawnSync("bash", [r.hook], { cwd: r.repo, env: r.env, encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    for (const line of run.stdout.split("\n").filter(Boolean)) assert.match(line, /^room: [a-z]+ [a-z]+$/, line);
  }
});

test("session-start.sh is a thin shim that runs setup.sh", async () => {
  const shim = await readFile(fileURLToPath(new URL("./session-start.sh", import.meta.url)), "utf8");
  assert.match(shim, /exec bash .*setup\.sh/);
});
