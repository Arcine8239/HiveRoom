// Agent room: what Ruflo has really recorded in this checkout. Ruflo (the MCP server and the CLI alike) keeps its state in JSON files under
// .claude-flow/ (checked against ruflo 3.80.8): tasks/store.json {tasks:{id:{taskId,description,status,tags,...}}},
// agents/store.json {agents:{id:{agentId,name,agentType,...}}}, swarm/swarm-state.json {swarms:{id:{...}}}.
// The gate (lib/gate.mjs) reads them so "I used Ruflo" is checked, not taken on trust. A file that is missing or broken reads as empty.
// `rufloCommand` finds the CLI for the `room ruflo` wrapper: `ruflo` on PATH, else `npx -y ruflo@<pin>` (the pin is RUFLO_VERSION in setup.sh).
// Plain Node 22, no dependencies.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p, key) => {
  try {
    const v = JSON.parse(readFileSync(p, "utf8"))[key];
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
};

/** { tasks, agents, swarms } as id -> record, and `found` (false when Ruflo has never run here). */
export function rufloState(root) {
  const dir = join(root, ".claude-flow");
  const tasks = read(join(dir, "tasks/store.json"), "tasks");
  const agents = read(join(dir, "agents/store.json"), "agents");
  const swarms = read(join(dir, "swarm/swarm-state.json"), "swarms");
  return { tasks, agents, swarms, found: Object.keys(tasks).length + Object.keys(agents).length + Object.keys(swarms).length > 0 };
}

/** The numbers the gate and the audit use. `forTask` counts the Ruflo tasks tagged with a board task id (`--tags t17`). */
export function rufloSummary(state, boardTask) {
  const tasks = Object.values(state.tasks);
  const tagged = boardTask ? tasks.filter((t) => (t.tags ?? []).map(String).includes(String(boardTask))) : [];
  return { swarms: Object.keys(state.swarms).length, tasks: tasks.length, agents: Object.keys(state.agents).length, forTask: tagged.length };
}

export const hasTask = (state, id) => Object.hasOwn(state.tasks, String(id));

export function rufloPin(root) {
  try {
    return /^RUFLO_VERSION="([^"]+)"/m.exec(readFileSync(join(root, "scripts/room/setup.sh"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

/** [command, ...leadingArgs] that starts the Ruflo CLI here. */
export function rufloCommand(root, env = process.env) {
  if (env.ROOM_RUFLO_BIN) return [env.ROOM_RUFLO_BIN];
  const onPath = spawnSync("sh", ["-c", "command -v ruflo"], { encoding: "utf8" });
  if (onPath.status === 0 && onPath.stdout.trim()) return ["ruflo"];
  const local = join(root, "node_modules/.bin/ruflo");
  if (existsSync(local)) return [local];
  const pin = rufloPin(root);
  return ["npx", "-y", pin ? `ruflo@${pin}` : "ruflo"];
}

/** Run the Ruflo CLI in `root`. Returns { status, stdout, stderr }. */
export function runRuflo(root, args, env = process.env) {
  const [cmd, ...lead] = rufloCommand(root, env);
  const r = spawnSync(cmd, [...lead, ...args], { cwd: root, encoding: "utf8", timeout: 180000, env });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? String(r.error?.message ?? "") };
}

export const firstId = (text, prefix) => new RegExp(`\\b${prefix}-[0-9]+-[a-z0-9]+\\b`).exec(text)?.[0] ?? null;
