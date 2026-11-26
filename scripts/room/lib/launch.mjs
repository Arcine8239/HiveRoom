// Agent room: launchers. `startSession` runs a seat's command in its own tmux window (or prints it for a manual launcher);
// `nudge` types a line into a running session's window. Plain Node 22, no dependencies.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SAFE = /^[A-Za-z0-9._:/@+=-]+$/;

/** The start command for `launcher`, with {model}/{promptFile}/{systemFile} filled in; null for a manual launcher. */
export function startCommand(launchers, name, { model, promptFile, systemFile }) {
  const l = launchers[name];
  if (!l) throw new Error(`unknown launcher ${name}; known: ${Object.keys(launchers).filter((k) => !k.startsWith("_")).join(", ")}`);
  if (!l.start) return null;
  if (!SAFE.test(model)) throw new Error(`model name ${JSON.stringify(model)} has characters that are not allowed`);
  return l.start.replaceAll("{model}", model).replaceAll("{promptFile}", promptFile).replaceAll("{systemFile}", systemFile);
}

export const hasTmux = () => spawnSync("tmux", ["-V"], { stdio: "ignore" }).status === 0;

/** Start `command` in a new detached tmux session named `handle`, from `cwd`. */
export function startInTmux({ handle, cwd, command, runDir, id }) {
  mkdirSync(runDir, { recursive: true });
  const script = join(runDir, `${id}.sh`);
  writeFileSync(script, `#!/bin/sh\ncd ${JSON.stringify(cwd)} || exit 1\nexport ROOM_SESSION=${JSON.stringify(id)}\n${command}\n`, { mode: 0o755 });
  const r = spawnSync("tmux", ["new-session", "-d", "-s", handle, "-c", cwd, `sh ${JSON.stringify(script)} 2>&1 | tee -a ${JSON.stringify(join(runDir, `${id}.log`))}`], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`tmux could not start ${handle}: ${(r.stderr || "").trim()}`);
  return script;
}

/** Type `text` into the session's window. Returns true if it was sent. */
export function nudge(launchers, session, text) {
  const l = launchers[session.launcher];
  if (!l || l.nudge !== "tmux" || !session.handle || !SAFE.test(session.handle)) return false;
  const a = spawnSync("tmux", ["send-keys", "-t", session.handle, "-l", text], { stdio: "ignore" });
  if (a.status !== 0) return false;
  return spawnSync("tmux", ["send-keys", "-t", session.handle, "Enter"], { stdio: "ignore" }).status === 0;
}

export function capture(handle, lines = 80) {
  if (!SAFE.test(handle)) return "";
  const r = spawnSync("tmux", ["capture-pane", "-p", "-t", handle, "-S", `-${lines}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout : "";
}

export function kill(handle) {
  if (!SAFE.test(handle)) return false;
  return spawnSync("tmux", ["kill-session", "-t", handle], { stdio: "ignore" }).status === 0;
}
