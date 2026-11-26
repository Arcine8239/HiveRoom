import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");

test("the changelog follows Keep a Changelog: Unreleased first, then versions newest first", () => {
  const c = read("CHANGELOG.md");
  const heads = [...c.matchAll(/^## \[([^\]]+)\]/gm)].map((m) => m[1]);
  assert.equal(heads[0], "Unreleased");
  assert.ok(heads.includes("0.1.0"));
  assert.match(c, /keepachangelog\.com/);
});

test("the weekly workflow runs only on the official repo, never merges, and keeps keys in secrets", () => {
  const w = read(".github/workflows/weekly-update.yml");
  assert.match(w, /schedule:/);
  assert.equal([...w.matchAll(/if: github\.repository == 'Arcine8239\/HiveRoom'/g)].length, 1);
  assert.match(w, /secrets\.ANTHROPIC_API_KEY/);
  assert.doesNotMatch(w, /gh pr merge|--auto|git push/);
  assert.doesNotMatch(w, /sk-[A-Za-z0-9]{10,}/);
});

test("the maintainer prompt forbids re-vendoring skills, licence edits, secrets and merging", () => {
  const p = read(".github/maintainer/weekly-update.md");
  for (const part of ["Re-vendor", "LICENSE", "key, token, email", "Merge", "CHANGELOG.md", "Needs a human"]) assert.ok(p.includes(part), part);
});

test("the maintainer docs say how to set up and release", () => {
  const m = read("MAINTAINING.md");
  for (const part of ["ANTHROPIC_API_KEY", "Releasing", "Needs a human", "only when the repository is"]) assert.ok(m.includes(part), part);
});

test("the self-maintain workflow never merges, skips the official repo and needs a room config", () => {
  const w = read(".github/workflows/room-self-maintain.yml");
  assert.match(w, /github\.repository != 'Arcine8239\/HiveRoom'/);
  assert.match(w, /hashFiles\('room\.config\.json'\)/);
  assert.doesNotMatch(w, /gh pr merge|--auto|--force|push origin (main|master)/);
  assert.match(read("skills/self-maintain/SKILL.md"), /^name: self-maintain/m);
});
