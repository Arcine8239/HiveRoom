import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { drift, pinned, sourceOf } from "./drift.mjs";

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "drift-"));
  dirs.push(root);
  mkdirSync(join(root, "scripts/room"), { recursive: true });
  writeFileSync(join(root, "scripts/room/setup.sh"), 'RUFLO_VERSION="3.56.7"\nGRAPHIFY_VERSION="0.9.92"\n');
  for (const [n, commit] of [["a", "aaaaaaa1111"], ["b", "bbbbbbb2222"]]) {
    mkdirSync(join(root, "skills", n), { recursive: true });
    writeFileSync(join(root, "skills", n, "SOURCE.md"), `- Repo: https://example.test/${n}.git\n- Commit: ${commit}\n- Licence: MIT\n`);
  }
  return root;
}

test("pinned and sourceOf read the files the repo already has", () => {
  assert.deepEqual(pinned('RUFLO_VERSION="1.2.3"\nGRAPHIFY_VERSION="4.5.6"'), { ruflo: "1.2.3", graphify: "4.5.6" });
  assert.deepEqual(sourceOf("- Repo: https://x/y\n- Commit: abc1234\n- Licence: Apache-2.0 (x)"), { repo: "https://x/y", commit: "abc1234", licence: "Apache-2.0" });
});

test("drift reports newer tools and moved skills, and says what it could not check", async () => {
  const root = fixture();
  const report = await drift({
    root,
    src: {
      npmLatest: () => "3.60.0",
      pypiLatest: async () => "0.9.92",
      head: (repo) => (repo.includes("/a.git") ? "aaaaaaa1111ffff" : "ccccccc3333"),
    },
  });
  assert.match(report, /Ruflo.*pinned 3\.56\.7, \*\*latest 3\.60\.0\*\*/);
  assert.match(report, /Graphify.*up to date/);
  assert.match(report, /- a: at upstream/);
  assert.match(report, /- b: upstream moved \(bbbbbbb -> ccccccc\)/);
  assert.match(report, /1 vendored skill\(s\) behind/);
  const offline = await drift({ root, src: { npmLatest: () => { throw new Error("no network"); }, pypiLatest: async () => { throw new Error("no network"); }, head: () => { throw new Error("no network"); } } });
  assert.match(offline, /could not check \(no network\)/);
});
