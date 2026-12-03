import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { applyPlan, initManifest, latestTag, managedFiles, migrateConfig, newer, planUpdate, readManifest } from "./maintain.mjs";

const tmp = () => mkdtempSync(join(tmpdir(), "maint-"));
const put = (root, f, text) => (mkdirSync(join(root, f, ".."), { recursive: true }), writeFileSync(join(root, f), text));

test("versions compare as numbers and the latest tag is picked from ls-remote output", () => {
  assert.ok(newer("v0.10.0", "0.9.9"));
  assert.ok(!newer("0.1.0", "0.1.0"));
  const out = "a\trefs/tags/v0.1.0\nb\trefs/tags/v0.2.0\nc\trefs/tags/v0.10.1\nd\trefs/tags/nightly";
  assert.equal(latestTag(out), "v0.10.1");
  assert.equal(latestTag(""), null);
});

test("an update changes only files you left alone; files you edited are kept and the new copy is set aside", () => {
  const root = tmp(), up = tmp();
  put(root, "scripts/room/a.mjs", "old a");
  put(root, "scripts/room/b.mjs", "old b");
  put(root, "scripts/room/gone.mjs", "old gone");
  put(root, "scripts/room/VERSION", "0.1.0\n");
  initManifest(root);
  put(root, "scripts/room/b.mjs", "my edit"); // you changed b
  put(up, "scripts/room/a.mjs", "new a");
  put(up, "scripts/room/b.mjs", "new b");
  put(up, "scripts/room/c.mjs", "brand new");
  put(up, "scripts/room/VERSION", "0.2.0\n");
  const manifest = readManifest(root);
  const plan = planUpdate({ root, upstream: up, manifest });
  assert.deepEqual(plan.update.sort(), ["scripts/room/VERSION", "scripts/room/a.mjs"]);
  assert.deepEqual(plan.add, ["scripts/room/c.mjs"]);
  assert.deepEqual(plan.remove, ["scripts/room/gone.mjs"]);
  assert.deepEqual(plan.conflict, ["scripts/room/b.mjs"]);
  const next = applyPlan({ root, upstream: up, manifest, plan, version: "0.2.0" });
  assert.equal(readFileSync(join(root, "scripts/room/a.mjs"), "utf8"), "new a");
  assert.equal(readFileSync(join(root, "scripts/room/b.mjs"), "utf8"), "my edit");
  assert.equal(readFileSync(join(root, ".room/maintain/incoming/scripts/room/b.mjs"), "utf8"), "new b");
  assert.ok(!existsSync(join(root, "scripts/room/gone.mjs")));
  assert.equal(next.version, "0.2.0");
  // still a conflict next time, because the baseline for b did not move
  assert.deepEqual(planUpdate({ root, upstream: up, manifest: readManifest(root) }).conflict, ["scripts/room/b.mjs"]);
});

test("a file you deleted on purpose stays deleted", () => {
  const root = tmp(), up = tmp();
  put(root, "skills/x/SKILL.md", "x");
  initManifest(root);
  execFileSync("rm", [join(root, "skills/x/SKILL.md")]);
  put(up, "skills/x/SKILL.md", "x2");
  const plan = planUpdate({ root, upstream: up, manifest: readManifest(root) });
  assert.deepEqual([plan.add, plan.update, plan.conflict], [[], [], []]);
});

test("managedFiles lists only HiveRoom's own folders", () => {
  const root = tmp();
  put(root, "scripts/room/a.mjs", "a");
  put(root, "src/app.js", "mine");
  put(root, "room.config.json", "{}");
  assert.deepEqual(managedFiles(root), ["scripts/room/a.mjs"]);
});

test("the CLI exposes maintain and it never touches the board", () => {
  const src = readFileSync(new URL("./maintain.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Store|msg send|board set|git push/);
  assert.match(readFileSync(new URL("./room.mjs", import.meta.url), "utf8"), /case "maintain"/);
});

test("a file that became managed later is updated or removed when it still matches a released version, and kept when you edited it", () => {
  const root = tmp(), up = tmp();
  const hash = (t) => createHash("sha256").update(t).digest("hex");
  put(root, ".room/seats/planner.md", "released planner");
  put(root, ".room/seats/plan-critic.md", "released critic");
  put(root, ".room/rules.md", "my own rules");
  put(up, ".room/seats/planner.md", "new planner");
  put(up, ".room/rules.md", "new rules");
  put(up, "scripts/maintain/known-hashes.json", JSON.stringify({ files: { ".room/seats/planner.md": [hash("released planner")], ".room/seats/plan-critic.md": [hash("released critic")], ".room/rules.md": [hash("released rules")] } }));
  const plan = planUpdate({ root, upstream: up, manifest: { version: "0.2.1", files: {} } });
  assert.deepEqual(plan.update, [".room/seats/planner.md"]);
  assert.deepEqual(plan.remove, [".room/seats/plan-critic.md"]);
  assert.deepEqual(plan.conflict, [".room/rules.md"]);
});

test("an older room.config.json is brought forward: prod-ai becomes prod-info, plan-critic goes, the researcher gets scouts", () => {
  const cfg = { models: { "prod-ai": { lead: "standard" }, "plan-critic": { lead: "deep" }, researcher: { lead: "standard", trimmer: "light" } }, areas: { "prod-ai": ["ai/"] } };
  assert.equal(migrateConfig(cfg).length, 4);
  assert.deepEqual(cfg.areas, { "prod-info": ["ai/"] });
  assert.deepEqual(cfg.models.researcher.scouts, "standard");
  assert.ok(!cfg.models["plan-critic"] && !cfg.models["prod-ai"]);
  assert.deepEqual(migrateConfig(cfg), []);
});
