// node --test scripts/room/map-read.test.mjs
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseEvents } from "./lib/events.mjs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { GRAPH_PATH, aiKeyFreeEnv, graphifyEnv, run } from "./map-read.mjs";

const NOW = new Date("2026-10-20T03:00:00Z");
const HOUR = 3600 * 1000;
const TAIL = "; ask the archivist to check it if it matters";
const STALE_TEXT = `room: the map is out of date: code changed since it was built${TAIL}`;
const stale = (paths) => `room: the map is out of date: code changed since it was built (${paths})${TAIL}`;
const FRESH = { commit: "abc123", builtAt: new Date(NOW.getTime() - 2 * HOUR).toISOString() };

// What Graphify 0.9.120 prints : labels repeat, the path is in src=.
const ANSWER = [
  "Graph: graphify-out/graph.json (18844 nodes) | Traversal: BFS depth=2 | Start (given): ['auth.ts'] | 4 nodes found",
  "",
  "NODE auth.ts [src=packages/world/src/auth.ts loc=L1 community=2]",
  "NODE AuthPort [src=packages/world/src/auth.ts loc=L29 community=28]",
  "NODE index.ts [src=packages/world/src/index.ts loc=L1 community=2]",
  "NODE index.ts [src=apps/web/src/index.ts loc=L1 community=7]",
  "NODE ref_react [src= loc=L1 community=9]",
  "EDGE auth.ts --imports_from [EXTRACTED context=import]--> index.ts at=packages/world/src/auth.ts:L1",
  "",
].join("\n");

/** A run with everything it touches replaced; `over` swaps any dep. */
async function go(argv, over = {}) {
  const out = [];
  const err = [];
  const asked = [];
  const deps = {
    graphify: over.graphify ?? (async (args) => (asked.push(args), { stdout: over.stdout ?? ANSWER })),
    readMeta: async () => ("meta" in over ? over.meta : FRESH),
    graphExists: async () => over.graph ?? true,
    isBuilding: async () => over.building ?? false,
    changedSince: async (commit) => (over.changedSeen?.push(commit), "changed" in over ? over.changed : []),
    isDir: async (p) => (over.dirs ?? []).includes(p),
    readGraph: async () => over.graphJson ?? { nodes: [], links: [] },
    sleep: async (ms) => over.slept?.push(ms),
    now: () => NOW,
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    ...(over.deps ?? {}),
  };
  const code = await run(argv, deps);
  return { code, out, err, asked, events: parseEvents(out.join("\n")) };
}

test("no --agent: usage on stderr, exit 2, Graphify never asked", async () => {
  const r = await go(["packages/world/src/auth.ts"]);
  assert.equal(r.code, 2);
  assert.deepEqual(r.err, ["usage: map-read --agent <id> [--mode impact|explain|path] [--depth N] <scope>"]);
  assert.deepEqual(r.asked, []);
  assert.deepEqual(r.out, []);
});

test("--agent without a scope, an --agent with no id, or a scope that looks like a flag: usage, exit 2", async () => {
  for (const argv of [["--agent", "fe1"], ["--agent"], [], ["--agent", "fe1", "--graph", "other.json"], ["--agent", "fe1", "a.ts", "--seed"]]) {
    const r = await go(argv);
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.deepEqual(r.err, ["usage: map-read --agent <id> [--mode impact|explain|path] [--depth N] <scope>"], JSON.stringify(argv));
    assert.deepEqual(r.asked, []);
  }
});

test("it asks Graphify's read-only query with the scope as question and seed, against the repo's graph", async () => {
  const r = await go(["--agent", "fe1", "packages/world/src/auth.ts"]);
  assert.deepEqual(r.asked, [["query", "packages/world/src/auth.ts", "--seed", "packages/world/src/auth.ts", "--graph", GRAPH_PATH]]);
  assert.ok(GRAPH_PATH.endsWith("graphify-out/graph.json"), GRAPH_PATH);
});

test("several scope words: all of them are the question, the first is the seed; --agent may come after", async () => {
  const r = await go(["packages/world/src/auth.ts", "packages/world/src/db.ts", "--agent", "fe1"]);
  assert.deepEqual(r.asked[0].slice(0, 4), ["query", "packages/world/src/auth.ts packages/world/src/db.ts", "--seed", "packages/world/src/auth.ts"]);
  assert.equal(r.events[0].detail.scope, "packages/world/src/auth.ts packages/world/src/db.ts");
});

test("it prints Graphify's answer, then one ROOM_EVENT with {scope, files, ktok, stale}", async () => {
  const r = await go(["--agent", "fe1", "packages/world/src/auth.ts"]);
  assert.equal(r.code, 0);
  assert.equal(r.out[0], ANSWER);
  assert.equal(r.out.length, 4);
  assert.ok(r.out[2].startsWith("ROOM_EVENT {"));
  assert.ok(r.out[3].startsWith("ROOM_EVENT_WRITE {"));
  assert.deepEqual(r.events, [
    {
      agent: "fe1",
      kind: "map_read",
      // three distinct paths in the NODE lines: the label index.ts repeats, the empty src= and the EDGE line do not count
      detail: { scope: "packages/world/src/auth.ts", files: 3, ktok: Math.ceil(ANSWER.length / 4 / 1000), stale: false },
      at: "2026-10-20T03:00:00.000Z",
    },
  ]);
  assert.deepEqual(r.err, []);
});

test("files counts distinct src= paths, even for labels and paths with brackets", async () => {
  const stdout = [
    "NODE [id]/page.tsx [src=apps/web/app/[id]/page.tsx loc=L1 community=3]",
    "NODE Page [src=apps/web/app/[id]/page.tsx loc=L9 community=3]",
    "NODE helper() [src=apps/web/lib/helper.ts loc=L4 community=3]",
  ].join("\n");
  const r = await go(["--agent", "fe1", "apps/web/app/[id]/page.tsx"], { stdout });
  assert.equal(r.events[0].detail.files, 2);
});

test("ktok is ceil(length / 4 / 1000)", async () => {
  const sized = (n) => "NODE a.ts [src=a.ts loc=L1 community=1]\n".padEnd(n, "x");
  for (const [n, ktok] of [[4000, 1], [4001, 2], [8000, 2], [12001, 4]]) {
    const r = await go(["--agent", "fe1", "a.ts"], { stdout: sized(n) });
    assert.equal(r.events[0].detail.ktok, ktok, `${n} chars`);
  }
});

test("code changed since the build: the map is still read, with a plain warning listing the changed code paths, and stale: true", async () => {
  const r = await go(["--agent", "fe1", "packages/world/src/auth.ts"], { changed: ["a.ts", "docs/x.md", "b.py"] });
  assert.equal(r.code, 0);
  assert.deepEqual(r.err, [stale("a.ts, b.py")]);
  assert.equal(r.events[0].detail.stale, true);
  assert.equal(r.out[0], ANSWER);
});

test("the warning lists at most 5 changed code paths", async () => {
  const r = await go(["--agent", "fe1", "a.ts"], { changed: ["1.ts", "2.ts", "3.ts", "4.ts", "5.ts", "6.ts", "7.ts"] });
  assert.deepEqual(r.err, [stale("1.ts, 2.ts, 3.ts, 4.ts, 5.ts, …")]);
});

test("only docs, notes or other non-code files changed: not stale, however old the map is (the one-day rule is gone)", async () => {
  const old = { commit: "abc123", builtAt: new Date(NOW.getTime() - 400 * HOUR).toISOString() };
  const changedSeen = [];
  const r = await go(["--agent", "fe1", "a.ts"], { meta: old, changed: ["notes/plan.md", "README.md", "docs/x.ts", "pnpm-lock.yaml", "a.json"], changedSeen });
  assert.deepEqual(r.err, []);
  assert.equal(r.events[0].detail.stale, false);
  assert.deepEqual(changedSeen, ["abc123"], "asked about changes since the map's own commit");
});

test("every code extension counts as code", async () => {
  for (const ext of ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "sql", "sh", "css", "html", "vue", "svelte"]) {
    const r = await go(["--agent", "fe1", "a.ts"], { changed: [`src/f.${ext}`] });
    assert.equal(r.events[0].detail.stale, true, ext);
  }
});

test("no .room-meta.json (or one that cannot be read) counts as stale, with the warning", async () => {
  for (const meta of [null]) {
    const r = await go(["--agent", "fe1", "a.ts"], { meta });
    assert.equal(r.code, 0);
    assert.deepEqual(r.err, [STALE_TEXT]);
    assert.equal(r.events[0].detail.stale, true);
  }
});

test("git cannot tell what changed (null, e.g. the map's commit is unknown): stale", async () => {
  for (const meta of [{}, { commit: "gone", builtAt: FRESH.builtAt }]) {
    const r = await go(["--agent", "fe1", "a.ts"], { meta, changed: null });
    assert.deepEqual(r.err, [STALE_TEXT]);
    assert.equal(r.events[0].detail.stale, true);
  }
});

test("a seed the map does not know: the text is still printed, the event says files 0, exit 1 with a plain reason", async () => {
  const stdout = "No unique node match for --seed: packages/nope.ts\n";
  const r = await go(["--agent", "fe1", "packages/nope.ts"], { stdout });
  assert.equal(r.code, 1);
  assert.equal(r.out[0], stdout);
  assert.equal(r.events.length, 1);
  assert.ok(!r.out.some((l) => l.startsWith("Files to open:")));
  assert.equal(r.events[0].detail.files, 0);
  assert.equal(r.events[0].detail.scope, "packages/nope.ts");
  assert.deepEqual(r.err, ["room: the map has no node for packages/nope.ts; try a path the map knows, or ask the archivist"]);
});

test("a stale map and an unknown seed give both messages", async () => {
  const r = await go(["--agent", "fe1", "packages/nope.ts"], { stdout: "No unique node match for --seed: packages/nope.ts\n", meta: null });
  assert.equal(r.code, 1);
  assert.equal(r.err.length, 2);
  assert.equal(r.events[0].detail.stale, true);
});

test("Graphify failing: a plain message, exit 1, and no event (nothing was read)", async () => {
  const deps = { graphify: async () => { throw new Error("graphify is not installed\nsecond line"); } };
  const r = await go(["--agent", "fe1", "a.ts"], { deps });
  assert.equal(r.code, 1);
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.err, ["room: the map could not be read (graphify is not installed); ask the archivist"]);
});

test("no graph and a build running: a plain 'still building' message, exit 1, nothing asked, no event, no stale warning", async () => {
  const r = await go(["--agent", "fe1", "a.ts"], { graph: false, building: true, meta: null });
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, ["room: the map is still building; waiting…", "room: the map is still building (about a minute); try again shortly"]); // updated: it now waits first
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.asked, []);
});

test("no graph and no build running: tells the agent how to start one, exit 1, nothing asked, no event", async () => {
  const r = await go(["--agent", "fe1", "a.ts"], { graph: false, building: false, meta: null });
  assert.equal(r.code, 1);
  assert.deepEqual(r.err, ["room: there is no map yet; run bash scripts/room/setup.sh"]);
  assert.deepEqual(r.out, []);
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.asked, []);
});

test("the map is building and appears after a wait: one waiting note, a 10 s sleep per poll, then it reads", async () => {
  const slept = [];
  let ready = false;
  const deps = { graphExists: async () => ready, isBuilding: async () => true, sleep: async (ms) => { slept.push(ms); ready = slept.length >= 2; } };
  const r = await go(["--agent", "fe1", "a.ts"], { deps });
  assert.equal(r.code, 0);
  assert.deepEqual(r.err.filter((e) => e.includes("waiting")), ["room: the map is still building; waiting…"]);
  assert.deepEqual(slept, [10_000, 10_000]);
  assert.equal(r.out[0], ANSWER);
});

test("the map never appears while building: waits 18 times, then the building message and exit 1", async () => {
  const slept = [];
  const r = await go(["--agent", "fe1", "a.ts"], { graph: false, building: true, slept });
  assert.equal(r.code, 1);
  assert.equal(slept.length, 18);
  assert.deepEqual(r.err, ["room: the map is still building; waiting…", "room: the map is still building (about a minute); try again shortly"]);
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.asked, []);
});

test("the build dies while waiting: stops waiting and says there is no map", async () => {
  let n = 0;
  const slept = [];
  const r = await go(["--agent", "fe1", "a.ts"], { graph: false, slept, deps: { isBuilding: async () => ++n <= 2 } });
  assert.equal(r.code, 1);
  assert.equal(slept.length, 1);
  assert.equal(r.err.at(-1), "room: there is no map yet; run bash scripts/room/setup.sh");
});

test("no waiting at all when the map exists or no build runs", async () => {
  const slept = [];
  await go(["--agent", "fe1", "a.ts"], { slept });
  await go(["--agent", "fe1", "a.ts"], { graph: false, slept });
  assert.deepEqual(slept, []);
});

test("Files to open: the seed's file first, then files by how many NODE lines name them, then path; only src= paths", async () => {
  const stdout = [
    "NODE a [src=z/other.ts loc=L1 community=1]",
    "NODE b [src=z/other.ts loc=L2 community=1]",
    "NODE c [src=b/two.ts loc=L1 community=1]",
    "NODE d [src=a/one.ts loc=L1 community=1]",
    "NODE e [src=seed.ts loc=L1 community=1]",
    "NODE ref_x [src= loc= community=9]",
  ].join("\n");
  const r = await go(["--agent", "fe1", "seed.ts"], { stdout });
  assert.equal(r.out[1], ["Files to open:", "- seed.ts", "- z/other.ts", "- a/one.ts", "- b/two.ts"].join("\n"));
  assert.equal(r.out[0], stdout, "Graphify's answer is printed unchanged");
});

test("Files to open: seed not in the answer is not invented; at most 8 lines", async () => {
  const stdout = Array.from({ length: 12 }, (_, i) => `NODE n [src=f${String(i).padStart(2, "0")}.ts loc=L1 community=1]`).join("\n");
  const r = await go(["--agent", "fe1", "seed.ts"], { stdout });
  const lines = r.out[1].split("\n");
  assert.equal(lines[0], "Files to open:");
  assert.equal(lines.length, 9);
  assert.equal(lines[1], "- f00.ts");
  assert.ok(!r.out[1].includes("seed.ts"));
});

test("ROOM_EVENT_WRITE: right after ROOM_EVENT, one board record; ROOM_EVENT is unchanged", async () => {
  const r = await go(["--agent", "fe1", "packages/world/src/auth.ts"]);
  const [ev, write] = r.out.slice(-2);
  assert.ok(ev.startsWith("ROOM_EVENT {"));
  assert.ok(write.startsWith("ROOM_EVENT_WRITE "));
  const doc = JSON.parse(write.slice("ROOM_EVENT_WRITE ".length));
  assert.deepEqual(doc, { collection: "events", doc_id: "fe1-2026-10-20T03:00:00.000Z", data: r.events[0] });
  assert.deepEqual(Object.keys(doc.data), ["agent", "kind", "detail", "at"]);
  assert.equal(r.events.length, 1, "parseEvents does not mistake the write line for an event");
});

const GRAPH = {
  nodes: [
    { id: "1", label: "cost.mjs", source_file: "scripts/room/cost.mjs", source_location: "L1" },
    { id: "2", label: "summarise()", source_file: "scripts/room/cost.mjs", source_location: "L40" },
    { id: "3", label: "run()", source_file: "scripts/room/cost.mjs", source_location: "L9" },
    { id: "4", label: "a.mjs", source_file: "scripts/room/a.mjs", source_location: "L1" },
    { id: "5", label: "other()", source_file: "scripts/other/x.mjs", source_location: "L1" },
    { id: "6", label: "roomy()", source_file: "scripts/roomy/y.mjs", source_location: "L3" },
    { id: "7", label: "ref_fs", source_file: "", source_location: "" },
  ],
  links: [],
};

test("a folder: Graphify is not asked; files under it are listed sorted with symbols in line order, then Files to open", async () => {
  const r = await go(["--agent", "fe1", "scripts/room"], { dirs: ["scripts/room"], graphJson: GRAPH });
  assert.equal(r.code, 0);
  assert.deepEqual(r.asked, []);
  assert.equal(r.out[0], "scripts/room/a.mjs\nscripts/room/cost.mjs: run(), summarise()");
  assert.equal(r.out[1], ["Files to open:", "- scripts/room/cost.mjs", "- scripts/room/a.mjs"].join("\n"));
  assert.equal(r.events[0].detail.files, 2);
  assert.equal(r.events[0].detail.scope, "scripts/room");
  assert.ok(r.out[3].startsWith("ROOM_EVENT_WRITE "));
});

test("a folder with a trailing slash works; a sibling folder with the same prefix is not included", async () => {
  const r = await go(["--agent", "fe1", "scripts/room/"], { dirs: ["scripts/room/"], graphJson: GRAPH });
  assert.ok(!r.out[0].includes("roomy"));
  assert.equal(r.events[0].detail.files, 2);
});

test("a folder lists at most 6 symbols per file and 60 files, and says how many more", async () => {
  const nodes = [];
  for (let f = 0; f < 65; f++) for (let i = 0; i < 8; i++) nodes.push({ label: `s${i}()`, source_file: `d/f${String(f).padStart(2, "0")}.ts`, source_location: `L${i + 1}` });
  const r = await go(["--agent", "fe1", "d"], { dirs: ["d"], graphJson: { nodes, links: [] } });
  const lines = r.out[0].split("\n");
  assert.equal(lines.length, 61);
  assert.equal(lines[0], "d/f00.ts: s0(), s1(), s2(), s3(), s4(), s5()");
  assert.equal(lines[60], "…and 5 more files under d/");
  assert.equal(r.events[0].detail.files, 60);
  assert.equal(r.out[1].split("\n").length, 9);
});

test("a folder the map knows nothing about: the no-node message, exit 1, files 0", async () => {
  const r = await go(["--agent", "fe1", "empty"], { dirs: ["empty"], graphJson: GRAPH });
  assert.equal(r.code, 1);
  assert.deepEqual(r.asked, []);
  assert.equal(r.events[0].detail.files, 0);
  assert.deepEqual(r.err, ["room: the map has no node for empty; try a path the map knows, or ask the archivist"]);
});

test("a graph that exists is read even while a rebuild runs (the old map is better than none)", async () => {
  const r = await go(["--agent", "fe1", "packages/world/src/auth.ts"], { building: true });
  assert.equal(r.code, 0);
  assert.equal(r.out[0], ANSWER);
  assert.equal(r.events[0].detail.stale, false);
  assert.deepEqual(r.err, []);
});

test("aiKeyFreeEnv drops every AI-provider key and keeps the rest", () => {
  assert.deepEqual(
    aiKeyFreeEnv({ GEMINI_API_KEY: "x", LAB_GROQ_API_KEY: "y", PATH: "/bin", FIRECRAWL_API_KEY: "z" }),
    { PATH: "/bin", FIRECRAWL_API_KEY: "z" },
  );
});

test("aiKeyFreeEnv covers the provider list, any case, and the Google credentials file; it does not change its input", () => {
  const env = {
    OPENROUTER_API_KEY: "1", OPENAI_API_KEY: "2", ANTHROPIC_API_KEY: "3", MISTRAL_API_KEY: "4", COHERE_API_KEY: "5",
    DEEPSEEK_API_KEY: "6", XAI_API_KEY: "7", TOGETHER_API_KEY: "8", FIREWORKS_API_KEY: "9", GOOGLE_API_KEY: "10",
    GOOGLE_APPLICATION_CREDENTIALS: "/k.json", gemini_api_key: "11", GROQ_API_KEY: "12",
    ANTHROPIC_BASE_URL: "http://x", HOME: "/root", TAVILY_API_KEY: "t", MEM0_DATABASE_URL: "m",
  };
  const copy = { ...env };
  assert.deepEqual(aiKeyFreeEnv(env), { ANTHROPIC_BASE_URL: "http://x", HOME: "/root", TAVILY_API_KEY: "t", MEM0_DATABASE_URL: "m" });
  assert.deepEqual(env, copy);
});

test("graphifyEnv is aiKeyFreeEnv plus GRAPHIFY_BACKEND=none, and overrides a backend the session set (final review FLAG 2)", () => {
  assert.deepEqual(graphifyEnv({ GEMINI_API_KEY: "x", PATH: "/bin" }), { PATH: "/bin", GRAPHIFY_BACKEND: "none" });
  assert.equal(graphifyEnv({ GRAPHIFY_BACKEND: "claude" }).GRAPHIFY_BACKEND, "none");
  const env = { ANTHROPIC_API_KEY: "k", HOME: "/root" };
  const copy = { ...env };
  graphifyEnv(env);
  assert.deepEqual(env, copy, "the input is not changed");
});

test("the real spawn uses graphifyEnv (read from the source: spawnGraphify is not exported)", async () => {
  const source = await readFile(fileURLToPath(new URL("./map-read.mjs", import.meta.url)), "utf8");
  assert.match(source, /env: graphifyEnv\(process\.env\)/);
  assert.doesNotMatch(source, /env: aiKeyFreeEnv\(process\.env\)/);
});

test("the setup script sets GRAPHIFY_BACKEND=none and strips AI keys, so no Graphify run in the room can use a model", async () => {
  const setup = await readFile(fileURLToPath(new URL("./setup.sh", import.meta.url)), "utf8");
  assert.match(setup, /GRAPHIFY_BACKEND=none/);
  assert.match(setup, /--code-only/);
});

// ---- the dependency views (`room read --impact | --explain | --path`)

test("--mode impact asks Graphify what depends on the name, lists the files to open, and marks the event as an impact read", async () => {
  const calls = [];
  const r = await go(["--agent", "be1", "--mode", "impact", "--depth", "3", "store.mjs"], {
    graphify: async (args) => (calls.push(args), { stdout: "Affected nodes for store.mjs\nDepth: 3\n- room.mjs [imports_from] scripts/room/room.mjs:L16\n- serve.mjs [imports_from] scripts/room/view/serve.mjs:L12\n" }),
  });
  assert.equal(r.code, 0);
  assert.deepEqual(calls[0].slice(0, 4), ["affected", "store.mjs", "--depth", "3"]);
  assert.ok(r.out.some((l) => l.includes("Files to open:") && l.includes("scripts/room/room.mjs")));
  assert.ok(r.out.some((l) => l.startsWith("ROOM_EVENT ") && l.includes('"mode":"impact"')));
});

test("an ambiguous name shows the candidates and reads nothing; a name the map does not know is an error", async () => {
  const many = Object.assign(new Error("ambiguous"), { exit: 3, stdout: "Ambiguous: 'parse' matches 2 nodes\n  a.mjs\n  b.mjs" });
  const a = await go(["--agent", "be1", "--mode", "explain", "parse"], { graphify: async () => { throw many; } });
  assert.equal(a.code, 1);
  assert.ok(a.out.some((l) => l.includes("a.mjs")));
  assert.ok(a.err.some((l) => /several files/.test(l)));
  assert.ok(!a.out.some((l) => l.startsWith("ROOM_EVENT ")));
  const none = Object.assign(new Error("none"), { exit: 4, stdout: "" });
  const b = await go(["--agent", "be1", "--mode", "impact", "nosuch"], { graphify: async () => { throw none; } });
  assert.equal(b.code, 1);
  assert.ok(b.err.some((l) => /no node for nosuch/.test(l)));
  assert.equal((await go(["--agent", "be1", "--mode", "path", "onlyone"], {})).code, 2);
});

test("a plain question is asked without a seed; a path still leads the traversal", async () => {
  const calls = [];
  const graphify = async (args) => (calls.push(args), { stdout: "NODE Store [src=lib/store.mjs loc=L28 community=1]\n" });
  await go(["--agent", "be1", "how", "does", "the", "store", "lock"], { graphify });
  await go(["--agent", "be1", "lib/store.mjs"], { graphify });
  assert.ok(!calls[0].includes("--seed"));
  assert.deepEqual(calls[1].slice(0, 4), ["query", "lib/store.mjs", "--seed", "lib/store.mjs"]);
});
