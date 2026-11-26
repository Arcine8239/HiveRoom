#!/usr/bin/env node
// Agent room: vendor one third-party skill into skills/<name>/.
//
//   node scripts/room/vendor-skill.mjs --repo <org/name> --path <folder|.> --name <name>
//        [--ref <branch|tag|sha>] [--licence <SPDX id>] [--author <who>] [--edits <file.json>] [--out <folder>]
//
// It fetches metadata only (`git fetch --depth 1 --filter=blob:none`) and checks out just <folder> (sparse, cone mode) into a temp
// directory, finds the licence file (in the folder, or the nearest folder above it; no licence file means no vendoring), copies the
// folder without symlinks, applies the listed local changes, and writes SOURCE.md beside the files: repo, commit SHA, path, licence,
// date, an attribution line and the local changes. NOTHING from the fetched repo is ever run: no install, no scripts, no hooks
// (git itself is started with hooks and LFS filters off). Reading the skill before it is committed is a separate, human step.
//
// --path . means the repo root is the skill (no sparse checkout; use "drop" to leave out repo files).
// --edits takes JSON: {"edits": [{"file" or "files", "find", "replace", "note"}], "drop": ["relative/path" or "dir/prefix-*.ext"], "notes": ["review note"]}.
// Each edit must match and each drop must find something, or nothing is written. SOURCE.md lists them under "Local changes"; notes go under "Review notes".
// --out defaults to skills.
//
// Exit codes: 0 vendored, 1 refused or failed, 2 wrong arguments.
// Plain Node 22, no dependencies. `vendor(request, deps)` and `run(argv, deps)` take everything they touch as `deps`, for the tests.
import { execFile } from "node:child_process";
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const OUT_ROOT = fileURLToPath(new URL("../../skills", import.meta.url));
const USAGE = "usage: vendor-skill --repo <org/name> --path <folder|.> --name <name> [--ref <ref>] [--licence <SPDX id>] [--author <who>] [--edits <file.json>] [--out <folder>]";

const LICENCES = [
  { id: "CC-BY-SA-4.0", label: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/", re: /Attribution-ShareAlike 4\.0/i,
    note: "Share-alike: anything adapted from this folder must be shared under CC BY-SA 4.0 (or a compatible licence), with this attribution." },
  { id: "CC-BY-4.0", label: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/", re: /Creative Commons Attribution 4\.0|^\s*Attribution 4\.0 International/im },
  { id: "Apache-2.0", label: "Apache License 2.0", url: "https://www.apache.org/licenses/LICENSE-2.0", re: /Apache License[\s\S]{0,200}Version 2\.0/i },
  { id: "MIT", label: "MIT", url: "https://opensource.org/license/mit", re: /Permission is hereby granted, free of charge/i },
  { id: "ISC", label: "ISC", url: "https://opensource.org/license/isc-license-txt", re: /Permission to use, copy, modify, and\/or distribute this software/i },
  { id: "BSD-3-Clause", label: "BSD 3-Clause", url: "https://opensource.org/license/bsd-3-clause", re: /Redistribution and use in source and binary forms[\s\S]{0,900}Neither the name/i },
  { id: "Unlicense", label: "The Unlicense", url: "https://unlicense.org/", re: /This is free and unencumbered software released into the public domain/i },
];
const LICENCE_FILE = /^(licen[cs]e|copying|unlicense)(\.(md|txt|rst))?$/i;
const COPYRIGHT = /^\s*(?:copyright\s*(?:\(c\)|©)?|\(c\)|©)\s*(\d{4}(?:\s*[-–,]\s*\d{4})*)\s*,?\s*([^[\s].*?)\s*$/im;

const refuse = (what, value, why) => new Error(`refusing ${what} ${JSON.stringify(value)}: ${why}`);

function checkRepo(repo) {
  const parts = typeof repo === "string" ? repo.split("/") : [];
  if (parts.length !== 2 || !parts.every((p) => /^[A-Za-z0-9_.-]+$/.test(p) && !/^\.+$/.test(p) && !p.startsWith("-"))) throw refuse("repo", repo, "it must be org/name on GitHub");
}

function checkRef(ref) {
  if (typeof ref !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) || ref.includes("..")) throw refuse("ref", ref, "it must be a branch, tag or commit");
}

function checkName(name) {
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(name)) throw refuse("name", name, "use lowercase letters, digits and dashes");
}

/** A folder path inside the repo, as a list of clean segments. */
function checkPath(path, what = "path") {
  const text = typeof path === "string" ? path.replace(/\/$/, "") : "";
  if (text.startsWith("/") || text.split("/").includes("..")) throw refuse(what, path, "it is outside the repo");
  const segments = text.split("/");
  if (!text || !segments.every((s) => /^[A-Za-z0-9._-]+$/.test(s) && s !== "." && s !== ".git" && !s.startsWith("-"))) throw refuse(what, path, "it is not a folder inside the repo");
  return segments;
}

/** A drop entry: a folder path, or one whose last segment has `*` (matching within that folder). */
function checkDrop(entry) {
  const parts = typeof entry === "string" ? entry.split("/") : [];
  if (parts.slice(0, -1).some((p) => p.includes("*"))) throw refuse("drop path", entry, "`*` is allowed only in the last segment");
  checkPath(typeof entry === "string" ? entry.replaceAll("*", "x") : entry, "drop path");
}

/** The paths under `stage` a drop entry names (one for a plain path); none means the entry matched nothing. */
async function dropTargets(stage, entry) {
  const slash = entry.lastIndexOf("/");
  const dir = slash < 0 ? "" : entry.slice(0, slash);
  const base = entry.slice(slash + 1);
  if (!base.includes("*")) return (await stat(join(stage, entry)).catch(() => null)) ? [entry] : [];
  const re = new RegExp(`^${base.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);
  const names = await readdir(join(stage, dir)).catch(() => []);
  return names.filter((n) => re.test(n)).sort().map((n) => (dir ? `${dir}/${n}` : n));
}

/** The real git, started with hooks and LFS filters off and no prompts. */
export function realGit(args, { cwd }) {
  const safe = ["-c", "core.hooksPath=/dev/null", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false"];
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1" };
  return new Promise((resolve, reject) => {
    execFile("git", [...safe, ...args], { cwd, env, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`git ${args[0]} failed: ${String(stderr).trim() || error.message}`));
      else resolve(String(stdout));
    });
  });
}

/**
 * The licence file in `path` or the nearest folder above it: {file, text}, or null.
 * The nearest candidate decides: if it is not a regular file (a symlink could point at any file on this machine, and the text is written
 * into the vendored folder), the vendoring is refused rather than falling through to a licence further up.
 */
async function findLicence(root, segments, where) {
  for (let depth = segments.length; depth >= 0; depth--) {
    const dir = join(root, ...segments.slice(0, depth));
    const names = await readdir(dir).catch(() => []);
    const hit = names.sort().find((n) => LICENCE_FILE.test(n));
    if (!hit) continue;
    if (!(await lstat(join(dir, hit))).isFile()) throw new Error(`licence file ${hit} in ${where} is not a regular file; not vendoring`);
    return { file: hit, text: await readFile(join(dir, hit), "utf8") };
  }
  return null;
}

/** True when `segments` under `root` is a real folder and so is every folder on the way (no symlink at any step). */
async function isRealFolder(root, segments) {
  for (let depth = 1; depth <= segments.length; depth++) {
    const info = await lstat(join(root, ...segments.slice(0, depth))).catch(() => null);
    if (!info || !info.isDirectory()) return false;
  }
  return true;
}

/** Copies the files under `from` to `to`, leaving out .git and symlinks. Returns the symlinks left out (relative paths). */
async function copyTree(from, to, rel = "", skipped = []) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const here = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) skipped.push(here);
    else if (entry.isDirectory()) await copyTree(join(from, entry.name), join(to, entry.name), here, skipped);
    else if (entry.isFile()) await copyFile(join(from, entry.name), join(to, entry.name));
  }
  return skipped;
}

async function countFiles(dir) {
  let n = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) n += entry.isDirectory() ? await countFiles(join(dir, entry.name)) : 1;
  return n;
}

/**
 * Vendors `path` from `repo` at `ref` as skills/<name>/. Returns {dir, licence, sha, files}.
 * `edits` ([{file or files, find, replace, note}]) and `drop` ([relative path, or dir/prefix-*.ext]) are the local changes, listed in SOURCE.md;
 * `notes` ([text]) are what the reviewer read and decided, listed there too. `path: "."` means the repo root is the skill.
 * `licence` names the licence when the file is not one of the known texts; `author` names who to credit when the licence file does not.
 */
export async function vendor({ repo, ref = "HEAD", path, name, licence: named, author, edits = [], drop = [], notes = [] }, deps = {}) {
  const { git = realGit, tmpBase = tmpdir(), outRoot = OUT_ROOT, now = () => new Date(), repoUrl = (r) => `https://github.com/${r}.git` } = deps;
  checkRepo(repo);
  checkRef(ref);
  checkName(name);
  const segments = path === "." ? [] : checkPath(path);
  const folder = segments.join("/") || ".";
  for (const p of drop) checkDrop(p);
  const where = `${repo}@${ref}`;

  await mkdir(tmpBase, { recursive: true });
  const tmp = await mkdtemp(join(tmpBase, "vendor-"));
  try {
    const work = join(tmp, "repo");
    await mkdir(work);
    const g = (...args) => git(args, { cwd: work });
    await g("init", "-q", "--template=");
    await g("remote", "add", "origin", repoUrl(repo));
    if (segments.length) await g("sparse-checkout", "set", "--cone", "--", folder);
    await g("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", ref);
    await g("checkout", "-q", "--detach", "FETCH_HEAD");
    const sha = (await g("rev-parse", "HEAD")).trim();

    const skillDir = join(work, ...segments);
    if (!(await stat(skillDir).then((s) => s.isDirectory(), () => false))) throw new Error(`no folder ${folder} in ${where}`);
    if (!(await isRealFolder(work, segments))) throw new Error(`${folder} in ${where} is a symlink or sits behind one; not vendoring`);
    const found = await findLicence(work, segments, where);
    if (!found) throw new Error(`no licence found in ${where}; not vendoring`);
    const known = LICENCES.find((l) => l.re.test(found.text));
    if (!known && !named) throw new Error(`licence in ${where} is not recognised (see ${found.file}); check it and pass --licence <SPDX id>`);
    const id = named ?? known.id;
    const lic = LICENCES.find((l) => l.id === id) ?? { id, label: id, url: "" };
    if (!(await lstat(join(skillDir, "SKILL.md")).then((s) => s.isFile(), () => false))) throw new Error(`no SKILL.md in ${where}:${folder}`);

    const stage = join(tmp, "stage");
    const skipped = await copyTree(skillDir, stage);
    const changes = [];
    for (const p of drop) {
      const hits = await dropTargets(stage, p);
      if (!hits.length) throw new Error(`drop target not found: ${p}`);
      for (const hit of hits) await rm(join(stage, hit), { recursive: true });
      changes.push(`Dropped: ${p}${p.includes("*") ? ` (${hits.length} files)` : ""}`);
    }
    for (const { file, files, find, replace, note } of edits) {
      const targets = files ?? [file];
      for (const target of targets) {
        checkPath(target, "edit file");
        const text = await readFile(join(stage, target), "utf8").catch(() => null);
        if (text === null || !find || !text.includes(find)) throw new Error(`edit did not match in ${target}: ${JSON.stringify(find)}`);
        await writeFile(join(stage, target), text.replaceAll(find, () => replace));
      }
      changes.push(`${note} (${targets.join(", ")})`);
    }
    for (const link of skipped) changes.push(`Dropped symlink: ${link}`);
    const licenceInStage = await readdir(stage).then((names) => names.some((n) => LICENCE_FILE.test(n)));
    if (!licenceInStage) await writeFile(join(stage, found.file), found.text);

    const holder = author ?? found.text.match(COPYRIGHT)?.[2] ?? repo.split("/")[0];
    const url = `https://github.com/${repo}`;
    const source = [
      `# Source of ${name}`,
      "",
      "Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.",
      "",
      `- Repo: ${url}`,
      `- Commit: ${sha}`,
      `- Path: ${folder}`,
      `- Licence: ${lic.id}`,
      `- Date: ${now().toISOString().slice(0, 10)}`,
      `- Attribution: "${name}" from ${url} by ${holder}, ${lic.label}${lic.url ? ` (${lic.url})` : ""}.`,
      ...(lic.note ? [`- ${lic.note}`] : []),
      "",
      "## Local changes",
      "",
      changes.length ? changes.map((c) => `- ${c}`).join("\n") : "none",
      "",
      ...(notes.length ? ["## Review notes", "", ...notes.map((n) => `- ${n}`), ""] : []),
    ].join("\n");
    await writeFile(join(stage, "SOURCE.md"), source);

    const dir = join(outRoot, name);
    await mkdir(outRoot, { recursive: true });
    await rm(dir, { recursive: true, force: true });
    await cp(stage, dir, { recursive: true });
    return { dir, licence: lic.id, sha, files: await countFiles(dir) };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** `{repo, ref, path, name, licence, author, editsFile, out}` from the command line, or null if a required flag is missing or unknown. */
function parseArgs(argv) {
  const flags = { "--repo": "repo", "--ref": "ref", "--path": "path", "--name": "name", "--licence": "licence", "--author": "author", "--edits": "editsFile", "--out": "out" };
  const got = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = flags[argv[i]];
    if (!key || argv[i + 1] === undefined) return null;
    got[key] = argv[i + 1];
  }
  return got.repo && got.path && got.name ? got : null;
}

export async function run(argv, deps = {}) {
  const { out = (t) => console.log(t), err = (t) => console.error(t) } = deps;
  const args = parseArgs(argv);
  if (!args) {
    err(USAGE);
    return 2;
  }
  try {
    const { editsFile, out: outFolder, ...request } = args;
    const more = editsFile ? JSON.parse(await readFile(editsFile, "utf8")) : {};
    const got = await vendor({ ...request, edits: more.edits, drop: more.drop, notes: more.notes }, outFolder ? { ...deps, outRoot: resolve(outFolder) } : deps);
    out(`vendored ${args.name} from ${args.repo}@${got.sha.slice(0, 12)} (${got.licence}) into ${got.dir}`);
    return 0;
  } catch (e) {
    err(`vendor-skill: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
