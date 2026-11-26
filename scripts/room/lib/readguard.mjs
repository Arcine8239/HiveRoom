// Agent room: "Graphify only for reading the repo". One place decides whether a direct read of a file is allowed:
// a code file may be opened only after `room read` named it. `room read` appends the files it names to a ledger
// (<root>/.room/run/read-ledger.jsonl); this module reads that ledger. Platform hooks (adapters/claude/read-gate.mjs) and the command
// `room guard` both call it, so every platform gets the same answer. Plain Node 22, no dependencies.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export const LEDGER = ".room/run/read-ledger.jsonl";

/** Paths (relative to root) that are never code: notes, rules, skills, board, config, docs. */
const OPEN_PREFIXES = ["docs/", ".room/", "skills/", ".claude/", ".agents/", "view/", ".github/", "node_modules/", ".git/", "graphify-out/"];
const OPEN_FILE = /\.(md|mdx|txt|json|ya?ml|toml|lock|csv|svg|png|jpe?g|gif|ico)$|(^|\/)(LICENSE|README|AGENTS|CLAUDE|GEMINI|\.gitignore|\.env\.example)[^/]*$/i;

/** `file` as a path relative to `root`, or null when it is outside the checkout. */
export function rel(file, root, cwd = root) {
  if (typeof file !== "string" || !file) return null;
  const abs = isAbsolute(file) ? file : resolve(cwd, file);
  const r = relative(resolve(root), abs);
  if (!r || r.startsWith("..") || isAbsolute(r)) return null;
  return r.split("\\").join("/");
}

/** True when a read of `relPath` must have been named by `room read` first. */
export function isCodePath(relPath) {
  if (!relPath) return false;
  if (OPEN_PREFIXES.some((p) => relPath.startsWith(p))) return false;
  if (OPEN_FILE.test(relPath)) return false;
  return true;
}

export function readLedger(root) {
  const p = join(root, LEDGER);
  if (!existsSync(p)) return [];
  const out = [];
  for (const line of readFileSync(p, "utf8").split("\n")) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // half-written line
    }
  }
  return out;
}

export function appendLedger(root, entries) {
  if (!entries.length) return;
  const p = join(root, LEDGER);
  mkdirSync(dirname(p), { recursive: true });
  appendFileSync(p, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

/** The `- path` lines under `Files to open:` in map-read's output. */
export function filesNamed(output) {
  const lines = String(output ?? "").split("\n");
  const i = lines.findIndex((l) => l.trim() === "Files to open:");
  if (i < 0) return [];
  const out = [];
  for (const l of lines.slice(i + 1)) {
    const m = /^\s*-\s+(\S.*?)\s*$/.exec(l);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

/** Whether `relPath` (or a folder above it, when `room read` was given a folder) was named. */
export function wasNamed(relPath, ledger) {
  return ledger.some((e) => e.path === relPath || e.scope === relPath || (e.scope && relPath.startsWith(e.scope.replace(/\/?$/, "/"))));
}

/** { ok:true } or { ok:false, reason } for a direct read of `file`. */
export function checkRead(file, { root, cwd = root, ledger = readLedger(root) }) {
  const r = rel(file, root, cwd);
  if (r === null || !isCodePath(r)) return { ok: true };
  if (wasNamed(r, ledger)) return { ok: true };
  return { ok: false, reason: `Graphify only: ${r} was not named by \`room read\`. Run \`room read ${dirname(r) === "." ? r : dirname(r)}\` (or a question about it) first, then open only the files it lists.` };
}

const READERS = /^(cat|head|tail|less|more|bat|rg|grep|egrep|fgrep|ag|ack|find|fd|tree|sed|awk|nl|wc|xxd|strings)$/;

/**
 * Best effort for a shell command: a reader (cat, grep, rg, find ...) pointed at a code path that `room read` has not named.
 * Pipes, `git`, builds and tests are allowed. Returns { ok:true } or { ok:false, reason }.
 */
export function checkBash(command, { root, cwd = root, ledger = readLedger(root) }) {
  const parts = String(command ?? "").split(/(\|\||&&|;|\|)/);
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    const piped = parts[i - 1] === "|"; // a reader that follows a pipe reads the pipe, not the repo
    const words = seg.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
    if (!words.length) continue;
    const cmd = words[0].split("/").pop();
    if (!READERS.test(cmd)) continue;
    const args = words.slice(1).filter((w) => !w.startsWith("-"));
    // `grep pattern file`: the first non-flag word is the pattern, except for cat/head/tail/less/nl/wc/tree/find/fd
    const targets = /^(rg|grep|egrep|fgrep|ag|ack|sed|awk)$/.test(cmd) ? args.slice(1) : args;
    if (!targets.length && !piped && /^(rg|grep|egrep|fgrep|ag|ack|find|fd|tree)$/.test(cmd)) {
      // a search with no path searches the whole checkout
      return { ok: false, reason: `Graphify only: \`${cmd}\` over the whole repo. Use \`room read <path-or-question>\` to find code.` };
    }
    for (const t of targets) {
      const clean = t.replace(/^["']|["']$/g, "");
      if (clean === "." || clean === "./") return { ok: false, reason: `Graphify only: \`${cmd}\` over the whole repo. Use \`room read <path-or-question>\` to find code.` };
      const r = rel(clean, root, cwd);
      if (r === null || !isCodePath(r)) continue;
      if (!wasNamed(r, ledger)) return { ok: false, reason: `Graphify only: ${r} was not named by \`room read\`. Run \`room read\` on it first.` };
    }
  }
  return { ok: true };
}
