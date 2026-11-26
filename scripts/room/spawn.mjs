// `room spawn <seat>`: build a seat's prompt (through seat.mjs), start it with a launcher, register the session.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCommand, hasTmux, startInTmux } from "./lib/launch.mjs";
import { parseArgs } from "./lib/args.mjs";

const HERE = new URL(".", import.meta.url).pathname;

export async function spawnSeat(argv, ctx, { out, err }) {
  const a = parseArgs(argv);
  const seat = a._[0];
  if (!seat) throw new Error("spawn <seat> [--task t --slug s] [--launcher name] [--brief-file f] [--user-words-file f]");
  const launcher = a.launcher ?? ctx.config.launcher ?? "manual";
  const store = ctx.store();
  const cap = Number(ctx.config.sessionCap ?? 8);
  const running = store.list("sessions").filter((x) => ["running", "closing"].includes(x.data.state)).length;
  const lock = store.acquire("session-start", `spawn-${seat}`);
  if (!lock.ok) throw new Error(`another session is starting (${lock.holder}); try again in a moment`);
  try {
    if (running >= cap) throw new Error(`the room is at its session cap (${running} of ${cap}); the chief of staff queues this one`);
    const args = ["session", seat, ...["task", "slug", "briefFile", "ownerWordsFile", "userWordsFile"].flatMap((k) => (a[k] ? [`--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, a[k]] : [])), ...(a.createBranch ? ["--create-branch"] : []), "--launcher", launcher];
    const r = spawnSync(process.execPath, [join(HERE, "seat.mjs"), ...args], { cwd: ctx.root, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`seat.mjs could not build the ${seat} session: ${(r.stderr || r.stdout).trim()}`);
    const spec = JSON.parse(r.stdout);
    const id = `${seat}-${Date.now().toString(36)}`;
    const runDir = join(ctx.root, ".room/run");
    mkdirSync(runDir, { recursive: true });
    const promptFile = join(runDir, `${id}.prompt.md`);
    const systemFile = join(runDir, `${id}.system.md`);
    writeFileSync(promptFile, spec.prompt);
    writeFileSync(systemFile, spec.append_system_prompt ?? "");
    let handle;
    if (launcher === "manual" || !hasTmux()) {
      out(`Start this seat yourself: open a new ${launcher === "manual" ? "chat or terminal session" : `${launcher} session (tmux is not installed, so I cannot start it)`}, paste the contents of:\n  system text: ${systemFile}\n  first message: ${promptFile}`);
    } else {
      const command = startCommand(ctx.launchers, launcher, { model: spec.model, promptFile, systemFile });
      handle = `room-${id}`;
      startInTmux({ handle, cwd: ctx.root, command, runDir, id });
      out(`started ${seat} as session ${id} (tmux window ${handle}; attach with: tmux attach -t ${handle})`);
    }
    const rec = { id, seat, task: a.task ?? "-", agents: [], started: new Date().toISOString(), state: "running", launcher };
    if (handle) rec.handle = handle;
    store.set("sessions", id, rec);
    return 0;
  } finally {
    store.release("session-start", `spawn-${seat}`);
  }
}
