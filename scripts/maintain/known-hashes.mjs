#!/usr/bin/env node
// Maintainer tool: rebuild scripts/maintain/known-hashes.json from this repo's git history. Run it before every release.
// It lists the sha256 of every committed version of the files `room maintain` manages outside scripts/ and skills/, so a copy installed
// from any earlier release can tell a file it never touched (safe to update or remove) from one its owner edited (kept).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PATHS = [".room/seats", ".room/rules.md", ".room/routes.json", ".room/overnight.md", "docs/ROLES.md", "docs/MODELS.md", "AGENTS.md", "room.config.example.json", "view"];
const git = (...a) => execFileSync("git", a, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
const files = {};
for (const c of git("log", "--format=%H").toString().split("\n").filter(Boolean)) {
  for (const f of git("ls-tree", "-r", "--name-only", c, "--", ...PATHS).toString().split("\n").filter(Boolean)) {
    const h = createHash("sha256").update(git("show", `${c}:${f}`)).digest("hex");
    (files[f] ??= []).includes(h) || files[f].push(h);
  }
}
const comment = "sha256 of every released version of the files `room maintain` started managing in 0.3.0, so a copy installed before then can tell an untouched file from one you edited.";
writeFileSync(new URL("./known-hashes.json", import.meta.url), `${JSON.stringify({ _comment: comment, files }, null, 1)}\n`);
console.log(`known-hashes.json: ${Object.keys(files).length} files`);
