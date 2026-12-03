#!/usr/bin/env node
// Claude Code adapter: when a room seat session loads a skill with Claude Code's own Skill tool, record it on the board the same way
// `room skill load` does, so the gate (lib/gate.mjs) sees it. A PostToolUse hook for the Skill tool (wired in .claude/settings.json).
// The seat comes from the session's first message ("You are the <seat> seat"); the load is recorded under the seat's lead agent id.
// Not a room seat session, a sub-agent's call, a skill the room does not carry, or any error: nothing is recorded and the call is never blocked.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readTranscript, skillName } from "../../lib/skills.mjs";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));

export function plan(input, { root = ROOT, read = (p) => readFileSync(p, "utf8") } = {}) {
  if (input?.tool_name !== "Skill" || input.agent_id) return null;
  const name = skillName(input.tool_input?.skill);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || !existsSync(join(root, "skills", name, "SKILL.md"))) return null;
  const seat = readTranscript(read(input.transcript_path)).seat;
  if (!seat) return null;
  const doc = JSON.parse(read(join(root, ".room/seats", `${seat}.json`)));
  const agent = doc.agents?.[0]?.id;
  return agent ? { name, agent } : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let raw = "";
    for await (const chunk of process.stdin) raw += chunk;
    const p = plan(JSON.parse(raw));
    if (p) spawnSync(process.execPath, [join(ROOT, "scripts/room/room.mjs"), "skill", "load", p.name, "--agent", p.agent, "--quiet"], { cwd: ROOT, stdio: "ignore", timeout: 15000 });
  } catch {
    // never block a tool call over bookkeeping
  }
  process.exit(0);
}
