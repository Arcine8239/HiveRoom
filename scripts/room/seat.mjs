// Agent room: the seats. Each seat is two files in .room/seats/: <seat>.json (tier, skills, CLIs, outcome branch, agents) and
// <seat>.md (its instructions). .room/rules.md holds the rules every seat gets. Everything project-specific (repo, branches, time zone,
// cap, tiers, areas, key names, the protected-resource rule) lives only in room.config.json at the repo root; seat files say {{key}}
// or {{a.b}} and get the value from there.
//
//   node scripts/room/seat.mjs prompt <seat> [--task <id>] [--user-words <text> | --user-words-file <path>]
//                                             [--brief <text> | --brief-file <path>] [--fix] [--config <path>]
//   node scripts/room/seat.mjs session <seat> [--task <id> --slug <slug>] [--create-branch] [--fix] [--user-words-file <path>]
//                                              [--brief-file <path>] [--prompt-out <path>] [--launcher <name>] [--config <path>]
//   node scripts/room/seat.mjs check [--config <path>]
//   node scripts/room/seat.mjs activate <seat>
//   node scripts/room/seat.mjs link-skills
//
// Tiers: a seat's model is a tier, deep, standard or light (or human for a seat the user plays). The config's `launchers.<name>.models`
// maps each tier to the model name of that launcher's platform; `launcher` names the default launcher.
//
// session   what a launcher needs to start the seat, as JSON: tier, model (the launcher's model name for the tier, or the tier itself
//           when the launcher maps none), launcher, source_url, source_revision (the seat's sourceRevision), outcome_branch (the seat's
//           outcomeBranch with {task} as <task id>-<slug>, e.g. room/t23-be-api; null when it has none), title, prompt (the first
//           message), and append_system_prompt_file: the seat's whole prompt (as `prompt` prints it, with a "Branch:" line for a task
//           branch), written to that file. Default file: $TMPDIR/room-prompt-<seat>-<task id or "core">.md.
//           A seat whose sourceRevision is "room/{task}" (the three prod teams) starts on its task branch, never on the deploy branch:
//           source_revision and outcome_branch are then the same branch. --create-branch makes that branch on origin first, from
//           origin/<deploy branch> (git fetch, then git ls-remote, then git push origin origin/<deploy>:refs/heads/<branch>), and does
//           nothing when the branch is already there (a fix round reuses it).
// prompt    prints the seat's whole prompt: rules.md, then the seat's .md, then "## This session" (the seat's tier, its agents with
//           their ids and tiers, the line of required skills, and the task when given), then a block that starts exactly "The user's
//           exact words:" with the words verbatim (only when given), then the brief. Placeholders are filled in the rules, the seat
//           text and the seat JSON only, never in the user's words or the brief. A placeholder with no value stops it (a prompt with
//           holes is never sent). Use --user-words-file for anything longer than a line, so the shell cannot change the words.
//           --fix marks a fix session (a verification-findings round or a bug fix): its first message says "Fix session", the skill
//           gate (scripts/room/hooks/skill-gate.mjs) then also requires systematic-debugging, and the required line lists it.
// check     checks every seat against the room's rules (tiers, light only where narrow, a "## Never" section, skills, known CLIs,
//           outcome and source branches, unique agent ids, every placeholder filled). It also checks the skills: every skill a seat file
//           names, in its skills or required list or in its text ("the `X` skill", "Skill tool ... X"), is installed in skills/ (or is
//           linked in .claude/skills or .agents/skills); every seat but the orchestrator requires caveman; every skill the spawned seats
//           use is linked in .claude/skills and .agents/skills. Prints "<n> seats ok" or one problem per line.
// activate  sets this checkout up for one seat: makes sure the seat's skills are linked as .claude/skills/<name> and
//           .agents/skills/<name> (the skills every spawned seat uses are committed links; this repairs a missing one and links the
//           orchestrator's own), removes the orchestrator's links from other seats, runs the install of each of the seat's CLIs
//           (.room/clis.json) whose check fails, and installs the pre-push guard (scripts/room/hooks/pre-push) into this checkout's
//           hooks folder. Install output goes to $TMPDIR/room-activate.log, not to the screen.
// link-skills  links every room skill a spawned seat uses (and the gate's) as .claude/skills/<name> and .agents/skills/<name>, both
//           relative links to skills/<name>. Run it once when a skill is added to a seat, and commit the links.
//
// Exit codes: 0 done, 1 problems found / an install failed / the config or a file could not be read, 2 wrong arguments.
// Plain Node 22, no dependencies. `renderPrompt`, `sessionSpec`, `checkSeats`, `activate` and `run(argv, deps)` take what they touch as
// `deps`, for the tests: { root, config } for the first three, { root, sh(cmd) → exit code } for activate; run also takes
// { loadConfig, readText, writeText, out, err }.
import { execFile } from "node:child_process";
import { appendFile, chmod, copyFile, lstat, mkdir, readFile, readdir, readlink, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EDIT_SKILLS, FIX_MARKER, FIX_SKILL, UI_SKILL, requiredFor } from "./lib/skills.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const CONFIG_PATH = join(ROOT, "room.config.json");
const ROOM = ".room";
const SEATS_DIR = `${ROOM}/seats`;
const SKILLS_DIR = "skills";
const CLIS_FILE = `${ROOM}/clis.json`;
/** Where platforms look for skills. Each holds a relative link per skill, pointing at the skill's folder in skills/. */
const LINK_DIRS = [".claude/skills", ".agents/skills"];
const linkTarget = (dir, name) => `${dir.split("/").map(() => "..").join("/")}/skills/${name}`;
/** Skills a platform may ship itself. The seat files may name them though they are not in the repo. */
const BUILT_IN_SKILLS = ["claude-api"];
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const TMP_DIR = process.env.TMPDIR || tmpdir();
const ACTIVATE_LOG = join(TMP_DIR, "room-activate.log");

export const SEATS = [
  "orchestrator",
  "planner",
  "chief-of-staff",
  "archivist",
  "brainstorm",
  "researcher",
  "efficiency",
  "prod-manager",
  "prod-frontend",
  "prod-backend",
  "prod-info",
  "verification",
  "integrator",
];
export const MODELS = ["deep", "standard", "light", "human"];
/** Seats whose own tier is fixed by the room's design. */
const REQUIRED_MODEL = { orchestrator: "deep", planner: "deep" };
const GATE_KEYS = ["team", "mapReads", "impactReads", "needs", "report"];
const GATE_NEEDS = ["research", "ideas", "critique", "plan", "playbook"];
const TASK_BRANCHES = ["room/{task}", "room/fast-{task}"];
/** A sourceRevision that means "the seat's own task branch" (made on origin before the session starts). */
const TASK_SOURCE = "room/{task}";

const OWNER_WORDS_LABEL = "The user's exact words:";
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)\s*\}\}/g;
const NAME = /^[a-z0-9][a-z0-9-]*$/; // a seat, skill or CLI name: never a path
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

const USAGE = [
  "usage: seat prompt <seat> [--task <id>] [--user-words <text> | --user-words-file <path>] [--brief <text> | --brief-file <path>] [--fix] [--config <path>]",
  "       seat session <seat> [--task <id> --slug <slug>] [--create-branch] [--fix] [--user-words-file <path>] [--brief-file <path>] [--prompt-out <path>] [--launcher <name>] [--config <path>]",
  "       seat check [--config <path>]",
  "       seat activate <seat>",
  "       seat link-skills",
].join("\n");

const firstLine = (e) => String(e?.message ?? e).split("\n").find((l) => l.trim()) ?? "";

// ---- config and placeholders

/** room.config.json (or the file at `path`) as an object. Says plainly when it is missing (the error has code "ENOENT") or is not JSON. */
export async function loadConfig(path = CONFIG_PATH) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") throw Object.assign(new Error(`room: no config at ${path}`), { code: "ENOENT" }); // a caller can tell "missing" from "broken"
    throw new Error(`room: ${path} could not be read (${firstLine(e)})`);
  }
  try {
    const config = JSON.parse(text);
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("not an object");
    return config;
  } catch (e) {
    throw new Error(`room: ${path} is not valid JSON (${firstLine(e)})`);
  }
}

/** The text a placeholder becomes, or undefined when there is no usable value (missing, empty, an object, an empty list). */
function valueText(value) {
  if (typeof value === "string") return value.trim() ? value : undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) && value.length && value.every((v) => (typeof v === "string" && v.trim()) || typeof v === "number")) return value.join(", ");
  return undefined;
}

/** The value at a dotted path such as "areas.prod-frontend", looking only at the config's own keys. */
function lookup(config, path) {
  let value = config;
  for (const part of path.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** `text` with every placeholder filled; `missing` lists the ones with no value (left as they were). `{{seat}}` is the seat's name. */
function fill(text, config, seat) {
  const missing = [];
  const filled = text.replace(PLACEHOLDER, (whole, path) => {
    const value = path === "seat" && seat ? seat : valueText(lookup(config, path));
    if (value === undefined) missing.push(`{{${path}}}`);
    return value ?? whole;
  });
  return { text: filled, missing: [...new Set(missing)] };
}

/** A parsed seat JSON with every string's placeholders filled, and the placeholders that had no value. */
function fillJson(value, config, seat, missing = []) {
  if (typeof value === "string") {
    const r = fill(value, config, seat);
    missing.push(...r.missing);
    return { value: r.text, missing };
  }
  if (Array.isArray(value)) return { value: value.map((v) => fillJson(v, config, seat, missing).value), missing };
  if (value && typeof value === "object") {
    return { value: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillJson(v, config, seat, missing).value])), missing };
  }
  return { value, missing };
}

const unfilled = (v) => typeof v === "string" && v.includes("{{");
const notice = (file, missing) => missing.map((p) => `${file}: ${p} has no value in the config`);

// ---- files

async function readIfThere(path) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw e;
  }
}

async function isDir(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function seatName(seat) {
  if (typeof seat !== "string" || !SEATS.includes(seat)) throw new Error(`room: unknown seat ${seat}`);
  return seat;
}

/** The seat's JSON as an object (placeholders not filled yet). Says plainly when it is missing or broken. */
async function readSeatJson(root, seat) {
  const text = await readIfThere(join(root, SEATS_DIR, `${seat}.json`));
  if (text === null) throw new Error(`room: no ${SEATS_DIR}/${seat}.json`);
  try {
    const doc = JSON.parse(text);
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("not an object");
    return doc;
  } catch (e) {
    throw new Error(`room: ${seat}.json is not valid JSON (${firstLine(e)})`);
  }
}

// ---- renderPrompt

/**
 * The seat's whole prompt: rules.md, the seat's .md, then the task and the user's exact words (verbatim, never filled or trimmed),
 * then the brief. Throws on an unknown seat or a placeholder with no value.
 */
export async function renderPrompt(seat, { task, userWords, brief, branch, fix } = {}, deps = {}) {
  const root = deps.root ?? ROOT;
  seatName(seat);
  const parts = [];
  for (const [file, path] of [["rules.md", join(root, ROOM, "rules.md")], [`${seat}.md`, join(root, SEATS_DIR, `${seat}.md`)]]) {
    const text = await readIfThere(path);
    if (text === null) throw new Error(`room: no ${path}`);
    const r = fill(text, deps.config ?? {}, seat);
    if (r.missing.length) throw new Error(`room: ${notice(file, r.missing).join("; ")}`);
    parts.push(r.text.trimEnd());
  }
  const { value: doc, missing } = fillJson(await readSeatJson(root, seat), deps.config ?? {}, seat);
  if (missing.length) throw new Error(`room: ${notice(`${seat}.json`, [...new Set(missing)]).join("; ")}`);
  const agents = (Array.isArray(doc.agents) ? doc.agents : []).map((a) => `\`${a.id}\` ${a.name} (${a.model}${a.narrow === true ? ", narrow" : ""})`);
  const session = ["## This session", "", `Seat: ${seat} (tier ${doc.model})`];
  if (agents.length) session.push(`Your agents: ${agents.join(", ")}`);
  const need = requiredFor(doc, { fix: fix === true });
  if (need.skills.length || need.tools.length) {
    // The skill gate (scripts/room/hooks/skill-gate.mjs) holds the session to this line; it reads the same seat JSON.
    const calls = need.tools.length ? ` Also call ${need.tools.join(" and ")}.` : "";
    session.push(`Required skills (a hook checks your transcript): ${need.skills.join(", ") || "none"}.${calls}`);
  }
  session.push(...gateLines(seat, doc, need.skills));
  if (task) session.push(`Task: ${task}`);
  if (branch) session.push(`Branch: ${branch}`);
  // open seats stay up (the prod manager closes only to reset: its seat file says how); every other session asks the chief of staff to archive it when done
  if (!["orchestrator", "chief-of-staff", "planner", "prod-manager"].includes(seat)) session.push(`Last act: when your work is delivered, run \`room msg send --task ${task ?? "-"} --from ${doc.agents?.[0]?.id ?? seat} --to chief-of-staff --kind reply --status idle --next "close me <your session id>"\`.`);
  parts.push(session.join("\n"));
  if (typeof userWords === "string" && userWords.length) parts.push(`${OWNER_WORDS_LABEL}\n${userWords}`);
  if (typeof brief === "string" && brief.length) parts.push(`## Brief\n\n${brief}`);
  return `${parts.join("\n\n")}\n`;
}

/** The seat's gate in words, from the same JSON the check reads, so the prompt and the check cannot disagree. */
export function gateLines(seat, doc, skills) {
  const g = doc.gate ?? {};
  const me = doc.agents?.[0]?.id ?? seat;
  const lines = ["", "### Your gate", "", `\`room msg send\` REFUSES your handoff or report until all of this is on record. It is checked for every seat, on every platform. Your agent id is \`${me}\`.`];
  if (skills.length) lines.push(`- **Skills loaded and followed:** ${skills.join(", ")}. Load each one FIRST, before any other work: \`room skill load <name> --agent ${me}\` (it prints the skill and records the load).`);
  lines.push(`- **A real Ruflo task of yours** for the work: \`room ruflo task "<what>" --task <task id> --agent ${me}\` (or the Ruflo MCP tool task_create with tags ["<task id>"]). Its id is your \`--ruflo\`. A made-up id is refused.`);
  if (g.team) lines.push(`- **A team of at least ${g.team}, started through Ruflo:** \`room ruflo init\`, then for each teammate \`room ruflo agent <name> --type <type>\` and \`room ruflo task "<its part>" --task <task id>\` (or swarm_init, agent_spawn, task_create), run them at the same time, and give each a row on the board: \`room agent set --id <id> --seat ${seat} --parent ${me} --task <task id> --name "<its lens or part>" --activity "<doing what>"\`.`);
  if (g.mapReads) lines.push(`- **The code map:** at least ${g.mapReads} \`room read <path-or-question> --agent ${me}\`${g.impactReads ? `, and at least ${g.impactReads} \`room read --impact <file-or-symbol> --agent ${me}\` (what depends on what you touch)` : ""}.`);
  if (g.report) lines.push(`- **Your written report** under \`${g.report.dir}\`, named in \`--files\`, with every required section${g.report.minLinks ? ` and at least ${g.report.minLinks} sources` : ""}.`);
  const needs = { research: "the researcher's report", ideas: "the brainstorm report (ideas)", critique: "the brainstorm critique of your plan", plan: "the planner's plan on the task record", playbook: "your playbook for the task (`room playbook new <task id>`)" };
  if (g.needs?.length) lines.push(`- **First on the board for this task:** ${g.needs.map((n) => needs[n]).join("; ")}.`);
  lines.push(`- Check yourself any time: \`room gate check --task <task id> --from ${me} --ruflo <id>\`. The chief of staff audits the same proof every sweep (\`room audit\`).`);
  return lines;
}

// ---- sessionSpec

/**
 * Everything a launcher needs to start `seat`: { tier, model (the launcher's name for the tier), launcher, source_url, source_revision, outcome_branch (null when the
 * seat has none), title, prompt, append_system_prompt }. A seat whose outcome branch has {task} needs `task` and `slug`; the branch is
 * then room/<task>-<slug> (or room/fast-<task>-<slug>) and the prompt names it.
 */
export async function sessionSpec(seat, { task, slug, userWords, brief, fix, launcher } = {}, deps = {}) {
  const root = deps.root ?? ROOT;
  const config = deps.config ?? {};
  seatName(seat);
  if (task !== undefined && !(typeof task === "string" && TASK_ID.test(task))) throw new Error("room: task id must be letters, digits and dashes, such as t23");
  if (slug !== undefined && !(typeof slug === "string" && SLUG.test(slug))) throw new Error("room: slug must be lower-case letters, digits and dashes, such as be-api");
  const { value: doc, missing } = fillJson(await readSeatJson(root, seat), config, seat);
  if (missing.length) throw new Error(`room: ${notice(`${seat}.json`, [...new Set(missing)]).join("; ")}`);

  if (!MODELS.includes(doc.model)) throw new Error(`room: ${seat}.json model ${doc.model} is not one of ${MODELS.join(", ")}`);
  const launcherName = valueText(launcher) ?? valueText(config.launcher) ?? "manual";
  const model = valueText(lookup(config, `launchers.${launcherName}.models.${doc.model}`)) ?? doc.model;
  const sourceUrl = valueText(config.repoUrl);
  if (!sourceUrl) throw new Error("room: no repoUrl in the config");
  if (typeof doc.sourceRevision !== "string" || !doc.sourceRevision) throw new Error(`room: ${seat}.json has no sourceRevision`);

  let outcome = typeof doc.outcomeBranch === "string" && doc.outcomeBranch ? doc.outcomeBranch : null;
  let taskBranch;
  if (outcome?.includes("{task}")) {
    if (!task || !slug) throw new Error(`room: ${seat} needs --task and --slug for its branch`);
    outcome = taskBranch = outcome.replace("{task}", `${task}-${slug}`);
  }
  let source = doc.sourceRevision;
  if (source === TASK_SOURCE) {
    if (!taskBranch) throw new Error(`room: ${seat} starts on its task branch, but its outcomeBranch has no {task}`);
    source = taskBranch;
  }
  const append = await renderPrompt(seat, { task, userWords, brief, branch: taskBranch, fix }, { root, config });
  // The skill gate decides the seat from these opening words (scripts/room/lib/skills.mjs SEAT_OPENING) and a fix session from FIX_MARKER.
  const opening = task ? `You are the ${seat} seat, on task ${task}.` : `You are the ${seat} seat.`;
  const marker = fix === true ? ` ${FIX_MARKER}: also use ${FIX_SKILL}.` : "";
  const reading = task ? "Read the task's document and your messages on the board, then start." : "Read your open tasks and your messages on the board, then start.";
  return {
    tier: doc.model,
    model,
    launcher: launcherName,
    source_url: sourceUrl,
    source_revision: source,
    outcome_branch: outcome,
    title: task ? `Room: ${seat} ${task}` : `Room: ${seat}`,
    prompt: `${opening}${marker} ${reading}`,
    append_system_prompt: append,
  };
}

// ---- checkSeats

// A skill written in a seat's text: "the `X` skill", "`X`, `Y` and `Z` skills", or "Skill tool ... `X`".
const SKILL_NAME = "`([a-z0-9][a-z0-9-]*)`";
const SKILL_LIST = new RegExp(`${SKILL_NAME}((?:\\s*,\\s*(?:and\\s+|the\\s+)?${SKILL_NAME}|\\s+(?:and|or)\\s+(?:the\\s+)?${SKILL_NAME})*)\\s+skills?\\b`, "g");
const SKILL_TOOL = new RegExp(`Skill tool[^\`\\n.]{0,60}${SKILL_NAME}`, "g");

/** The names of the skills a seat's text names, as a Set. Slash commands (`/security-review`) and flags are not skills. */
export function skillMentions(text) {
  const found = new Set();
  for (const m of String(text).matchAll(SKILL_LIST)) for (const n of m[0].matchAll(/`([a-z0-9][a-z0-9-]*)`/g)) found.add(n[1]);
  for (const m of String(text).matchAll(SKILL_TOOL)) found.add(m[1]);
  return found;
}

/** True when the skill is installed: a folder in skills/ or a link in one of the link folders, or one a platform ships. */
async function skillInstalled(root, name) {
  return BUILT_IN_SKILLS.includes(name) || (await isDir(join(root, SKILLS_DIR, name))) || (await anyLinkDir(root, name));
}
async function anyLinkDir(root, name) {
  for (const dir of LINK_DIRS) if (await isDir(join(root, dir, name))) return true;
  return false;
}
const NOT_INSTALLED = `is not installed in ${SKILLS_DIR}/ or ${LINK_DIRS.map((d) => `${d}/`).join(" or ")}`;

/** The problems with one seat's JSON (already filled), in words. */
function seatJsonProblems(seat, doc, config, clis, agentOwners) {
  const problems = [];
  const say = (text) => problems.push(`${seat}: ${text}`);
  if (doc.seat !== seat) say(`"seat" must be "${seat}"`);

  const model = doc.model;
  if (!unfilled(model)) {
    if (REQUIRED_MODEL[seat] && model !== REQUIRED_MODEL[seat]) say(`tier must be ${REQUIRED_MODEL[seat]}`);
    else if (!MODELS.includes(model)) say(`tier ${model} is not one of ${MODELS.join(", ")}`);
    else if (model === "light" && doc.narrow !== true) say("tier light needs narrow: true");
  }
  if (typeof doc.narrow !== "boolean") say("narrow must be true or false");
  if (typeof doc.alwaysOn !== "boolean") say("alwaysOn must be true or false");

  for (const field of ["skills", "clis"]) {
    if (!Array.isArray(doc[field]) || !doc[field].every((n) => typeof n === "string" && NAME.test(n))) say(`${field} must be a list of names`);
  }
  for (const name of Array.isArray(doc.clis) ? doc.clis : []) {
    if (typeof name === "string" && !Object.hasOwn(clis, name)) say(`cli ${name} is not in ${CLIS_FILE}`);
  }
  // the skills the skill gate holds the seat to. The orchestrator is the user's own session and is never gated.
  if (doc.required !== undefined && (!Array.isArray(doc.required) || !doc.required.every((n) => typeof n === "string" && NAME.test(n)))) say("required must be a list of names");
  if (seat !== "orchestrator" && !(Array.isArray(doc.required) && doc.required.includes("caveman"))) say("required must include caveman");
  if (doc.requiredTools !== undefined && (!Array.isArray(doc.requiredTools) || !doc.requiredTools.every((n) => typeof n === "string" && TOOL_NAME.test(n)))) {
    say("requiredTools must be a list of tool names");
  }

  // the proof `room msg send` asks for before this seat may deliver (scripts/room/lib/gate.mjs)
  if (doc.gate !== undefined) {
    const g = doc.gate;
    if (!g || typeof g !== "object" || Array.isArray(g)) say("gate must be an object");
    else {
      for (const k of Object.keys(g)) if (!GATE_KEYS.includes(k)) say(`gate.${k} is not one of ${GATE_KEYS.join(", ")}`);
      for (const k of ["team", "mapReads", "impactReads"]) if (g[k] !== undefined && !(Number.isInteger(g[k]) && g[k] >= 0 && g[k] <= 12)) say(`gate.${k} must be a whole number from 0 to 12`);
      if (g.needs !== undefined && !(Array.isArray(g.needs) && g.needs.every((n) => GATE_NEEDS.includes(n)))) say(`gate.needs must be a list from ${GATE_NEEDS.join(", ")}`);
      if (g.report !== undefined && !(g.report && typeof g.report.dir === "string" && g.report.dir.endsWith("/"))) say("gate.report needs a dir that ends with /");
      if (Number(g.team ?? 0) > 0 && (!Array.isArray(doc.agents) || doc.agents.length < 2)) say("a seat with gate.team lists its team's agents");
    }
  }

  const branch = doc.outcomeBranch;
  const allowed = [null, ...TASK_BRANCHES, valueText(config.workBranch), valueText(config.deployBranch)].filter((b) => b !== undefined);
  if (!unfilled(branch) && !allowed.includes(branch)) say("outcomeBranch must be null, room/{task}, room/fast-{task}, the work branch or the deploy branch");
  const sources = [valueText(config.workBranch), valueText(config.deployBranch)].filter((b) => b !== undefined);
  const source = doc.sourceRevision;
  if (!unfilled(source)) {
    const hasOutcome = typeof branch === "string" && branch !== "" && !unfilled(branch);
    if (source === TASK_SOURCE) {
      if (branch !== TASK_SOURCE) say("sourceRevision room/{task} needs outcomeBranch room/{task}");
    } else if (!sources.includes(source)) say("sourceRevision must be the work branch, the deploy branch or room/{task}");
    else if (hasOutcome && source === valueText(config.deployBranch) && source !== valueText(config.workBranch)) {
      say("sourceRevision must not be the deploy branch when the seat has an outcome branch (a session on the deploy branch can push to it by mistake)");
    }
  }

  if (!Array.isArray(doc.agents) || !doc.agents.length) {
    say("agents must list at least the seat's own agent");
    return problems;
  }
  for (const agent of doc.agents) {
    if (!agent || typeof agent !== "object" || typeof agent.id !== "string" || !agent.id || typeof agent.name !== "string" || !agent.name) {
      say("every agent needs an id and a name");
      continue;
    }
    if (agentOwners.has(agent.id)) say(`agent id ${agent.id} is also used by ${agentOwners.get(agent.id)}`);
    else agentOwners.set(agent.id, seat);
    if (unfilled(agent.model)) continue;
    if (!MODELS.includes(agent.model)) say(`agent ${agent.id} tier ${agent.model} is not one of ${MODELS.join(", ")}`);
    else if (agent.model === "light" && agent.narrow !== true && doc.narrow !== true) say(`light agent ${agent.id} needs narrow: true`);
  }
  return problems;
}

/** Everything wrong with the room's seats, one line each. An empty list means every seat is fine. */
export async function checkSeats(deps = {}) {
  const root = deps.root ?? ROOT;
  const config = deps.config ?? {};
  const problems = [];

  const rules = await readIfThere(join(root, ROOM, "rules.md"));
  if (rules === null) problems.push(`rules.md: no ${ROOM}/rules.md`);
  else problems.push(...notice("rules.md", fill(rules, config, SEATS[0]).missing)); // {{seat}} is always filled, with each seat's name

  let clis = {};
  const clisText = await readIfThere(join(root, CLIS_FILE));
  if (clisText === null) problems.push(`clis.json: no ${CLIS_FILE}`);
  else {
    try {
      clis = JSON.parse(clisText);
      for (const [name, cli] of Object.entries(clis)) {
        if (!cli || typeof cli.install !== "string" || !cli.install.trim() || typeof cli.check !== "string" || !cli.check.trim()) {
          problems.push(`clis.json: ${name} needs an install and a check command`);
        }
      }
    } catch (e) {
      problems.push(`clis.json: not valid JSON (${firstLine(e)})`);
      clis = {};
    }
  }

  let files = [];
  try {
    files = await readdir(join(root, SEATS_DIR));
  } catch {
    problems.push(`no ${SEATS_DIR}/`);
  }
  for (const extra of [...new Set(files.map((f) => f.replace(/\.(json|md)$/, "")))].filter((s) => !SEATS.includes(s)).sort()) {
    problems.push(`${extra}: not one of the room's seats`);
  }

  const agentOwners = new Map();
  const modelsUsed = new Set();
  for (const seat of SEATS) {
    const jsonText = await readIfThere(join(root, SEATS_DIR, `${seat}.json`));
    const md = await readIfThere(join(root, SEATS_DIR, `${seat}.md`));
    if (jsonText === null) problems.push(`${seat}: no ${SEATS_DIR}/${seat}.json`);
    if (md === null) problems.push(`${seat}: no ${SEATS_DIR}/${seat}.md`);

    if (jsonText !== null) {
      let parsed = null;
      try {
        parsed = JSON.parse(jsonText);
      } catch (e) {
        problems.push(`${seat}: ${seat}.json is not valid JSON (${firstLine(e)})`);
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const { value: doc, missing } = fillJson(parsed, config, seat);
        problems.push(...notice(`${seat}.json`, [...new Set(missing)]));
        problems.push(...seatJsonProblems(seat, doc, config, clis, agentOwners));
        for (const m of [doc.model, ...(Array.isArray(doc.agents) ? doc.agents.map((a) => a?.model) : [])]) if (typeof m === "string") modelsUsed.add(m);
        for (const name of Array.isArray(doc.skills) ? doc.skills : []) {
          if (typeof name === "string" && NAME.test(name) && !(await isDir(join(root, SKILLS_DIR, name)))) {
            problems.push(`${seat}: skill ${name} is not in ${SKILLS_DIR}/`);
          }
        }
        for (const name of Array.isArray(doc.required) ? doc.required : []) {
          if (typeof name === "string" && NAME.test(name) && !(await skillInstalled(root, name))) problems.push(`${seat}: skill ${name} ${NOT_INSTALLED}`);
        }
      } else if (parsed !== null) {
        problems.push(`${seat}: ${seat}.json must be an object`);
      }
    }

    if (md !== null) {
      if (!/^## Never\b/m.test(md)) problems.push(`${seat}: no ## Never section`);
      problems.push(...notice(`${seat}.md`, fill(md, config, seat).missing));
      for (const name of [...skillMentions(md)].sort()) {
        if (!(await skillInstalled(root, name))) problems.push(`${seat}: skill ${name} (named in ${seat}.md) ${NOT_INSTALLED}`);
      }
    }
  }
  // The skills the skill gate asks for (scripts/room/hooks/skill-gate.mjs) must exist, or a seat would be blocked for a skill it cannot load.
  for (const name of [...EDIT_SKILLS, FIX_SKILL, UI_SKILL]) {
    if (!(await skillInstalled(root, name))) problems.push(`skill gate: skill ${name} ${NOT_INSTALLED}`);
  }
  // A skill the spawned seats use is a committed link in each link folder, so it loads from the first second.
  const { shared } = await skillSets(root);
  for (const name of shared) {
    // A skill loads under its folder's name (the link's name), so the folder name and the name in SKILL.md must agree.
    const skillMd = await readIfThere(join(root, SKILLS_DIR, name, "SKILL.md"));
    const declared = skillMd?.match(/^name:\s*["']?([^"'\n]+?)["']?\s*$/m)?.[1];
    if (skillMd === null) problems.push(`skill ${name} has no SKILL.md`);
    else if (declared !== name) problems.push(`skill ${name}: SKILL.md says name ${declared ?? "nothing"}, but the skill loads as ${name}`);
    for (const dir of LINK_DIRS) {
      const target = linkTarget(dir, name);
      const info = await lstat(join(root, dir, name)).catch(() => null);
      if (!info) problems.push(`skill ${name} is not linked in ${dir}/ (run: node scripts/room/seat.mjs link-skills)`);
      else if (!info.isSymbolicLink()) problems.push(`skill ${name}: ${dir}/${name} is a folder, not the room's link`);
      else {
        const actual = await readlink(join(root, dir, name));
        if (actual !== target) problems.push(`skill ${name}: ${dir}/${name} points at ${actual}, not ${target}`);
      }
    }
  }
  // Every tier a seat uses must be mapped for the default launcher, unless that launcher maps none (manual launchers name no model).
  const launcherName = valueText(config.launcher);
  const mapped = lookup(config, `launchers.${launcherName}.models`);
  if (launcherName && mapped && typeof mapped === "object" && Object.keys(mapped).length) {
    for (const tier of MODELS) {
      if (tier !== "human" && modelsUsed.has(tier) && !valueText(mapped[tier])) problems.push(`launchers.${launcherName}.models: no model for tier ${tier}`);
    }
  }
  return problems;
}

// ---- activate

const names = (list) => (Array.isArray(list) ? list : []).filter((n) => typeof n === "string" && NAME.test(n));

/** The seat's skill, required-skill and CLI names (activate needs nothing else from its JSON, so no config). */
async function readSeat(root, seat) {
  const doc = await readSeatJson(root, seat);
  return { skills: names(doc.skills), required: names(doc.required), clis: names(doc.clis) };
}

/**
 * The room skills (folders in skills/) that are linked for every session, and the ones that are not:
 *   shared  every skill a seat other than the orchestrator names in `skills` or `required`, plus the ones the skill gate asks for;
 *   solo    the skills only the orchestrator names. Their descriptions tell any session to use them (task-observer asks to run before the
 *           first tool call of every session), so they are linked only when the orchestrator is activated, and the link is git-ignored.
 * Seat files that are missing or broken are skipped here (the check reports them).
 */
async function skillSets(root) {
  const shared = new Set([...EDIT_SKILLS, FIX_SKILL]);
  const orchestrator = new Set();
  for (const seat of SEATS) {
    let doc;
    try {
      doc = await readSeatJson(root, seat);
    } catch {
      continue;
    }
    for (const name of [...names(doc.skills), ...names(doc.required)]) (seat === "orchestrator" ? orchestrator : shared).add(name);
  }
  const inRoom = async (set) => {
    const found = [];
    for (const name of [...set].sort()) if (await isDir(join(root, SKILLS_DIR, name))) found.push(name);
    return found;
  };
  const sharedFound = await inRoom(shared);
  return { shared: sharedFound, solo: (await inRoom(orchestrator)).filter((n) => !sharedFound.includes(n)) };
}

/** Make <dir>/<name> a relative link to skills/<name>, in each link folder. A wrong link is replaced; a real file or folder is never touched. */
async function ensureLink(root, name) {
  const made = [];
  for (const dir of LINK_DIRS) {
    const linkDir = join(root, dir);
    await mkdir(linkDir, { recursive: true });
    const link = join(linkDir, name);
    const target = linkTarget(dir, name);
    let current = null;
    try {
      current = await lstat(link);
    } catch (e) {
      if (e?.code !== "ENOENT") throw e;
    }
    if (current && !current.isSymbolicLink()) throw new Error(`room: ${dir}/${name} is not a link; not touching it`);
    if (current && (await readlink(link)) !== target) {
      await unlink(link);
      current = null;
    }
    if (!current) await symlink(target, link, "dir");
    made.push(`${dir}/${name}`);
  }
  return made;
}

/** Link every skill the spawned seats use (and the gate's). These are the links the repo commits. Returns the linked paths, sorted. */
export async function linkSharedSkills(root = ROOT) {
  const links = [];
  for (const name of (await skillSets(root)).shared) links.push(...(await ensureLink(root, name)));
  return links;
}

/**
 * Set this checkout up for `seat`: make sure its skills are linked as <link folder>/<name> → skills/<name> (its `skills`, then
 * its `required` that are room skills), take away the orchestrator's own links when this is not the
 * orchestrator, and install each of its CLIs whose check fails. Returns { skills: linked paths, installs: install commands run,
 * installed: CLI names installed now, failed: CLI names still failing their check after the install }. A real file or folder with a
 * skill's name is never touched. The links every spawned seat shares are committed, so they are already there from the first second.
 */
export async function activate(seat, deps) {
  const root = deps.root ?? ROOT;
  seatName(seat);
  const { skills: listed, required, clis: wantedClis } = await readSeat(root, seat);
  const wanted = [];
  for (const name of listed) {
    if (!(await isDir(join(root, SKILLS_DIR, name)))) throw new Error(`room: skill ${name} is not in ${SKILLS_DIR}/`);
    if (!wanted.includes(name)) wanted.push(name);
  }
  for (const name of required) if (!wanted.includes(name) && (await isDir(join(root, SKILLS_DIR, name)))) wanted.push(name);

  // Links that must go: the orchestrator's own skills when another seat is activated. Only links into the room's skills folder; anything
  // else is left alone.
  const { solo } = await skillSets(root);
  for (const dir of LINK_DIRS) {
    const linkDir = join(root, dir);
    await mkdir(linkDir, { recursive: true });
    for (const entry of await readdir(linkDir, { withFileTypes: true })) {
      if (!entry.isSymbolicLink()) continue;
      const stale = solo.includes(entry.name) && !wanted.includes(entry.name);
      if (stale && (await readlink(join(linkDir, entry.name))) === linkTarget(dir, entry.name)) await unlink(join(linkDir, entry.name));
    }
  }

  const skills = [];
  for (const name of wanted) skills.push(...(await ensureLink(root, name)));

  const installs = [];
  const installed = [];
  const failed = [];
  if (wantedClis.length) {
    const clis = JSON.parse((await readIfThere(join(root, CLIS_FILE))) ?? "{}");
    for (const name of wantedClis) {
      const cli = clis[name];
      if (!cli) throw new Error(`room: cli ${name} is not in ${CLIS_FILE}`);
      if ((await deps.sh(cli.check)) === 0) continue;
      installs.push(cli.install);
      const code = await deps.sh(cli.install);
      if (code === 0 && (await deps.sh(cli.check)) === 0) installed.push(name);
      else failed.push(name);
    }
  }
  return { skills, installs, installed, failed };
}

/**
 * Copy scripts/room/hooks/pre-push into this checkout's hooks folder, mode 755. The folder is the one git names (`git rev-parse --git-path
 * hooks`: in a worktree .git is a file). Stops when core.hooksPath is set, because git would then never read the file.
 * `git(args)` resolves stdout and rejects on a non-zero exit. Returns the installed path.
 */
export async function installPrePushGuard(root, git) {
  const src = join(root, "scripts/room/hooks/pre-push");
  if ((await readIfThere(src)) === null) throw new Error("room: scripts/room/hooks/pre-push is missing; the pre-push guard was not installed");
  const configured = await git(["config", "--get", "core.hooksPath"]).catch(() => "");
  if (configured.trim()) throw new Error(`room: core.hooksPath is set (${configured.trim()}), so git would not read the pre-push guard; unset it with 'git config --unset core.hooksPath'`);
  const named = (await git(["rev-parse", "--git-path", "hooks"])).trim();
  if (!named) throw new Error("room: git did not name a hooks folder; the pre-push guard was not installed");
  const dir = isAbsolute(named) ? named : join(root, named);
  const dest = join(dir, "pre-push");
  await mkdir(dir, { recursive: true });
  await copyFile(src, dest);
  await chmod(dest, 0o755);
  return dest;
}

/** Run one command with bash in `cwd`; resolve its exit code. Its output goes to the activate log only. */
function shellIn(cwd) {
  return (command) =>
    new Promise((resolve) => {
      execFile("bash", ["-c", command], { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 }, async (error, stdout, stderr) => {
        const code = error ? (Number.isInteger(error.code) ? error.code : 1) : 0;
        await appendFile(ACTIVATE_LOG, `$ ${command}\n${stdout}${stderr}[exit ${code}]\n\n`).catch(() => {});
        resolve(code);
      });
    });
}

// ---- the task branch

/**
 * Make `branch` on origin from origin/<deploy> unless origin already has it. `git(args)` runs git in the repo and resolves its stdout.
 * Returns "created" or "exists". The deploy branch is the base, so the new branch starts from the live code and is never the deploy branch.
 */
export async function createTaskBranch(branch, deploy, git) {
  if (!deploy || branch === deploy) throw new Error("room: the task branch cannot be the deploy branch");
  const have = await git(["ls-remote", "--heads", "origin", `refs/heads/${branch}`]);
  if (have.trim()) return "exists";
  await git(["fetch", "origin", deploy]);
  await git(["push", "origin", `origin/${deploy}:refs/heads/${branch}`]);
  return "created";
}

/** `git` in `cwd` as `(args) → stdout`. */
function gitRunner(cwd) {
  return (args) =>
    new Promise((resolve, reject) => {
      execFile("git", args, { cwd, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        reject(new Error(`git ${args[0]} failed (${firstLine(stderr) || firstLine(stdout) || error.message})`));
      });
    });
}

// ---- the command line

const BOOL_FLAGS = ["--create-branch", "--fix"];
const VALUE_FLAGS = ["--task", "--slug", "--user-words", "--user-words-file", "--brief", "--brief-file", "--prompt-out", "--launcher", "--config"];
/** The flags each command takes. */
const COMMAND_FLAGS = {
  prompt: ["task", "user-words", "user-words-file", "brief", "brief-file", "fix", "config"],
  session: ["task", "slug", "create-branch", "fix", "user-words", "user-words-file", "brief", "brief-file", "prompt-out", "launcher", "config"],
  check: ["config"],
  activate: ["config"],
  "link-skills": [],
};

/** { command, seat, flags } for a good command line, or null. */
function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!Object.hasOwn(COMMAND_FLAGS, command)) return null;
  const words = [];
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = String(rest[i]).replace(/^--user-words(-file)?$/, "--user-words$1"); // --user-words is the same flag, under the name the user would guess
    if (BOOL_FLAGS.includes(a)) {
      if (a.slice(2) in flags) return null;
      flags[a.slice(2)] = true;
    } else if (VALUE_FLAGS.includes(a)) {
      if (i + 1 >= rest.length || a.slice(2) in flags) return null;
      flags[a.slice(2)] = String(rest[++i]);
    } else if (a.startsWith("--")) {
      return null;
    } else {
      words.push(a);
    }
  }
  if (flags["user-words"] !== undefined && flags["user-words-file"] !== undefined) return null;
  if (flags.brief !== undefined && flags["brief-file"] !== undefined) return null;
  if (Object.keys(flags).some((f) => !COMMAND_FLAGS[command].includes(f))) return null;
  if (command === "check" || command === "link-skills") return words.length ? null : { command, flags };
  if (words.length !== 1) return null;
  return { command, seat: words[0], flags };
}

export async function run(argv, deps) {
  const args = parseArgs(argv);
  if (!args) {
    deps.err(USAGE);
    return 2;
  }
  const root = deps.root ?? ROOT;
  try {
    if (args.command === "link-skills") {
      for (const link of await linkSharedSkills(root)) deps.out(`room: linked ${link}`);
      return 0;
    }
    if (args.command === "activate") {
      const { skills, installed, failed } = await activate(args.seat, { root, sh: deps.sh });
      for (const link of skills) deps.out(`room: linked ${link}`);
      for (const name of (await readSeat(root, args.seat)).clis) {
        if (failed.includes(name)) deps.err(`room: ${name} failed; see ${ACTIVATE_LOG}`);
        else deps.out(installed.includes(name) ? `room: installed ${name}` : `room: ${name} ready`);
      }
      let guard = 0;
      try {
        await installPrePushGuard(root, deps.git);
        deps.out("room: pre-push guard installed");
      } catch (e) {
        deps.err(firstLine(e));
        guard = 1;
      }
      return failed.length || guard ? 1 : 0;
    }

    const config = await deps.loadConfig(args.flags.config ?? join(root, "room.config.json"));
    if (args.command === "check") {
      const problems = await checkSeats({ root, config });
      if (problems.length) {
        for (const p of problems) deps.err(p);
        return 1;
      }
      deps.out(`${SEATS.length} seats ok`);
      return 0;
    }

    const userWords = args.flags["user-words-file"] !== undefined ? await deps.readText(args.flags["user-words-file"]) : args.flags["user-words"];
    const brief = args.flags["brief-file"] !== undefined ? await deps.readText(args.flags["brief-file"]) : args.flags.brief;
    if (args.command === "session") {
      if (args.flags["create-branch"]) {
        const spec = await sessionSpec(args.seat, { task: args.flags.task, slug: args.flags.slug, launcher: args.flags.launcher }, { root, config });
        if (!spec.outcome_branch) throw new Error(`room: ${args.seat} has no task branch to create`);
        const deploy = valueText(config.deployBranch);
        const state = await createTaskBranch(spec.outcome_branch, deploy, deps.git);
        deps.err(`room: task branch ${spec.outcome_branch} ${state === "created" ? `created on origin from ${deploy}` : "already on origin"}`);
      }
      const { append_system_prompt: text, ...spec } = await sessionSpec(
        args.seat,
        { task: args.flags.task, slug: args.flags.slug, userWords, brief, fix: args.flags.fix === true, launcher: args.flags.launcher },
        { root, config },
      );
      const file = args.flags["prompt-out"] ?? join(TMP_DIR, `room-prompt-${args.seat}-${args.flags.task ?? "core"}.md`);
      await deps.writeText(file, text);
      deps.out(JSON.stringify({ ...spec, append_system_prompt_file: file }, null, 2));
      return 0;
    }
    deps.out(await renderPrompt(args.seat, { task: args.flags.task, userWords, brief, fix: args.flags.fix === true }, { root, config }));
    return 0;
  } catch (e) {
    const message = firstLine(e);
    deps.err(message.startsWith("room:") ? message : `room: ${message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const write = (stream) => (t) => stream.write(t.endsWith("\n") ? t : `${t}\n`);
  process.exitCode = await run(process.argv.slice(2), {
    root: ROOT,
    loadConfig,
    readText: (path) => readFile(path, "utf8"),
    writeText: (path, text) => writeFile(path, text),
    sh: shellIn(ROOT),
    git: gitRunner(ROOT),
    out: write(process.stdout),
    err: write(process.stderr),
  });
}
