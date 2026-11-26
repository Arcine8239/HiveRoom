// node --test scripts/room/vendor-skill.test.mjs
// Most tests use a fake git that "checks out" a fixture tree; one drives the real git against a local repo.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { realGit, run, vendor } from "./vendor-skill.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const NOW = new Date("2026-10-20T03:00:00Z");
const MIT = "MIT License\n\nCopyright (c) 2026 Acme Ltd\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software\n";
const APACHE = "                                 Apache License\n                           Version 2.0, January 2004\n";
const CC_BY = "Attribution 4.0 International\n\n=====\n\nCreative Commons Attribution 4.0 International Public License\n";
const CC_BY_SA = "Creative Commons Attribution-ShareAlike 4.0 International Public License\n";
const SKILL = "---\nname: foo\ndescription: A test skill.\n---\n\nSay hello. Write notes to ~/.claude/observations/.\n";

/** A scratch area: `tmp` for the fetch, `out` for the vendored skills. */
async function scratch(t) {
  const base = await mkdtemp(join(tmpdir(), "vendor-skill-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const tmp = join(base, "tmp");
  const out = join(base, "out");
  await mkdir(tmp);
  return { tmp, out };
}

/** A git that records its calls and, on `checkout`, writes `files` into its working directory. A value `{ link }` is a symlink. */
function fakeGit(files, { sha = SHA } = {}) {
  const calls = [];
  const git = async (args, { cwd }) => {
    calls.push(args);
    if (args[0] === "checkout") {
      for (const [rel, body] of Object.entries(files)) {
        await mkdir(dirname(join(cwd, rel)), { recursive: true });
        if (typeof body === "object") await symlink(body.link, join(cwd, rel));
        else await writeFile(join(cwd, rel), body);
      }
    }
    return args[0] === "rev-parse" ? `${sha}\n` : "";
  };
  return { git, calls };
}

const req = (over = {}) => ({ repo: "acme/skills", ref: "main", path: "skills/foo", name: "foo", ...over });
const depsFor = ({ tmp, out }, git, over = {}) => ({ git, tmpBase: tmp, outRoot: out, now: () => NOW, ...over });
const exists = (p) => stat(p).then(() => true, () => false);

test("refuses a repo with no licence file and writes nothing", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ "skills/foo/SKILL.md": SKILL });
  await assert.rejects(vendor(req(), depsFor(s, git)), { message: "no licence found in acme/skills@main; not vendoring" });
  assert.equal(await exists(s.out), false);
  assert.deepEqual(await readdir(s.tmp), [], "the temp checkout is removed");
});

test("an MIT repo: copies the skill, SOURCE.md has the SHA and the licence", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL, "skills/foo/ref/a.md": "a\n", "skills/bar/SKILL.md": "not asked for\n" });
  const got = await vendor(req(), depsFor(s, git));
  assert.deepEqual({ dir: got.dir, licence: got.licence, sha: got.sha }, { dir: join(s.out, "foo"), licence: "MIT", sha: SHA });
  const source = await readFile(join(got.dir, "SOURCE.md"), "utf8");
  assert.match(source, /Licence: MIT/);
  assert.ok(source.includes(`Commit: ${SHA}`));
  assert.ok(source.includes("Repo: https://github.com/acme/skills"));
  assert.ok(source.includes("Path: skills/foo"));
  assert.ok(source.includes("Date: 2026-10-20"));
  assert.match(source, /Attribution: .*"foo".*github\.com\/acme\/skills.*Acme Ltd.*MIT/);
  assert.match(source, /## Local changes\n\nnone\n/);
  assert.equal(await readFile(join(got.dir, "SKILL.md"), "utf8"), SKILL);
  assert.equal(await readFile(join(got.dir, "ref/a.md"), "utf8"), "a\n");
  assert.equal(await readFile(join(got.dir, "LICENSE"), "utf8"), MIT, "the licence text travels with the skill");
  assert.equal(await exists(join(s.out, "bar")), false);
  assert.equal(await exists(join(got.dir, ".git")), false);
  assert.deepEqual(await readdir(s.tmp), []);
});

test("a path outside the repo throws before any git call", async (t) => {
  for (const bad of ["../x", "skills/../../x", "/etc", "..", "skills/.git/config", "-rf", "a\0b", ""]) {
    const s = await scratch(t);
    const { git, calls } = fakeGit({ LICENSE: MIT });
    await assert.rejects(vendor(req({ path: bad }), depsFor(s, git)), /path .* (outside the repo|is not a folder inside the repo)/, `path ${JSON.stringify(bad)}`);
    assert.equal(calls.length, 0);
  }
});

test("a bad repo, ref or name is refused before any git call", async (t) => {
  for (const over of [{ repo: "acme" }, { repo: "../acme/skills" }, { repo: "https://evil.example/x/y" }, { ref: "--upload-pack=x" }, { ref: "a b" }, { name: "../evil" }, { name: "Foo" }, { name: "" }]) {
    const s = await scratch(t);
    const { git, calls } = fakeGit({ LICENSE: MIT });
    await assert.rejects(vendor(req(over), depsFor(s, git)), /refusing/, JSON.stringify(over));
    assert.equal(calls.length, 0);
  }
});

test("fetches metadata-only and sparse: depth 1, blob filter, only the path, nothing else runs", async (t) => {
  const s = await scratch(t);
  const { git, calls } = fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL });
  await vendor(req(), depsFor(s, git));
  const fetch = calls.find((c) => c[0] === "fetch");
  assert.ok(fetch.includes("--depth") && fetch.includes("1") && fetch.includes("--filter=blob:none"));
  assert.deepEqual(fetch.slice(-2), ["origin", "main"]);
  assert.deepEqual(calls.find((c) => c[0] === "remote"), ["remote", "add", "origin", "https://github.com/acme/skills.git"]);
  assert.deepEqual(calls.find((c) => c[0] === "sparse-checkout"), ["sparse-checkout", "set", "--cone", "--", "skills/foo"]);
  assert.deepEqual([...new Set(calls.map((c) => c[0]))].sort(), ["checkout", "fetch", "init", "remote", "rev-parse", "sparse-checkout"]);
});

test("the licence is found in the skill folder or the nearest folder above it; the nearest wins", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ LICENSE: MIT, "plugins/p/LICENSE": APACHE, "plugins/p/skills/foo/SKILL.md": SKILL });
  const got = await vendor(req({ path: "plugins/p/skills/foo" }), depsFor(s, git));
  assert.equal(got.licence, "Apache-2.0");
  assert.equal(await readFile(join(got.dir, "LICENSE"), "utf8"), APACHE);
});

test("CC BY 4.0 and CC BY-SA 4.0 are told apart, SA says share-alike, and an author can be named", async (t) => {
  let s = await scratch(t);
  let got = await vendor(req(), depsFor(s, fakeGit({ LICENSE: CC_BY, "skills/foo/SKILL.md": SKILL }).git));
  assert.equal(got.licence, "CC-BY-4.0");
  let source = await readFile(join(got.dir, "SOURCE.md"), "utf8");
  assert.match(source, /Attribution: .*"foo".*by acme\b.*CC BY 4\.0/);
  s = await scratch(t);
  got = await vendor(req({ author: "Ada Lovelace" }), depsFor(s, fakeGit({ LICENSE: CC_BY_SA, "skills/foo/SKILL.md": SKILL }).git));
  assert.equal(got.licence, "CC-BY-SA-4.0");
  source = await readFile(join(got.dir, "SOURCE.md"), "utf8");
  assert.match(source, /by Ada Lovelace/);
  assert.match(source, /Share-alike: /);
});

test("a licence it does not recognise is refused unless the caller names it", async (t) => {
  const s = await scratch(t);
  const files = { LICENSE: "Do what you like, mostly.\n", "skills/foo/SKILL.md": SKILL };
  await assert.rejects(vendor(req(), depsFor(s, fakeGit(files).git)), /licence in acme\/skills@main is not recognised/);
  const got = await vendor(req({ licence: "ISC" }), depsFor(s, fakeGit(files).git));
  assert.equal(got.licence, "ISC");
});

test("a folder with no SKILL.md is not a skill", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ LICENSE: MIT, "skills/foo/README.md": "hi\n" });
  await assert.rejects(vendor(req(), depsFor(s, git)), /no SKILL\.md in acme\/skills@main:skills\/foo/);
  assert.equal(await exists(s.out), false);
});

test("edits are applied and listed as local changes; drop removes files; a missed edit stops everything", async (t) => {
  const s = await scratch(t);
  const files = { LICENSE: MIT, "skills/foo/SKILL.md": SKILL, "skills/foo/junk/big.bin": "xxxx", "skills/foo/other.md": "see ~/.claude/observations/ too\n" };
  const edits = [
    { file: "SKILL.md", find: "~/.claude/observations/", replace: "notes/observations/", note: "log path now notes/observations/" },
    { file: "other.md", find: "~/.claude/observations/", replace: "notes/observations/", note: "same path in other.md" },
  ];
  const got = await vendor(req({ edits, drop: ["junk"] }), depsFor(s, fakeGit(files).git));
  assert.match(await readFile(join(got.dir, "SKILL.md"), "utf8"), /notes\/observations\//);
  assert.equal(await exists(join(got.dir, "junk")), false);
  const source = await readFile(join(got.dir, "SOURCE.md"), "utf8");
  assert.match(source, /- log path now notes\/observations\/ \(SKILL\.md\)/);
  assert.match(source, /- Dropped: junk/);
  assert.doesNotMatch(source, /\nnone\n/);

  const s2 = await scratch(t);
  await assert.rejects(vendor(req({ edits: [{ file: "SKILL.md", find: "NOT THERE", replace: "x", note: "n" }] }), depsFor(s2, fakeGit(files).git)), /edit did not match in SKILL\.md/);
  assert.equal(await exists(s2.out), false);
});

test("symlinks in the fetched folder are not copied and are listed", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL, "skills/foo/data": { link: "/etc" } });
  const got = await vendor(req(), depsFor(s, git));
  assert.equal(await exists(join(got.dir, "data")), false);
  assert.match(await readFile(join(got.dir, "SOURCE.md"), "utf8"), /- Dropped symlink: data/);
});

test("a licence file that is a symlink is refused, so a secret it points at is never copied", async (t) => {
  for (const where of ["LICENSE", "skills/foo/LICENSE", "skills/LICENSE"]) {
    const s = await scratch(t);
    const secret = join(s.tmp, "..", "secret.txt");
    await writeFile(secret, "TOP SECRET\n");
    const files = { "skills/foo/SKILL.md": SKILL, [where]: { link: secret } };
    if (where !== "LICENSE") files.LICENSE = MIT; // a real licence higher up must not hide the bad one nearer the skill
    await assert.rejects(vendor(req({ licence: "MIT" }), depsFor(s, fakeGit(files).git)), /licence file LICENSE in acme\/skills@main is not a regular file; not vendoring/, where);
    assert.equal(await exists(s.out), false, "nothing was written");
  }
});

test("a skill folder that is a symlink, or sits behind one, or has SKILL.md as a symlink, is refused", async (t) => {
  const base = await scratch(t);
  const elsewhere = join(base.tmp, "..", "elsewhere");
  await mkdir(join(elsewhere, "foo"), { recursive: true });
  await writeFile(join(elsewhere, "foo", "SKILL.md"), SKILL);
  const cases = [
    [{ LICENSE: MIT, "skills/foo": { link: join(elsewhere, "foo") } }, /skills\/foo in acme\/skills@main is a symlink or sits behind one; not vendoring/],
    [{ LICENSE: MIT, skills: { link: elsewhere } }, /skills\/foo in acme\/skills@main is a symlink or sits behind one; not vendoring/],
    [{ LICENSE: MIT, "skills/foo/SKILL.md": { link: join(elsewhere, "foo", "SKILL.md") } }, /no SKILL\.md in acme\/skills@main:skills\/foo/],
  ];
  for (const [files, message] of cases) {
    const s = await scratch(t);
    await assert.rejects(vendor(req(), depsFor(s, fakeGit(files).git)), message, JSON.stringify(files));
    assert.equal(await exists(s.out), false);
  }
});

test("vendoring again replaces the old copy", async (t) => {
  const s = await scratch(t);
  await vendor(req(), depsFor(s, fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL, "skills/foo/old.md": "old\n" }).git));
  const got = await vendor(req(), depsFor(s, fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL }, { sha: "f".repeat(40) }).git));
  assert.equal(await exists(join(got.dir, "old.md")), false);
  assert.ok((await readFile(join(got.dir, "SOURCE.md"), "utf8")).includes("f".repeat(40)));
});

test("run: parses the flags, prints one line, and exits 2 on a missing flag, 1 on a refusal", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL });
  const out = [];
  const err = [];
  const deps = { ...depsFor(s, git), out: (x) => out.push(x), err: (x) => err.push(x) };
  assert.equal(await run(["--repo", "acme/skills", "--ref", "main", "--path", "skills/foo", "--name", "foo"], deps), 0);
  assert.deepEqual(out, [`vendored foo from acme/skills@${SHA.slice(0, 12)} (MIT) into ${join(s.out, "foo")}`]);
  assert.equal(await run(["--repo", "acme/skills"], deps), 2);
  assert.match(err.at(-1), /^usage: /);
  assert.equal(await run(["--repo", "acme/skills", "--path", "../x", "--name", "foo"], deps), 1);
  assert.match(err.at(-1), /outside the repo/);
});

test("path . vendors a repo whose root is the skill: no sparse checkout, root licence found, .git left out", async (t) => {
  const s = await scratch(t);
  const { git, calls } = fakeGit({ LICENSE: CC_BY, "SKILL.md": SKILL, "references/a.md": "a\n", ".github/ci.yml": "x\n" });
  const got = await vendor(req({ path: "." }), depsFor(s, git));
  assert.equal(got.licence, "CC-BY-4.0");
  assert.equal(calls.some((c) => c[0] === "sparse-checkout"), false);
  assert.match(await readFile(join(got.dir, "SOURCE.md"), "utf8"), /- Path: \.\n/);
  assert.equal(await readFile(join(got.dir, "references/a.md"), "utf8"), "a\n");
  assert.equal(await exists(join(got.dir, ".git")), false);
});

test("an edit can name several files; a drop can use * in the last segment; notes get their own section", async (t) => {
  const s = await scratch(t);
  const files = { LICENSE: MIT, "skills/foo/SKILL.md": SKILL, "skills/foo/b.md": "~/.claude/observations/\n", "skills/foo/assets/ex-1.html": "1", "skills/foo/assets/ex-2.html": "2", "skills/foo/assets/template.html": "t" };
  const edits = [{ files: ["SKILL.md", "b.md"], find: "~/.claude/observations/", replace: "here/", note: "moved the log" }];
  const got = await vendor(req({ edits, drop: ["assets/ex-*.html"], notes: ["read SKILL.md and b.md: no installers"] }), depsFor(s, fakeGit(files).git));
  assert.match(await readFile(join(got.dir, "b.md"), "utf8"), /^here\/\n/);
  assert.match(await readFile(join(got.dir, "SKILL.md"), "utf8"), /here\//);
  assert.deepEqual(await readdir(join(got.dir, "assets")), ["template.html"]);
  const source = await readFile(join(got.dir, "SOURCE.md"), "utf8");
  assert.match(source, /- moved the log \(SKILL\.md, b\.md\)/);
  assert.match(source, /- Dropped: assets\/ex-\*\.html \(2 files\)/);
  assert.match(source, /## Review notes\n\n- read SKILL\.md and b\.md: no installers\n/);
  await assert.rejects(vendor(req({ drop: ["assets/none-*.html"] }), depsFor(await scratch(t), fakeGit(files).git)), /drop target not found: assets\/none-\*\.html/);
  await assert.rejects(vendor(req({ drop: ["a*/x.html"] }), depsFor(await scratch(t), fakeGit(files).git)), /refusing drop path/);
});

test("run: --out chooses the folder, and --edits reads edits, drop and notes from JSON", async (t) => {
  const s = await scratch(t);
  const { git } = fakeGit({ LICENSE: MIT, "skills/foo/SKILL.md": SKILL, "skills/foo/junk.md": "j\n" });
  const editsFile = join(s.tmp, "..", "edits.json");
  await writeFile(editsFile, JSON.stringify({ edits: [{ file: "SKILL.md", find: "Say hello.", replace: "Say hi.", note: "shorter greeting" }], drop: ["junk.md"], notes: ["checked"] }));
  const out = [];
  const elsewhere = join(s.tmp, "..", "elsewhere");
  const code = await run(["--repo", "acme/skills", "--path", "skills/foo", "--name", "foo", "--out", elsewhere, "--edits", editsFile], { ...depsFor(s, git), out: (x) => out.push(x), err: (x) => out.push(x) });
  assert.equal(code, 0, out.join("\n"));
  assert.match(await readFile(join(elsewhere, "foo", "SKILL.md"), "utf8"), /Say hi\./);
  assert.equal(await exists(join(elsewhere, "foo", "junk.md")), false);
  assert.equal(await exists(s.out), false, "the default folder is left alone");
});

test("the real git: a sparse, filtered fetch of a local repo copies only the asked-for folder", { skip: !gitAvailable() }, async (t) => {
  const s = await scratch(t);
  const src = join(s.tmp, "..", "src");
  await mkdir(join(src, "skills/foo"), { recursive: true });
  await mkdir(join(src, "skills/bar"), { recursive: true });
  await writeFile(join(src, "LICENSE"), MIT);
  await writeFile(join(src, "skills/foo/SKILL.md"), SKILL);
  await writeFile(join(src, "skills/bar/SKILL.md"), "bar\n");
  const g = (...a) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" }).toString().trim();
  g("init", "-q", "-b", "main");
  g("config", "uploadpack.allowFilter", "true");
  g("config", "uploadpack.allowAnySHA1InWant", "true");
  g("add", ".");
  g("commit", "-q", "-m", "init");
  const sha = g("rev-parse", "HEAD");
  const deps = depsFor(s, realGit, { repoUrl: () => pathToFileURL(src).href });
  const got = await vendor(req({ ref: "main" }), deps);
  assert.equal(got.sha, sha);
  assert.deepEqual((await readdir(got.dir)).sort(), ["LICENSE", "SKILL.md", "SOURCE.md"]);
  const again = await vendor(req({ ref: sha, name: "foo2" }), deps);
  assert.equal(again.sha, sha, "a commit SHA works as a ref too");
  assert.deepEqual(await readdir(s.tmp), []);
});

function gitAvailable() {
  try {
    execFileSync("git", ["--version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}
