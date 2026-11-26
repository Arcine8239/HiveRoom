// Agent room: the board store. The board is plain JSON files, one per record, at <dir>/<collection>/<id>.json holding
// { "version": n, "data": {...} }. Two modes, one API:
//   local  the board folder is shared on one machine; a write takes a mkdir lock, so read-check-write is atomic.
//   git    the board folder is its own git clone on branch `room-board`; every write is: sync, check, commit, push. A rejected push
//          means someone else wrote first, so the whole step is retried on fresh data: that is the compare-and-swap, and it gives
//          `if_version` and the locks the same meaning on cloud sessions that share nothing but the repo.
// Plain Node 22, no dependencies.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COLLECTIONS, validateDoc } from "./board.mjs";

export class BoardError extends Error {
  constructor(message, code = "refused") {
    super(message);
    this.code = code;
  }
}

const MAX_DOCS = 25000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function git(dir, args, opts = {}) {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}

export class Store {
  /** @param {{dir:string, mode?:"local"|"git", branch?:string, actor?:string}} o */
  constructor({ dir, mode, branch = "room-board", actor = "room" }) {
    this.dir = dir;
    this.branch = branch;
    this.actor = actor;
    const modeFile = join(dir, ".mode");
    this.mode = mode ?? (existsSync(modeFile) ? readFileSync(modeFile, "utf8").trim() : "local");
  }

  /** Make the folder. In git mode `remote` is a URL or path; the branch is made (an orphan) when the remote has none. */
  static init({ dir, mode = "local", remote, branch = "room-board", actor }) {
    mkdirSync(dir, { recursive: true });
    if (mode === "git") {
      if (!remote) throw new BoardError("git mode needs a remote (a url or a path)", "usage");
      if (!existsSync(join(dir, ".git"))) {
        git(dir, ["init", "-q"]);
        git(dir, ["config", "user.email", "room@localhost"]);
        git(dir, ["config", "user.name", "room"]);
        git(dir, ["remote", "add", "origin", remote]);
        let has = false;
        try {
          has = git(dir, ["ls-remote", "--heads", "origin", branch]).trim() !== "";
        } catch {
          has = false;
        }
        if (has) {
          git(dir, ["fetch", "-q", "origin", branch]);
          git(dir, ["checkout", "-q", "-B", branch, `origin/${branch}`]);
        } else {
          git(dir, ["checkout", "-q", "--orphan", branch]);
          writeFileSync(join(dir, ".gitkeep"), "");
          git(dir, ["add", "-A"]);
          git(dir, ["commit", "-q", "-m", "room board: init"]);
          git(dir, ["push", "-q", "-u", "origin", branch]);
        }
      }
    }
    writeFileSync(join(dir, ".mode"), mode);
    return new Store({ dir, mode, branch, actor });
  }

  // ---- reading

  _path(col, id) {
    if (!COLLECTIONS.includes(col)) throw new BoardError(`unknown collection ${col}`, "usage");
    if (typeof id !== "string" || !SAFE_ID.test(id) || id.length > 200) throw new BoardError(`bad id ${JSON.stringify(id)}`, "usage");
    return join(this.dir, col, `${id}.json`);
  }

  _read(col, id) {
    const p = this._path(col, id);
    if (!existsSync(p)) return null;
    const rec = JSON.parse(readFileSync(p, "utf8"));
    return { id, version: rec.version, data: rec.data };
  }

  /** Bring a git-mode board up to date. */
  sync() {
    if (this.mode !== "git") return;
    git(this.dir, ["fetch", "-q", "origin", this.branch]);
    git(this.dir, ["reset", "-q", "--hard", `origin/${this.branch}`]);
  }

  get(col, id) {
    if (this.mode === "git") this.sync();
    return this._read(col, id);
  }

  list(col, { where = [], order, desc = false, limit, sync = true } = {}) {
    if (!COLLECTIONS.includes(col)) throw new BoardError(`unknown collection ${col}`, "usage");
    if (sync && this.mode === "git") this.sync();
    const d = join(this.dir, col);
    let out = [];
    if (existsSync(d)) {
      for (const f of readdirSync(d)) {
        if (!f.endsWith(".json")) continue;
        try {
          const rec = JSON.parse(readFileSync(join(d, f), "utf8"));
          out.push({ id: f.slice(0, -5), version: rec.version, data: rec.data });
        } catch {
          // a half-written file: skip it
        }
      }
    }
    for (const [field, value] of where) out = out.filter((r) => String(r.data?.[field]) === String(value));
    const key = order ?? "id";
    out.sort((a, b) => {
      const x = key === "id" ? a.id : a.data?.[key];
      const y = key === "id" ? b.id : b.data?.[key];
      if (x === y) return a.id < b.id ? -1 : 1;
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return (x < y ? -1 : 1) * (desc ? -1 : 1);
    });
    return limit ? out.slice(0, limit) : out;
  }

  count(col) {
    const d = join(this.dir, col);
    return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".json")).length : 0;
  }

  // ---- writing: every write runs `fn` inside a transaction that returns { result, paths }

  _tx(message, fn) {
    if (this.mode === "git") {
      let last;
      for (let attempt = 0; attempt < 12; attempt++) {
        this.sync();
        const { result, paths } = fn();
        if (!paths.length) return result;
        git(this.dir, ["add", "-A", ...paths.map((p) => p.replace(`${this.dir}/`, ""))]);
        git(this.dir, ["commit", "-q", "-m", `${message} [${this.actor}]`]);
        try {
          git(this.dir, ["push", "-q", "origin", `HEAD:${this.branch}`]);
          return result;
        } catch (e) {
          last = e;
          sleep(20 + Math.floor(Math.random() * 80)); // someone else wrote first: start again on fresh data
        }
      }
      throw new BoardError(`could not write after several tries (${String(last?.stderr ?? last?.message ?? last).split("\n")[0]})`, "busy");
    }
    // local: one writer at a time, by mkdir
    const lock = join(this.dir, ".lock");
    const deadline = Date.now() + 10000;
    for (;;) {
      try {
        mkdirSync(lock);
        break;
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        try {
          if (Date.now() - statSync(lock).mtimeMs > 30000) rmSync(lock, { recursive: true, force: true });
        } catch {
          // gone already
        }
        if (Date.now() > deadline) throw new BoardError("the board is busy (lock held)", "busy");
        sleep(15);
      }
    }
    try {
      return fn().result;
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }

  _write(col, id, version, data) {
    const p = this._path(col, id);
    mkdirSync(dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version, data }, null, 1) + "\n");
    renameSync(tmp, p);
    return p;
  }

  set(col, id, data) {
    const problems = validateDoc(col, data);
    if (problems.length) throw new BoardError(`invalid ${col} record: ${problems.join("; ")}`, "invalid");
    return this._tx(`set ${col}/${id}`, () => {
      if (this._read(col, id)) throw new BoardError(`${col}/${id} already exists: use update`, "exists");
      if (this.count(col) >= MAX_DOCS) throw new BoardError(`${col} is full (${MAX_DOCS})`, "full");
      const p = this._write(col, id, 1, data);
      return { result: { id, version: 1, data }, paths: [p] };
    });
  }

  update(col, id, patch, { ifVersion } = {}) {
    if (ifVersion === undefined || ifVersion === null) throw new BoardError("update needs --if-version (read the record first)", "usage");
    return this._tx(`update ${col}/${id}`, () => {
      const cur = this._read(col, id);
      if (!cur) throw new BoardError(`${col}/${id} does not exist`, "missing");
      if (Number(ifVersion) !== cur.version) throw new BoardError(`${col}/${id} changed: it is at version ${cur.version}, you sent ${ifVersion}`, "version");
      const data = { ...cur.data, ...patch };
      const problems = validateDoc(col, data);
      if (problems.length) throw new BoardError(`invalid ${col} record: ${problems.join("; ")}`, "invalid");
      const p = this._write(col, id, cur.version + 1, data);
      return { result: { id, version: cur.version + 1, data }, paths: [p] };
    });
  }

  delete(col, id) {
    return this._tx(`delete ${col}/${id}`, () => {
      const p = this._path(col, id);
      if (!existsSync(p)) return { result: false, paths: [] };
      rmSync(p);
      return { result: true, paths: [p] };
    });
  }

  /** Take a lock: record `locks/<name>` with a holder. Returns { ok:true } or { ok:false, holder }. The same holder taking it again is ok. */
  acquire(name, holder, extra = {}) {
    return this._tx(`acquire ${name}`, () => {
      const cur = this._read("locks", name);
      const now = new Date().toISOString();
      if (cur?.data?.holder && cur.data.holder !== holder) return { result: { ok: false, holder: cur.data.holder, since: cur.data.since }, paths: [] };
      const data = { ...(cur?.data ?? {}), ...extra, holder, since: now };
      const p = this._write("locks", name, (cur?.version ?? 0) + 1, data);
      return { result: { ok: true, holder, since: now }, paths: [p] };
    });
  }

  /** Release a lock held by `holder` (refused if someone else holds it). */
  release(name, holder) {
    return this._tx(`release ${name}`, () => {
      const cur = this._read("locks", name);
      if (!cur || !cur.data.holder) return { result: { ok: true }, paths: [] };
      if (cur.data.holder !== holder) throw new BoardError(`locks/${name} is held by ${cur.data.holder}, not ${holder}`, "held");
      const data = { ...cur.data, holder: null, since: null, branch: null };
      const p = this._write("locks", name, cur.version + 1, data);
      return { result: { ok: true }, paths: [p] };
    });
  }
}
