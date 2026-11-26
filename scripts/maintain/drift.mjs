#!/usr/bin/env node
// Maintainer tool (not part of the room): reports what has drifted since the repo was last updated.
//   node scripts/maintain/drift.mjs            prints a markdown report; exit 0 always (it reports, it does not judge)
// Checks: the pinned Ruflo (npm) and Graphify (PyPI) versions in scripts/room/setup.sh, and for each vendored skill the commit named in
// its SOURCE.md against the upstream default branch (git ls-remote). Network problems are reported as "could not check", never as drift.
// Plain Node 22, no dependencies. `drift(deps)` takes its sources as arguments, for the tests.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export function pinned(setupSh) {
  const get = (name) => new RegExp(`^${name}="([^"]+)"`, "m").exec(setupSh)?.[1] ?? null;
  return { ruflo: get("RUFLO_VERSION"), graphify: get("GRAPHIFY_VERSION") };
}

export function sourceOf(md) {
  const repo = /^- Repo: (\S+)/m.exec(md)?.[1] ?? null;
  const commit = /^- Commit: ([0-9a-f]{7,40})/m.exec(md)?.[1] ?? null;
  const licence = /^- Licen[cs]e: ([^\n(]+)/m.exec(md)?.[1]?.trim() ?? null;
  return { repo, commit, licence };
}

const real = {
  npmLatest: (pkg) => execFileSync("npm", ["view", pkg, "version"], { encoding: "utf8", timeout: 30000 }).trim(),
  pypiLatest: async (pkg) => (await (await fetch(`https://pypi.org/pypi/${pkg}/json`, { signal: AbortSignal.timeout(30000) })).json()).info.version,
  head: (repo) => execFileSync("git", ["ls-remote", repo, "HEAD"], { encoding: "utf8", timeout: 30000 }).split(/\s/)[0],
};

export async function drift({ root = ROOT, src = real } = {}) {
  const out = [];
  const note = (...lines) => out.push(...lines);
  const attempt = async (label, fn) => {
    try {
      return await fn();
    } catch (e) {
      note(`- ${label}: could not check (${String(e.message ?? e).split("\n")[0]})`);
      return null;
    }
  };
  const setup = readFileSync(join(root, "scripts/room/setup.sh"), "utf8");
  const pins = pinned(setup);
  note("# Update drift", "", "## Pinned tools");
  for (const [name, pin, get] of [["Ruflo (npm ruflo)", pins.ruflo, () => src.npmLatest("ruflo")], ["Graphify (PyPI graphifyy)", pins.graphify, () => src.pypiLatest("graphifyy")]]) {
    const latest = await attempt(name, async () => get());
    if (latest !== null) note(latest === pin ? `- ${name}: pinned ${pin}, up to date` : `- ${name}: pinned ${pin}, **latest ${latest}**`);
  }
  note("", "## Vendored skills");
  const dir = join(root, "skills");
  let behind = 0;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name, "SOURCE.md");
    if (!existsSync(p)) continue;
    const { repo, commit, licence } = sourceOf(readFileSync(p, "utf8"));
    if (!repo || !commit) {
      note(`- ${name}: SOURCE.md names no repo or commit (${licence ?? "licence unknown"})`);
      continue;
    }
    const head = await attempt(name, async () => src.head(repo));
    if (head === null) continue;
    const same = head.startsWith(commit) || commit.startsWith(head);
    if (!same) behind++;
    note(same ? `- ${name}: at upstream (${licence})` : `- ${name}: upstream moved (${commit.slice(0, 7)} -> ${head.slice(0, 7)}), ${repo}, licence on record: ${licence}`);
  }
  note("", `${behind} vendored skill(s) behind upstream.`);
  return out.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await drift());
}
