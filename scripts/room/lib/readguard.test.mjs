import assert from "node:assert/strict";
import { test } from "node:test";
import { checkBash, checkRead, filesNamed, isCodePath } from "./readguard.mjs";

const root = "/work/repo";
test("what counts as code", () => {
  for (const p of ["src/a.ts", "apps/web/page.tsx", "scripts/build.sh", "Makefile"]) assert.equal(isCodePath(p), true, p);
  for (const p of ["README.md", "docs/a.ts", ".room/rules.md", "skills/x/SKILL.md", "package.json", ".github/workflows/x.yml"]) assert.equal(isCodePath(p), false, p);
});
test("a read is allowed only after room read named it (file or folder)", () => {
  assert.equal(checkRead("/work/repo/src/a.ts", { root, ledger: [] }).ok, false);
  assert.equal(checkRead("/work/repo/src/a.ts", { root, ledger: [{ path: "src/a.ts" }] }).ok, true);
  assert.equal(checkRead("/work/repo/src/deep/b.ts", { root, ledger: [{ scope: "src" }] }).ok, true);
  assert.equal(checkRead("/elsewhere/x.ts", { root, ledger: [] }).ok, true, "outside the checkout");
});
test("bash readers over code are refused; builds, git and pipes are fine", () => {
  const l = [{ path: "src/a.ts" }];
  assert.equal(checkBash("cat src/b.ts", { root, ledger: l }).ok, false);
  assert.equal(checkBash("cat src/a.ts | head", { root, ledger: l }).ok, true);
  assert.equal(checkBash("grep -rn foo .", { root, ledger: l }).ok, false);
  assert.equal(checkBash("grep foo", { root, ledger: l }).ok, false, "no path: whole repo");
  assert.equal(checkBash("pnpm test && git diff", { root, ledger: [] }).ok, true);
  assert.equal(checkBash("cat docs/notes.md", { root, ledger: [] }).ok, true);
  assert.equal(checkBash("git log | grep fix", { root, ledger: [] }).ok, true, "grep on a pipe reads the pipe");
});
test("filesNamed reads map-read's list", () => {
  assert.deepEqual(filesNamed("x\nFiles to open:\n- src/a.ts\n- src/b.ts\n\nROOM_EVENT {}"), ["src/a.ts", "src/b.ts"]);
});
