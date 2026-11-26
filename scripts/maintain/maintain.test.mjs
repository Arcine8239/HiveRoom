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

test("the weekly workflow is an alarm only: official repo only, read-only contents, no secrets, no merging", () => {
  const w = read(".github/workflows/weekly-update.yml");
  assert.match(w, /schedule:/);
  assert.equal([...w.matchAll(/if: github\.repository == 'Arcine8239\/HiveRoom'/g)].length, 1);
  assert.match(w, /contents: read/);
  assert.doesNotMatch(w, /secrets\.|gh pr merge|git push|sk-[A-Za-z0-9]{10,}/);
});

test("the release workflow tags from scripts/room/VERSION on the official repo only", () => {
  const w = read(".github/workflows/release.yml");
  assert.match(w, /github\.repository == 'Arcine8239\/HiveRoom'/);
  assert.match(w, /scripts\/room\/VERSION/);
  assert.match(w, /gh release create/);
  assert.doesNotMatch(w, /--force|-f /);
});

test("the maintainer docs say who does what and how to release", () => {
  const m = read("MAINTAINING.md");
  for (const part of ["maintainer session", "weekly-update", "release", "VERSION", "drift.mjs"]) assert.ok(m.includes(part), part);
});

test("the self-maintain workflow never merges, skips the official repo and needs a room config", () => {
  const w = read(".github/workflows/room-self-maintain.yml");
  assert.match(w, /github\.repository != 'Arcine8239\/HiveRoom'/);
  assert.match(w, /-f room\.config\.json/);
  assert.doesNotMatch(w.split("steps:")[0].split("jobs:")[1], /hashFiles/, "hashFiles is not allowed in a job-level if");
  assert.doesNotMatch(w, /gh pr merge|--auto|--force|push origin (main|master)/);
  assert.match(read("skills/self-maintain/SKILL.md"), /^name: self-maintain/m);
});
