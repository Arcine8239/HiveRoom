// node --test scripts/room/seat.test.mjs
import { strict as assert } from "node:assert";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { jsonl, userLine } from "./fixtures/transcript-builder.mjs";
import { readTranscript } from "./lib/skills.mjs";
import { SEATS, activate, checkSeats, createTaskBranch, installPrePushGuard, linkSharedSkills, loadConfig, renderPrompt, run, sessionSpec, skillMentions } from "./seat.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

// A made-up project: nothing here is the real room's.
function testConfig() {
  const models = Object.fromEntries(SEATS.map((s) => [s, { lead: "standard" }]));
  models.orchestrator = { lead: "deep" };
  models.planner = { lead: "deep" };
  models["prod-backend"] = { lead: "standard", scout: "light" };
  return {
    project: "Test Project",
    boardUrl: "https://example.test/board",
    repoUrl: "https://example.test/repo",
    deployBranch: "main",
    workBranch: "work",
    sessionCap: 8,
    launcher: "alpha",
    launchers: {
      alpha: { models: { deep: "alpha-big", standard: "alpha-mid", light: "alpha-small" } },
      beta: { models: { deep: "beta-1", standard: "beta-2", light: "beta-3" } },
      manual: { models: {} },
    },
    protected: { resources: ["db"], seatsAllowed: ["prod-backend", "integrator"] },
    areas: { "prod-frontend": ["apps/web", "packages/ui"] },
    models,
  };
}

const REAL_HOOK = join(ROOT, "scripts/room/hooks/pre-push");

const CLIS = {
  ponytail: { install: "install-ponytail", check: "check-ponytail" },
  rtk: { install: "install-rtk", check: "check-rtk" },
  ctx7: { install: "install-ctx7", check: "check-ctx7" },
};
const SKILLS = ["caveman", "ui-ux-pro-max", "find-skills", "test-driven-development", "systematic-debugging", "writing-plans"];

/** The seat file for `seat` in the test room. */
function seatJson(seat) {
  const doc = {
    seat,
    model: `{{models.${seat}.lead}}`,
    narrow: false,
    alwaysOn: false,
    skills: [],
    clis: [],
    outcomeBranch: null,
    sourceRevision: "{{workBranch}}",
    agents: [{ id: `${seat}-1`, name: `${seat} lead`, model: `{{models.${seat}.lead}}` }],
  };
  if (seat === "orchestrator") doc.skills = ["find-skills"]; // its own skill: no other seat uses it
  else {
    doc.skills = ["caveman"];
    doc.required = ["caveman"];
  }
  if (seat === "planner") {
    doc.skills = ["caveman", "writing-plans"];
    doc.required = ["caveman", "writing-plans"];
    doc.requiredTools = ["mcp__claude-flow__swarm_init", "mcp__claude-flow__task_create"];
  }
  if (seat === "prod-backend") {
    doc.required = ["caveman", "test-driven-development"];
    doc.skills = ["test-driven-development", "caveman"];
    doc.clis = ["ponytail", "rtk", "ctx7"];
    doc.outcomeBranch = "room/{task}";
    doc.sourceRevision = "room/{task}";
    doc.agents = [
      { id: "be1", name: "Backend lead", model: "{{models.prod-backend.lead}}" },
      { id: "be3", name: "Backend scout", model: "{{models.prod-backend.scout}}", narrow: true },
    ];
  }
  if (seat === "prod-frontend") {
    doc.skills = ["ui-ux-pro-max", "caveman"];
    doc.required = ["caveman", "test-driven-development", "impeccable"];
  }
  if (seat === "integrator") doc.outcomeBranch = "{{workBranch}}";
  if (seat === "efficiency") doc.outcomeBranch = "room/fast-{task}";
  return doc;
}

const seatMd = (seat) => `# Seat: ${seat}\n\nThe ${seat} job. Board: {{boardUrl}}.\n\n## Never\n\n- Build.\n`;

/** A throwaway repo root holding a complete, valid test room. */
async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), "room-seat-"));
  const room = join(root, ".room");
  await mkdir(join(room, "seats"), { recursive: true });
  await mkdir(join(root, ".claude/skills/impeccable"), { recursive: true });
  await writeFile(join(root, ".claude/skills/impeccable/SKILL.md"), "global skill\n");
  await writeFile(join(room, "rules.md"), "# Room rules\n\nYou are {{seat}} in {{project}}. Board: {{boardUrl}}. Cap {{sessionCap}}.\n");
  await writeFile(join(room, "clis.json"), JSON.stringify(CLIS, null, 2));
  for (const name of SKILLS) {
    await mkdir(join(root, "skills", name), { recursive: true });
    await writeFile(join(root, "skills", name, "SKILL.md"), `---\nname: ${name}\n---\n`);
  }
  await mkdir(join(root, "scripts/room/hooks"), { recursive: true });
  await copyFile(REAL_HOOK, join(root, "scripts/room/hooks/pre-push"));
  for (const seat of SEATS) {
    await writeFile(join(room, "seats", `${seat}.json`), JSON.stringify(seatJson(seat), null, 2));
    await writeFile(join(room, "seats", `${seat}.md`), seatMd(seat));
  }
  await linkSharedSkills(root); // the committed links in a real repo
  return root;
}

async function withRoot(fn) {
  const root = await makeRoot();
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const seatPath = (root, seat, ext) => join(root, ".room/seats", `${seat}.${ext}`);
async function editJson(root, seat, change) {
  const doc = JSON.parse(await readFile(seatPath(root, seat, "json"), "utf8"));
  change(doc);
  await writeFile(seatPath(root, seat, "json"), JSON.stringify(doc));
}

// ---- the seat list

test("the room has the thirteen seats", () => {
  assert.deepEqual(SEATS, [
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
  ]);
});

// ---- checkSeats

test("checkSeats finds nothing wrong in a complete room", async () => {
  await withRoot(async (root) => {
    assert.deepEqual(await checkSeats({ root, config: testConfig() }), []);
  });
});

test("checkSeats: a light agent needs narrow: true", async () => {
  await withRoot(async (root) => {
    await editJson(root, "prod-backend", (doc) => delete doc.agents[1].narrow);
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("prod-backend: light agent be3 needs narrow: true"), problems.join("\n"));
  });
});

test("checkSeats: a light agent is fine in a seat that is narrow as a whole", async () => {
  await withRoot(async (root) => {
    await editJson(root, "prod-backend", (doc) => {
      delete doc.agents[1].narrow;
      doc.narrow = true;
    });
    assert.deepEqual(await checkSeats({ root, config: testConfig() }), []);
  });
});

test("checkSeats: a seat that runs on the light tier must be narrow", async () => {
  await withRoot(async (root) => {
    const config = testConfig();
    config.models.archivist.lead = "light";
    const problems = await checkSeats({ root, config });
    assert.ok(problems.includes("archivist: tier light needs narrow: true"), problems.join("\n"));
    assert.ok(problems.includes("archivist: light agent archivist-1 needs narrow: true"), problems.join("\n"));
  });
});

test("checkSeats: the orchestrator and the planner run on the deep tier", async () => {
  await withRoot(async (root) => {
    const config = testConfig();
    config.models.orchestrator.lead = "standard";
    config.models.planner.lead = "standard";
    const problems = await checkSeats({ root, config });
    assert.ok(problems.includes("orchestrator: tier must be deep"), problems.join("\n"));
    assert.ok(problems.includes("planner: tier must be deep"), problems.join("\n"));
  });
});

test("checkSeats: a tier must be a known one", async () => {
  await withRoot(async (root) => {
    const config = testConfig();
    config.models.researcher.lead = "gpt-9";
    const problems = await checkSeats({ root, config });
    assert.ok(problems.includes("researcher: tier gpt-9 is not one of deep, standard, light, human"), problems.join("\n"));
  });
});

test("checkSeats reports a seat file with no ## Never section", async () => {
  await withRoot(async (root) => {
    await writeFile(seatPath(root, "researcher", "md"), "# Seat: researcher\n\nResearch things.\n\n## Tools\n\n- search\n");
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("researcher: no ## Never section"), problems.join("\n"));
  });
});

test("checkSeats reports a missing seat file", async () => {
  await withRoot(async (root) => {
    await rm(seatPath(root, "verification", "md"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("verification: no .room/seats/verification.md"), problems.join("\n"));
  });
});

test("checkSeats reports a placeholder with no config value, in seat files and in the rules", async () => {
  await withRoot(async (root) => {
    await writeFile(seatPath(root, "integrator", "md"), seatMd("integrator") + "\nWatch {{deployWorkflow}} and {{areas.prod-backend}}.\n");
    await writeFile(join(root, ".room/rules.md"), "Rules for {{project}}: {{timeZone}}.\n");
    const config = testConfig();
    config.timeZone = ""; // empty counts as no value
    const problems = await checkSeats({ root, config });
    assert.ok(problems.includes("integrator.md: {{deployWorkflow}} has no value in the config"), problems.join("\n"));
    assert.ok(problems.includes("integrator.md: {{areas.prod-backend}} has no value in the config"), problems.join("\n"));
    assert.ok(problems.includes("rules.md: {{timeZone}} has no value in the config"), problems.join("\n"));
  });
});

test("checkSeats reports a placeholder with no config value in a seat's JSON", async () => {
  await withRoot(async (root) => {
    const config = testConfig();
    delete config.models.planner;
    const problems = await checkSeats({ root, config });
    assert.ok(problems.includes("planner.json: {{models.planner.lead}} has no value in the config"), problems.join("\n"));
    assert.ok(!problems.some((p) => p.startsWith("planner: model")), "an unfilled model is reported once, as a placeholder");
  });
});

test("checkSeats reports a listed skill that is not vendored", async () => {
  await withRoot(async (root) => {
    await editJson(root, "prod-frontend", (doc) => doc.skills.push("security-guidance"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("prod-frontend: skill security-guidance is not in skills/"), problems.join("\n"));
  });
});

test("checkSeats reports a listed CLI that clis.json does not have", async () => {
  await withRoot(async (root) => {
    await editJson(root, "efficiency", (doc) => doc.clis.push("serena"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("efficiency: cli serena is not in .room/clis.json"), problems.join("\n"));
  });
});

test("checkSeats: the outcome branch is null, a room/ pattern, the work branch or the deploy branch", async () => {
  await withRoot(async (root) => {
    await editJson(root, "planner", (doc) => (doc.outcomeBranch = "{{workBranch}}"));
    await editJson(root, "efficiency", (doc) => (doc.outcomeBranch = "room/fast-{task}"));
    assert.deepEqual(await checkSeats({ root, config: testConfig() }), []);
    await editJson(root, "planner", (doc) => (doc.outcomeBranch = "feature/x"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(
      problems.includes("planner: outcomeBranch must be null, room/{task}, room/fast-{task}, the work branch or the deploy branch"),
      problems.join("\n"),
    );
  });
});

test("checkSeats: the seat field matches the file, and agent ids are unique across the room", async () => {
  await withRoot(async (root) => {
    await editJson(root, "archivist", (doc) => {
      doc.seat = "librarian";
      doc.agents[0].id = "be1";
    });
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes('archivist: "seat" must be "archivist"'), problems.join("\n"));
    // Seats are checked in room order, so the later seat is the one told.
    assert.ok(problems.includes("prod-backend: agent id be1 is also used by archivist"), problems.join("\n"));
  });
});

test("checkSeats: every tier the room uses has a model for the default launcher (a launcher with no models is left alone)", async () => {
  await withRoot(async (root) => {
    const config = testConfig();
    delete config.launchers.alpha.models.deep;
    config.launchers.alpha.models.standard = "";
    const problems = await checkSeats({ root, config });
    assert.ok(problems.includes("launchers.alpha.models: no model for tier deep"), problems.join("\n"));
    assert.ok(problems.includes("launchers.alpha.models: no model for tier standard"), problems.join("\n"));
    config.launcher = "manual";
    assert.deepEqual(await checkSeats({ root, config }), []);
  });
});

test("checkSeats: sourceRevision is the work branch or the deploy branch", async () => {
  await withRoot(async (root) => {
    await editJson(root, "planner", (doc) => (doc.sourceRevision = "feature/x"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("planner: sourceRevision must be the work branch, the deploy branch or room/{task}"), problems.join("\n"));
  });
});

test("checkSeats: a seat with an outcome branch may not start on the deploy branch", async () => {
  await withRoot(async (root) => {
    await editJson(root, "prod-backend", (doc) => (doc.sourceRevision = "{{deployBranch}}"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.some((p) => p.startsWith("prod-backend: sourceRevision must not be the deploy branch")), problems.join("\n"));
    await editJson(root, "prod-backend", (doc) => (doc.sourceRevision = "room/{task}"));
    assert.deepEqual(await checkSeats({ root, config: testConfig() }), [], "the task branch is the allowed source");
    await editJson(root, "planner", (doc) => (doc.sourceRevision = "room/{task}"));
    assert.ok((await checkSeats({ root, config: testConfig() })).includes("planner: sourceRevision room/{task} needs outcomeBranch room/{task}"));
    await editJson(root, "planner", (doc) => (doc.sourceRevision = "{{deployBranch}}")); // no outcome branch: reading the deploy branch is harmless
    assert.deepEqual(await checkSeats({ root, config: testConfig() }), []);
  });
});

test("checkSeats reports a seat file for a seat the room does not have", async () => {
  await withRoot(async (root) => {
    await writeFile(seatPath(root, "janitor", "md"), "# Seat: janitor\n\n## Never\n\n- x\n");
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("janitor: not one of the room's seats"), problems.join("\n"));
  });
});

// ---- the skill lint (t69)

test("skillMentions finds a skill written as 'the `X` skill', in a list, or after 'Skill tool'", () => {
  const text = [
    "Run the `council` skill: its four members.",
    "Write it with the Superpowers `writing-plans` skill. It holds:",
    "using `/security-review` and the `trailofbits-differential-review`, `trailofbits-sharp-edges` and `security-audit` skills. Invoke each with the Skill tool.",
    "(the `swarm-orchestration` and `sparc-methodology` skills)",
    "Invoke the Skill tool with `impeccable` on every screen.",
    "Use `find-skills` only to list candidates; run `node scripts/room/map-read.mjs`; the `--spend` flag; a skill is a folder.",
    "The `verification-quality` skill's checks.",
  ].join("\n");
  assert.deepEqual(
    [...skillMentions(text)].sort(),
    ["council", "impeccable", "security-audit", "sparc-methodology", "swarm-orchestration", "trailofbits-differential-review", "trailofbits-sharp-edges", "verification-quality", "writing-plans"],
  );
  assert.deepEqual([...skillMentions("no skills named here, only a `thing` and `other-thing`.")], []);
});

test("checkSeats: every seat but the orchestrator must require caveman", async () => {
  await withRoot(async (root) => {
    await editJson(root, "researcher", (doc) => (doc.required = ["test-driven-development"]));
    await editJson(root, "archivist", (doc) => delete doc.required);
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("researcher: required must include caveman"), problems.join("\n"));
    assert.ok(problems.includes("archivist: required must include caveman"), problems.join("\n"));
    assert.ok(!problems.some((p) => p.startsWith("orchestrator:")), "the orchestrator has no required list");
  });
});

test("checkSeats: a required skill must be installed, in the room's folder or in a link folder", async () => {
  await withRoot(async (root) => {
    await editJson(root, "researcher", (doc) => (doc.required = ["caveman", "impeccable", "no-such-skill"]));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("researcher: skill no-such-skill is not installed in skills/ or .claude/skills/ or .agents/skills/"), problems.join("\n"));
    assert.ok(!problems.some((p) => p.includes("impeccable")), "impeccable is installed in .claude/skills");
  });
});

test("checkSeats: required and requiredTools must be lists of names", async () => {
  await withRoot(async (root) => {
    await editJson(root, "researcher", (doc) => {
      doc.required = "caveman";
      doc.requiredTools = ["mcp__claude-flow__swarm_init", "Bad Tool"];
    });
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("researcher: required must be a list of names"), problems.join("\n"));
    assert.ok(problems.includes("researcher: requiredTools must be a list of tool names"), problems.join("\n"));
  });
});

test("checkSeats: a skill the seat's text names must be installed (the `X` skill, a list, or after Skill tool)", async () => {
  await withRoot(async (root) => {
    await writeFile(seatPath(root, "researcher", "md"), `${seatMd("researcher")}\nRun the \`ghost-one\` skill. Use the \`caveman\`, \`ghost-two\` and \`impeccable\` skills. Call the Skill tool with \`ghost-three\`.\nBuilt in: the \`claude-api\` skill.\n`);
    const problems = await checkSeats({ root, config: testConfig() });
    for (const name of ["ghost-one", "ghost-two", "ghost-three"]) {
      assert.ok(problems.includes(`researcher: skill ${name} (named in researcher.md) is not installed in skills/ or .claude/skills/ or .agents/skills/`), problems.join("\n"));
    }
    assert.ok(!problems.some((p) => p.includes("claude-api") || p.includes("caveman") || p.includes("impeccable")), "installed and built-in skills pass");
  });
});

test("checkSeats: a skill that spawned seats use must be linked in .claude/skills and .agents/skills, not shadowed by a folder", async () => {
  await withRoot(async (root) => {
    await rm(join(root, ".claude/skills/caveman"));
    await rm(join(root, ".claude/skills/writing-plans"));
    await mkdir(join(root, ".claude/skills/writing-plans"));
    await rm(join(root, ".claude/skills/ui-ux-pro-max"));
    await symlink("../../skills/find-skills", join(root, ".claude/skills/ui-ux-pro-max"));
    await rm(join(root, ".agents/skills/test-driven-development"));
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("skill caveman is not linked in .claude/skills/ (run: node scripts/room/seat.mjs link-skills)"), problems.join("\n"));
    assert.ok(problems.includes("skill writing-plans: .claude/skills/writing-plans is a folder, not the room's link"), problems.join("\n"));
    assert.ok(problems.includes("skill test-driven-development is not linked in .agents/skills/ (run: node scripts/room/seat.mjs link-skills)"), problems.join("\n"));
    assert.ok(problems.includes("skill ui-ux-pro-max: .claude/skills/ui-ux-pro-max points at ../../skills/find-skills, not ../../skills/ui-ux-pro-max"), problems.join("\n"));
  });
});

test("checkSeats: a linked skill's name in SKILL.md must be its folder's name, and it must have a SKILL.md", async () => {
  await withRoot(async (root) => {
    await writeFile(join(root, "skills/writing-plans/SKILL.md"), "---\nname: planning\n---\n");
    await rm(join(root, "skills/caveman/SKILL.md"));
    await writeFile(join(root, "skills/ui-ux-pro-max/SKILL.md"), '---\nname: "ui-ux-pro-max"\nversion: 2\n---\n'); // quotes are fine
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("skill writing-plans: SKILL.md says name planning, but the skill loads as writing-plans"), problems.join("\n"));
    assert.ok(problems.includes("skill caveman has no SKILL.md"), problems.join("\n"));
    assert.ok(!problems.some((p) => p.includes("ui-ux-pro-max")), problems.join("\n"));
  });
});

test("checkSeats: the skills the gate asks for must be installed", async () => {
  await withRoot(async (root) => {
    await rm(join(root, "skills/systematic-debugging"), { recursive: true });
    await rm(join(root, ".claude/skills/systematic-debugging"), { force: true });
    await rm(join(root, ".agents/skills/systematic-debugging"), { force: true });
    const problems = await checkSeats({ root, config: testConfig() });
    assert.ok(problems.includes("skill gate: skill systematic-debugging is not installed in skills/ or .claude/skills/ or .agents/skills/"), problems.join("\n"));
  });
});

// ---- renderPrompt

test("renderPrompt: the rules, then the seat, then the user's exact words verbatim, then the brief", async () => {
  await withRoot(async (root) => {
    const prompt = await renderPrompt("planner", { task: "t1", userWords: "sort the scheduler", brief: "Read the scheduler first." }, { root, config: testConfig() });
    const rules = prompt.indexOf("# Room rules");
    const seat = prompt.indexOf("# Seat: planner");
    const words = prompt.indexOf("The user's exact words:\nsort the scheduler\n");
    const brief = prompt.indexOf("Read the scheduler first.");
    assert.equal(rules, 0);
    assert.ok(rules < seat && seat < words && words < brief, prompt);
    assert.match(prompt, /You are planner in Test Project\. Board: https:\/\/example\.test\/board\. Cap 8\./);
    assert.match(prompt, /Task: t1/);
    assert.doesNotMatch(prompt, /\{\{/);
  });
});

test("renderPrompt names the seat's tier and its agents, with their ids and tiers", async () => {
  await withRoot(async (root) => {
    const prompt = await renderPrompt("prod-backend", { task: "t3" }, { root, config: testConfig() });
    assert.match(prompt, /^Seat: prod-backend \(tier standard\)$/m);
    assert.match(prompt, /^Your agents: `be1` Backend lead \(standard\), `be3` Backend scout \(light, narrow\)$/m);
  });
});

test("renderPrompt tells a team session to ask the chief of staff to close it, and not the planner or the standing prod manager", async () => {
  await withRoot(async (root) => {
    const team = await renderPrompt("prod-backend", { task: "t3" }, { root, config: testConfig() });
    assert.match(team, /^Last act: .*room msg send --task \S+ --from \S+ --to chief-of-staff .*close me <your session id>/m);
    const planner = await renderPrompt("planner", { task: "t1" }, { root, config: testConfig() });
    assert.doesNotMatch(planner, /^Last act:/m);
    const manager = await renderPrompt("prod-manager", {}, { root, config: testConfig() });
    assert.doesNotMatch(manager, /^Last act:/m);
  });
});

test("renderPrompt refuses a seat whose JSON has a placeholder with no value", async () => {
  await withRoot(async (root) => {
    const config = testConfig();
    delete config.models["prod-backend"].scout;
    await assert.rejects(renderPrompt("prod-backend", {}, { root, config }), /room: prod-backend\.json: \{\{models\.prod-backend\.scout\}\} has no value/);
  });
});

test("renderPrompt keeps the user's words and the brief exactly as given, braces and spacing included", async () => {
  await withRoot(async (root) => {
    const userWords = "  sort the {{boardUrl}} scheduler,\n\nand  the FAW schema  \n";
    const brief = "Brief with {{project}} left alone.";
    const prompt = await renderPrompt("researcher", { task: "t2", userWords, brief }, { root, config: testConfig() });
    assert.ok(prompt.includes(`The user's exact words:\n${userWords}`), prompt);
    assert.ok(prompt.includes(brief), prompt);
  });
});

test("renderPrompt names the session's branch when it has one", async () => {
  await withRoot(async (root) => {
    const prompt = await renderPrompt("prod-backend", { task: "t3", branch: "room/t3-be-api" }, { root, config: testConfig() });
    assert.match(prompt, /^Task: t3\nBranch: room\/t3-be-api$/m);
  });
});

test("renderPrompt says which skills are required, in one short line under 'This session'", async () => {
  await withRoot(async (root) => {
    const deps = { root, config: testConfig() };
    const backend = await renderPrompt("prod-backend", { task: "t3" }, deps);
    assert.match(backend, /^Required skills \(a hook checks your transcript\): caveman, test-driven-development\.$/m);
    assert.ok(backend.indexOf("## This session") < backend.indexOf("Required skills ("), "it is part of the 'This session' block");
    const planner = await renderPrompt("planner", {}, deps);
    assert.match(planner, /^Required skills \(a hook checks your transcript\): caveman, writing-plans\. Also call mcp__claude-flow__swarm_init and mcp__claude-flow__task_create\.$/m);
    const orchestrator = await renderPrompt("orchestrator", {}, deps);
    assert.doesNotMatch(orchestrator, /Required skills/, "the user's own session is never gated");
  });
});

test("renderPrompt for a fix session adds systematic-debugging to the line", async () => {
  await withRoot(async (root) => {
    const fix = await renderPrompt("prod-backend", { task: "t3", fix: true }, { root, config: testConfig() });
    assert.match(fix, /^Required skills \(a hook checks your transcript\): caveman, test-driven-development, systematic-debugging\.$/m);
    assert.doesNotMatch(await renderPrompt("prod-backend", { task: "t3" }, { root, config: testConfig() }), /systematic-debugging/);
  });
});

test("renderPrompt leaves out the user's words when there are none", async () => {
  await withRoot(async (root) => {
    const prompt = await renderPrompt("archivist", {}, { root, config: testConfig() });
    assert.doesNotMatch(prompt, /The user's exact words:/);
    assert.match(prompt, /# Seat: archivist/);
  });
});

test("renderPrompt and activate say plainly when a seat's JSON is broken", async () => {
  await withRoot(async (root) => {
    await writeFile(seatPath(root, "planner", "json"), "{ not json");
    await assert.rejects(renderPrompt("planner", {}, { root, config: testConfig() }), /room: planner\.json is not valid JSON/);
    await assert.rejects(activate("planner", { root, sh: async () => 0 }), /room: planner\.json is not valid JSON/);
  });
});

test("renderPrompt refuses an unknown seat and a placeholder with no value", async () => {
  await withRoot(async (root) => {
    await assert.rejects(renderPrompt("janitor", {}, { root, config: testConfig() }), /room: unknown seat janitor/);
    await writeFile(seatPath(root, "planner", "md"), seatMd("planner") + "{{nope}}\n");
    await assert.rejects(renderPrompt("planner", {}, { root, config: testConfig() }), /room: planner\.md: \{\{nope\}\} has no value in the config/);
  });
});

// ---- sessionSpec

test("sessionSpec fills in everything a launcher needs for a team seat", async () => {
  await withRoot(async (root) => {
    const userWords = "fix the  {{boardUrl}} API\n";
    const spec = await sessionSpec("prod-backend", { task: "t23", slug: "be-api", userWords }, { root, config: testConfig() });
    assert.equal(spec.tier, "standard");
    assert.equal(spec.model, "alpha-mid", "the default launcher's model for the tier");
    assert.equal(spec.launcher, "alpha");
    assert.equal(spec.source_url, "https://example.test/repo");
    assert.equal(spec.source_revision, "room/t23-be-api", "a team session starts on its task branch, never on main");
    assert.equal(spec.outcome_branch, "room/t23-be-api");
    assert.equal(spec.title, "Room: prod-backend t23");
    assert.match(spec.prompt, /t23/);
    assert.match(spec.append_system_prompt, /^Seat: prod-backend \(tier standard\)$/m);
    assert.match(spec.append_system_prompt, /^Branch: room\/t23-be-api$/m);
    assert.ok(spec.append_system_prompt.includes(`The user's exact words:\n${userWords}`));
  });
});

test("sessionSpec: the first message opens the way the skill gate reads it, and --fix marks a fix session", async () => {
  await withRoot(async (root) => {
    const deps = { root, config: testConfig() };
    const plain = await sessionSpec("prod-backend", { task: "t23", slug: "be-api" }, deps);
    const seen = readTranscript(jsonl(userLine(plain.prompt)));
    assert.equal(seen.seat, "prod-backend");
    assert.equal(seen.fix, false);
    const fix = await sessionSpec("prod-backend", { task: "t23", slug: "be-api", fix: true }, deps);
    const seenFix = readTranscript(jsonl(userLine(fix.prompt)));
    assert.equal(seenFix.seat, "prod-backend");
    assert.equal(seenFix.fix, true);
    assert.match(fix.prompt, /Fix session: also use systematic-debugging\./);
    assert.match(fix.append_system_prompt, /systematic-debugging/);
    assert.doesNotMatch(plain.append_system_prompt, /systematic-debugging/);
    for (const seat of SEATS) {
      const spec = await sessionSpec(seat, { task: "t1", slug: "x" }, deps);
      assert.equal(readTranscript(jsonl(userLine(spec.prompt))).seat, seat, `${seat}'s first message names the seat`);
    }
    const noTask = await sessionSpec("researcher", { fix: true }, deps);
    const seenNoTask = readTranscript(jsonl(userLine(noTask.prompt)));
    assert.equal(seenNoTask.seat, "researcher");
    assert.equal(seenNoTask.fix, true, "a fix session without a task is marked too");
  });
});

test("sessionSpec: the fast lane, the deploy branch, no branch, and the tier's model", async () => {
  await withRoot(async (root) => {
    const deps = { root, config: testConfig() };
    assert.equal((await sessionSpec("efficiency", { task: "t5", slug: "typo" }, deps)).outcome_branch, "room/fast-t5-typo");
    assert.equal((await sessionSpec("integrator", { task: "t5", slug: "typo" }, deps)).outcome_branch, "work", "the integrator's session works on the work branch; it reaches the deploy branch only through ship.mjs");
    const desk = await sessionSpec("orchestrator", {}, deps);
    assert.equal(desk.outcome_branch, null);
    assert.equal(desk.source_revision, "work");
    assert.equal(desk.title, "Room: orchestrator");
    const planner = await sessionSpec("planner", {}, deps);
    assert.equal(planner.tier, "deep");
    assert.equal(planner.model, "alpha-big");
    const other = await sessionSpec("planner", { launcher: "beta" }, deps);
    assert.equal(other.model, "beta-1");
    assert.equal(other.launcher, "beta");
    const manual = await sessionSpec("planner", { launcher: "manual" }, deps);
    assert.equal(manual.model, "deep", "a launcher that maps no model gets the tier itself");
  });
});

test("sessionSpec refuses a missing or bad task id or slug, and a tier the room does not have", async () => {
  await withRoot(async (root) => {
    const deps = { root, config: testConfig() };
    await assert.rejects(sessionSpec("prod-backend", { task: "t23" }, deps), /room: prod-backend needs --task and --slug for its branch/);
    await assert.rejects(sessionSpec("prod-backend", { task: "t23", slug: "Bad Slug" }, deps), /room: slug must be/);
    await assert.rejects(sessionSpec("prod-backend", { task: "t2 3", slug: "x" }, deps), /room: task id must be/);
    const config = testConfig();
    config.models["prod-backend"].lead = "gpt-9";
    await assert.rejects(sessionSpec("prod-backend", { task: "t23", slug: "be-api" }, { root, config }), /room: prod-backend\.json model gpt-9 is not one of/);
  });
});

// ---- activate

/** A fake shell: `ok(cmd)` decides each exit code; every command is recorded. */
function fakeShell(ok) {
  const ran = [];
  return { ran, sh: async (cmd) => (ran.push(cmd), ok(cmd) ? 0 : 1) };
}

test("activate links the seat's skills under their plain names, in both link folders", async () => {
  await withRoot(async (root) => {
    const skillsDir = join(root, ".claude/skills");
    const { sh } = fakeShell(() => true);
    const result = await activate("prod-frontend", { root, sh });
    assert.deepEqual(
      result.skills,
      [".claude/skills/ui-ux-pro-max", ".agents/skills/ui-ux-pro-max", ".claude/skills/caveman", ".agents/skills/caveman", ".claude/skills/test-driven-development", ".agents/skills/test-driven-development"],
      "its skills, then its required room skills (impeccable is not a room skill)",
    );
    assert.equal(await readlink(join(skillsDir, "ui-ux-pro-max")), "../../skills/ui-ux-pro-max");
    assert.equal(await readlink(join(root, ".agents/skills/caveman")), "../../skills/caveman");
    assert.ok((await lstat(join(skillsDir, "impeccable"))).isDirectory(), "a skill that is not the room's is left alone");
    assert.ok((await readFile(join(skillsDir, "caveman", "SKILL.md"), "utf8")).includes("name: caveman"));
    assert.ok((await readFile(join(root, ".agents/skills/caveman", "SKILL.md"), "utf8")).includes("name: caveman"));
  });
});

test("activate can run twice, and puts back a link that is missing or points the wrong way", async () => {
  await withRoot(async (root) => {
    const { sh } = fakeShell(() => true);
    const first = await activate("prod-frontend", { root, sh });
    const again = await activate("prod-frontend", { root, sh });
    assert.deepEqual(again.skills, first.skills);
    const link = join(root, ".claude/skills/caveman");
    await rm(link);
    await symlink("../../skills/find-skills", link);
    await activate("prod-frontend", { root, sh });
    assert.equal(await readlink(link), "../../skills/caveman");
    await rm(link);
    await activate("prod-frontend", { root, sh });
    assert.equal(await readlink(link), "../../skills/caveman");
  });
});

test("activate never replaces a real folder that has a skill's name", async () => {
  await withRoot(async (root) => {
    const link = join(root, ".claude/skills/ui-ux-pro-max");
    await rm(link);
    await mkdir(link);
    const { sh } = fakeShell(() => true);
    await assert.rejects(activate("prod-frontend", { root, sh }), /\.claude\/skills\/ui-ux-pro-max is not a link/);
    assert.ok((await lstat(link)).isDirectory());
  });
});

test("the orchestrator's own skills are linked only for the orchestrator, and taken away from other seats", async () => {
  await withRoot(async (root) => {
    const skillsDir = join(root, ".claude/skills");
    const { sh } = fakeShell(() => true);
    await assert.rejects(lstat(join(skillsDir, "find-skills")), { code: "ENOENT" }, "not one of the committed links");
    const orc = await activate("orchestrator", { root, sh });
    assert.deepEqual(orc.skills, [".claude/skills/find-skills", ".agents/skills/find-skills"]);
    assert.equal(await readlink(join(skillsDir, "find-skills")), "../../skills/find-skills");
    await activate("prod-frontend", { root, sh });
    await assert.rejects(lstat(join(skillsDir, "find-skills")), { code: "ENOENT" });
    assert.ok((await lstat(join(skillsDir, "caveman"))).isSymbolicLink(), "the links every seat shares stay");
  });
});

test("linkSharedSkills links every room skill a seat other than the orchestrator names, plus the gate's, and no other", async () => {
  await withRoot(async (root) => {
    const skillsDir = join(root, ".claude/skills");
    // systematic-debugging is named by no seat file: a fix session needs it, and the gate asks for it
    for (const name of ["caveman", "ui-ux-pro-max", "test-driven-development", "writing-plans", "systematic-debugging"]) assert.equal(await readlink(join(skillsDir, name)), `../../skills/${name}`, name);
    await assert.rejects(lstat(join(skillsDir, "find-skills")), { code: "ENOENT" }, "find-skills is the orchestrator's alone");
    const again = await linkSharedSkills(root);
    assert.deepEqual(
      again,
      ["caveman", "systematic-debugging", "test-driven-development", "ui-ux-pro-max", "writing-plans"].flatMap((n) => [`.claude/skills/${n}`, `.agents/skills/${n}`]),
      "sorted, and the same on a second run",
    );
  });
});

test("activate installs exactly the seat's CLIs whose check fails", async () => {
  await withRoot(async (root) => {
    const shell = fakeShell((cmd) => cmd.startsWith("install-"));
    const result = await activate("prod-backend", { root, sh: shell.sh });
    assert.deepEqual(result.installs, ["install-ponytail", "install-rtk", "install-ctx7"]);
  });
});

test("activate installs nothing when every check passes", async () => {
  await withRoot(async (root) => {
    const shell = fakeShell(() => true);
    const result = await activate("prod-backend", { root, sh: shell.sh });
    assert.deepEqual(result.installs, []);
    assert.deepEqual(result.failed, []);
    assert.deepEqual(shell.ran, ["check-ponytail", "check-rtk", "check-ctx7"]);
  });
});

test("activate reports a CLI that still fails its check after the install", async () => {
  await withRoot(async (root) => {
    const shell = fakeShell((cmd) => cmd !== "check-rtk");
    const result = await activate("prod-backend", { root, sh: shell.sh });
    assert.deepEqual(result.installs, ["install-rtk"]);
    assert.deepEqual(result.failed, ["rtk"]);
  });
});

test("activate refuses an unknown seat", async () => {
  await withRoot(async (root) => {
    await assert.rejects(activate("janitor", { root, sh: async () => 0 }), /room: unknown seat janitor/);
  });
});

// ---- loadConfig

test("loadConfig reads the file, and says plainly when it is missing or broken", async () => {
  await withRoot(async (root) => {
    const path = join(root, "room.config.json");
    await writeFile(path, JSON.stringify({ project: "Test Project" }));
    assert.deepEqual(await loadConfig(path), { project: "Test Project" });
    await assert.rejects(loadConfig(join(root, "nope.json")), (e) => e.code === "ENOENT" && /room: no config at .*nope\.json/.test(e.message), "a missing file carries code ENOENT");
    await writeFile(path, "{ not json");
    await assert.rejects(loadConfig(path), (e) => e.code !== "ENOENT" && /room: .*room\.config\.json is not valid JSON/.test(e.message), "a broken file does not");
    await mkdir(join(root, "folder.json"));
    await assert.rejects(loadConfig(join(root, "folder.json")), (e) => e.code !== "ENOENT" && /room: .*folder\.json could not be read/.test(e.message));
  });
});

// ---- the command line

async function cli(argv, root, over = {}) {
  const out = [];
  const err = [];
  const code = await run(argv, {
    root,
    loadConfig: async () => testConfig(),
    readText: async (path) => readFile(path, "utf8"),
    sh: async () => 0,
    git: async (args) => {
      if (args[0] === "config") throw new Error("not set");
      return ".git/hooks\n";
    },
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    ...over,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("seat check prints '14 seats ok' when nothing is wrong", async () => {
  await withRoot(async (root) => {
    const { code, out } = await cli(["check"], root);
    assert.equal(code, 0);
    assert.equal(out, "13 seats ok");
  });
});

test("seat check prints each problem and exits 1", async () => {
  await withRoot(async (root) => {
    await writeFile(seatPath(root, "researcher", "md"), "# Seat: researcher\n");
    const { code, err } = await cli(["check"], root);
    assert.equal(code, 1);
    assert.match(err, /researcher: no ## Never section/);
  });
});

test("seat prompt prints the prompt; the user's words can come from a file (--user-words is an alias)", async () => {
  await withRoot(async (root) => {
    const r1 = await cli(["prompt", "planner", "--task", "t1", "--user-words", "sort the scheduler"], root);
    assert.equal(r1.code, 0, r1.err);
    assert.match(r1.out, /The user's exact words:\nsort the scheduler/);
    const wordsFile = join(root, "words.txt");
    await writeFile(wordsFile, "line one\n  line two\n");
    const briefFile = join(root, "brief.md");
    await writeFile(briefFile, "Read the scheduler first.");
    const r2 = await cli(["prompt", "planner", "--user-words-file", wordsFile, "--brief-file", briefFile], root);
    assert.equal(r2.code, 0, r2.err);
    assert.ok(r2.out.includes("The user's exact words:\nline one\n  line two\n"), r2.out);
    assert.match(r2.out, /Read the scheduler first\./);
  });
});

test("seat activate prints what it linked and installed, and exits 1 when an install failed", async () => {
  await withRoot(async (root) => {
    const ok = await cli(["activate", "prod-frontend"], root);
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.out, /room: linked \.claude\/skills\/caveman/);
    const bad = await cli(["activate", "prod-backend"], root, { sh: async (cmd) => (cmd === "check-rtk" ? 1 : 0) });
    assert.equal(bad.code, 1);
    assert.match(bad.out, /room: installed ponytail|room: ponytail ready/);
    assert.match(bad.err, /room: rtk failed/);
  });
});

test("seat activate installs the pre-push guard where git says, mode 755, byte for byte", async () => {
  await withRoot(async (root) => {
    const ok = await cli(["activate", "prod-frontend"], root);
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.out, /room: pre-push guard installed/);
    const dest = join(root, ".git/hooks/pre-push");
    assert.equal(await readFile(dest, "utf8"), await readFile(REAL_HOOK, "utf8"));
    assert.equal((await stat(dest)).mode & 0o777, 0o755);
  });
});

test("installPrePushGuard follows the path git names (an absolute worktree path too) and stops on core.hooksPath", async () => {
  await withRoot(async (root) => {
    const abs = join(root, "gitdir/worktrees/w/hooks");
    const dest = await installPrePushGuard(root, async (args) => (args[0] === "config" ? Promise.reject(new Error("unset")) : `${abs}\n`));
    assert.equal(dest, join(abs, "pre-push"));
    assert.equal((await stat(dest)).mode & 0o777, 0o755);

    const calls = [];
    await assert.rejects(
      installPrePushGuard(root, async (args) => (calls.push(args[0]), args[0] === "config" ? "/elsewhere/hooks\n" : ".git/hooks\n")),
      /core\.hooksPath is set \(\/elsewhere\/hooks\)/,
    );
    assert.deepEqual(calls, ["config"], "nothing is written when the hooks path is set elsewhere");
    await rm(join(root, "scripts/room/hooks/pre-push"));
    await assert.rejects(installPrePushGuard(root, async () => ""), /pre-push is missing/);
  });
});

test("seat activate exits 1 and says why when core.hooksPath is set", async () => {
  await withRoot(async (root) => {
    const r = await cli(["activate", "prod-frontend"], root, { git: async (args) => (args[0] === "config" ? "/x\n" : ".git/hooks\n") });
    assert.equal(r.code, 1);
    assert.match(r.err, /core\.hooksPath is set/);
  });
});

test("seat session prints the session fields as JSON and writes the prompt to a file", async () => {
  await withRoot(async (root) => {
    const wordsFile = join(root, "words.txt");
    await writeFile(wordsFile, "sort the scheduler\n");
    const written = new Map();
    const r = await cli(["session", "prod-backend", "--task", "t23", "--slug", "be-api", "--user-words-file", wordsFile], root, {
      writeText: async (path, text) => written.set(path, text),
    });
    assert.equal(r.code, 0, r.err);
    const spec = JSON.parse(r.out);
    assert.equal(spec.tier, "standard");
    assert.equal(spec.model, "alpha-mid");
    assert.equal(spec.launcher, "alpha");
    assert.equal(spec.outcome_branch, "room/t23-be-api");
    assert.equal(spec.source_revision, "room/t23-be-api");
    assert.equal(spec.append_system_prompt, undefined, "the prompt goes in the file, not in the JSON");
    assert.match(spec.append_system_prompt_file, /room-prompt-prod-backend-t23\.md$/);
    assert.ok(written.get(spec.append_system_prompt_file).includes("The user's exact words:\nsort the scheduler\n"));
  });
});

test("seat session --launcher picks another launcher's model for the tier", async () => {
  await withRoot(async (root) => {
    const r = await cli(["session", "planner", "--launcher", "beta"], root, { writeText: async () => {} });
    assert.equal(r.code, 0, r.err);
    const spec = JSON.parse(r.out);
    assert.deepEqual([spec.tier, spec.model, spec.launcher], ["deep", "beta-1", "beta"]);
  });
});

test("seat session --fix and seat prompt --fix mark a fix session; --fix is for those two commands only", async () => {
  await withRoot(async (root) => {
    const written = new Map();
    const writeText = async (path, text) => written.set(path, text);
    const s = await cli(["session", "prod-backend", "--task", "t23", "--slug", "be-api", "--fix"], root, { writeText });
    assert.equal(s.code, 0, s.err);
    const spec = JSON.parse(s.out);
    assert.match(spec.prompt, /Fix session: also use systematic-debugging\./);
    assert.match(written.get(spec.append_system_prompt_file), /Required skills \(a hook checks your transcript\): caveman, test-driven-development, systematic-debugging\./);
    const p = await cli(["prompt", "prod-backend", "--task", "t23", "--fix"], root);
    assert.equal(p.code, 0, p.err);
    assert.match(p.out, /systematic-debugging/);
    for (const argv of [["check", "--fix"], ["activate", "prod-backend", "--fix"], ["link-skills", "--fix"]]) {
      const bad = await cli(argv, root);
      assert.equal(bad.code, 2, argv.join(" "));
      assert.match(bad.err, /usage: seat/);
    }
  });
});

test("seat link-skills makes the committed links and says what it linked", async () => {
  await withRoot(async (root) => {
    await rm(join(root, ".claude/skills/caveman"));
    const r = await cli(["link-skills"], root);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /room: linked \.claude\/skills\/caveman/);
    assert.match(r.out, /room: linked \.claude\/skills\/writing-plans/);
    assert.match(r.out, /room: linked \.agents\/skills\/caveman/);
    assert.equal(await readlink(join(root, ".agents/skills/caveman")), "../../skills/caveman");
    assert.equal(await readlink(join(root, ".claude/skills/caveman")), "../../skills/caveman");
    assert.equal((await cli(["link-skills", "planner"], root)).code, 2, "it takes no seat");
  });
});

test("createTaskBranch pushes origin/<deploy> to the new branch only when origin lacks it", async () => {
  const run1 = async (remote) => {
    const calls = [];
    const git = async (args) => (calls.push(args.join(" ")), args[0] === "ls-remote" ? remote : "");
    return { calls, state: await createTaskBranch("room/t9-x", "main", git) };
  };
  const absent = await run1("");
  assert.equal(absent.state, "created");
  assert.deepEqual(absent.calls, ["ls-remote --heads origin refs/heads/room/t9-x", "fetch origin main", "push origin origin/main:refs/heads/room/t9-x"]);
  const present = await run1("abc123\trefs/heads/room/t9-x\n");
  assert.equal(present.state, "exists");
  assert.deepEqual(present.calls, ["ls-remote --heads origin refs/heads/room/t9-x"], "a fix round reuses the branch: no fetch, no push");
  await assert.rejects(createTaskBranch("main", "main", async () => ""), /cannot be the deploy branch/);
});

test("seat session --create-branch makes the branch before it prints, and stops if git fails", async () => {
  await withRoot(async (root) => {
    const calls = [];
    const git = async (args) => (calls.push(args.join(" ")), "");
    const ok = await cli(["session", "prod-backend", "--task", "t9", "--slug", "push-guard", "--create-branch"], root, { git, writeText: async () => {} });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(calls, ["ls-remote --heads origin refs/heads/room/t9-push-guard", "fetch origin main", "push origin origin/main:refs/heads/room/t9-push-guard"]);
    assert.match(ok.err, /task branch room\/t9-push-guard created on origin from main/);
    assert.equal(JSON.parse(ok.out).source_revision, "room/t9-push-guard");

    const none = await cli(["session", "prod-backend", "--task", "t9", "--slug", "push-guard"], root, { git, writeText: async () => {} });
    assert.equal(none.code, 0);
    assert.equal(calls.length, 3, "no flag, no git");

    const bad = await cli(["session", "prod-backend", "--task", "t9", "--slug", "push-guard", "--create-branch"], root, {
      git: async () => { throw new Error("git push failed (denied)"); },
      writeText: async () => {},
    });
    assert.equal(bad.code, 1);
    assert.equal(bad.out, "", "no session spec is printed when the branch could not be made");
    const noBranch = await cli(["session", "orchestrator", "--create-branch"], root, { git, writeText: async () => {} });
    assert.equal(noBranch.code, 1);
    assert.match(noBranch.err, /no task branch to create/);
  });
});

test("seat with wrong arguments prints the usage and exits 2", async () => {
  await withRoot(async (root) => {
    for (const argv of [[], ["prompt"], ["frobnicate"], ["prompt", "planner", "--task"], ["activate"], ["session"], ["prompt", "planner", "--slug", "x"]]) {
      const { code, err } = await cli(argv, root);
      assert.equal(code, 2, argv.join(" "));
      assert.match(err, /usage: seat/);
    }
  });
});

test("seat says plainly when the config cannot be loaded", async () => {
  await withRoot(async (root) => {
    const { code, err } = await cli(["check"], root, {
      loadConfig: async () => {
        throw new Error("room: no config at /x/room.config.json");
      },
    });
    assert.equal(code, 1);
    assert.match(err, /room: no config at/);
  });
});

// ---- the real room in this repo

// Built from pieces so this file itself holds none of the words it forbids.
const FORBIDDEN = [["Super", "base"].join(""), ["Cloud", "flare"].join(""), ["Turn", "stile"].join(""), ["Bris", "bane"].join("")];

/** A config for this repo's real seat files: room.config.example.json with every placeholder filled with a plain value. */
async function realConfig() {
  const example = await loadConfig(join(ROOT, "room.config.example.json"));
  const fill = (v, key) => {
    if (Array.isArray(v)) return v.map((x) => fill(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, k)]));
    if (typeof v !== "string") return v;
    if (!/^<[^<>]*>$/.test(v)) return v;
    if (/Branch$/.test(key)) return key === "deployBranch" ? "main" : key === "workBranch" ? "room-work" : "main";
    if (key === "sessionCap") return "8";
    return `value-for-${key}`;
  };
  const config = fill(example, "");
  config.launcher = "manual";
  return config;
}

test("this repo's seats pass the check with the example config filled in", async () => {
  const config = await realConfig();
  assert.deepEqual(await checkSeats({ root: ROOT, config }), []);
});

test("the seat files and the rules hold nothing project-specific (it all comes from the config)", async () => {
  const files = [".room/rules.md", ".room/clis.json", ".room/overnight.md", ...SEATS.flatMap((s) => [`.room/seats/${s}.json`, `.room/seats/${s}.md`])];
  for (const file of files) {
    const text = await readFile(join(ROOT, file), "utf8");
    for (const word of FORBIDDEN) assert.ok(!text.includes(word), `${file} contains ${word}`);
  }
});

test("room.config.example.json is all placeholders or neutral values, names tiers for every launcher, and holds none of the old project's keys", async () => {
  const text = await readFile(join(ROOT, "room.config.example.json"), "utf8");
  const example = JSON.parse(text);
  for (const word of FORBIDDEN) assert.ok(!text.includes(word), `room.config.example.json contains ${word}`);
  for (const gone of ["ciVars", "ciVarsNote", "ciHold", "liveHosts", "supabase", "memory", "modelIds", "docs"]) assert.ok(!(gone in example), `${gone} is gone`);
  assert.equal(example.launcher, "manual");
  for (const name of ["claude", "codex", "gemini", "aider", "opencode", "manual"]) assert.ok(example.launchers?.[name]?.models, `launcher ${name} has a models map`);
  for (const name of ["claude", "codex", "gemini", "aider", "opencode"]) {
    assert.deepEqual(Object.keys(example.launchers[name].models).sort(), ["deep", "light", "standard"], name);
  }
  assert.deepEqual(example.board, { mode: "local", remote: "", branch: "room-board" });
  assert.deepEqual(Object.keys(example.protected).sort(), ["resources", "seatsAllowed"]);
  assert.deepEqual(example.keys, {});
  assert.ok("budgets" in example && "repoChecks" in example);
  for (const seat of SEATS) assert.ok(example.models[seat], `${seat} has tiers in the example config`);
  assert.ok(!("sim-lab" in example.models));
  for (const seatModels of Object.values(example.models)) for (const tier of Object.values(seatModels)) assert.ok(["deep", "standard", "light"].includes(tier), tier);
});

test("this repo's three prod teams start on their task branch, never on the deploy branch", async () => {
  const config = await realConfig();
  for (const seat of ["prod-frontend", "prod-backend", "prod-info"]) {
    const doc = JSON.parse(await readFile(join(ROOT, `.room/seats/${seat}.json`), "utf8"));
    assert.equal(doc.sourceRevision, "room/{task}", seat);
    const spec = await sessionSpec(seat, { task: "t9", slug: "x" }, { root: ROOT, config });
    assert.equal(spec.source_revision, "room/t9-x");
    assert.equal(spec.source_revision, spec.outcome_branch);
    assert.notEqual(spec.source_revision, config.deployBranch);
  }
});

test("the orchestrator's rendered prompt fills in the project and stays a size a launcher can take", async () => {
  const config = await realConfig();
  const prompt = await renderPrompt("orchestrator", {}, { root: ROOT, config });
  assert.doesNotMatch(prompt, /\{\{/);
  assert.ok(prompt.length < 40000, `the orchestrator prompt is ${prompt.length} characters`);
});

test("this repo's integrator and efficiency sessions never get the deploy branch as their outcome branch", async () => {
  const config = await realConfig();
  const json = async (seat) => JSON.parse(await readFile(join(ROOT, `.room/seats/${seat}.json`), "utf8"));
  assert.equal((await json("integrator")).outcomeBranch, "{{workBranch}}", "the file says the work branch, whatever the config's deploy branch is");
  assert.equal((await json("efficiency")).outcomeBranch, "room/fast-{task}");
  for (const seat of SEATS) assert.notEqual((await json(seat)).outcomeBranch, "{{deployBranch}}", `${seat} would be told to develop on the deploy branch`);

  const integrator = await sessionSpec("integrator", {}, { root: ROOT, config });
  assert.equal(integrator.outcome_branch, config.workBranch);
  assert.equal(integrator.source_revision, config.workBranch);

  // The efficiency team's branch is the fast-lane name the rules use: room/fast-<task id>-<slug>.
  const efficiency = await sessionSpec("efficiency", { task: "t23", slug: "fix-typo" }, { root: ROOT, config });
  assert.equal(efficiency.outcome_branch, "room/fast-t23-fix-typo");
  assert.match(efficiency.append_system_prompt, /^Branch: room\/fast-t23-fix-typo$/m);
  await assert.rejects(sessionSpec("efficiency", {}, { root: ROOT, config }), { message: "room: efficiency needs --task and --slug for its branch" });
});

test("every seat file has a Never section and the seat files name only tiers", async () => {
  for (const seat of SEATS) {
    assert.match(await readFile(join(ROOT, `.room/seats/${seat}.md`), "utf8"), /^## Never\b/m, seat);
    const doc = JSON.parse(await readFile(join(ROOT, `.room/seats/${seat}.json`), "utf8"));
    for (const m of [doc.model, ...doc.agents.map((a) => a.model)]) assert.match(m, /^\{\{models\.[a-z-]+\.[a-z]+\}\}$|^(deep|standard|light|human)$/, `${seat}: ${m}`);
  }
});

test("createTaskBranch and installPrePushGuard against real git: branch from main, second call a no-op, plain push to main refused", async () => {
  const { spawnSync } = await import("node:child_process");
  const dir = await mkdtemp(join(tmpdir(), "room-realgit-"));
  try {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" };
    const sh = (cwd, args) => {
      const r = spawnSync("git", args, { cwd, encoding: "utf8", env });
      return { code: r.status, out: r.stdout, err: r.stderr };
    };
    const origin = join(dir, "origin.git");
    const clone = join(dir, "clone");
    sh(dir, ["init", "--bare", "-b", "main", origin]);
    sh(dir, ["clone", origin, clone]);
    sh(clone, ["checkout", "-b", "main"]);
    await mkdir(join(clone, "scripts/room/hooks"), { recursive: true });
    await copyFile(REAL_HOOK, join(clone, "scripts/room/hooks/pre-push"));
    await writeFile(join(clone, "room.config.json"), JSON.stringify({ deployBranch: "main" }));
    await writeFile(join(clone, "a.txt"), "a\n");
    sh(clone, ["add", "."]);
    sh(clone, ["commit", "-m", "first"]);
    assert.equal(sh(clone, ["push", "origin", "main", "--no-verify"]).code, 0);

    const git = async (args) => {
      const r = sh(clone, args);
      if (r.code !== 0) throw new Error(`git ${args[0]} failed (${r.err})`);
      return r.out;
    };
    assert.equal(await createTaskBranch("room/t99-x", "main", git), "created");
    const sha = (ref) => sh(origin, ["rev-parse", ref]).out.trim();
    assert.equal(sha("refs/heads/room/t99-x"), sha("refs/heads/main"));
    const before = sh(clone, ["ls-remote", "origin"]).out;
    assert.equal(await createTaskBranch("room/t99-x", "main", git), "exists");
    assert.equal(sh(clone, ["ls-remote", "origin"]).out, before, "nothing was pushed");

    await installPrePushGuard(clone, git);
    await writeFile(join(clone, "b.txt"), "b\n");
    sh(clone, ["add", "."]);
    sh(clone, ["commit", "-m", "second"]);
    const mainBefore = sha("refs/heads/main");
    const r = sh(clone, ["push", "origin", "HEAD:main"]);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /room:/);
    assert.equal(sha("refs/heads/main"), mainBefore, "main did not move");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---- skills installed everywhere, required per seat

const realJson = async (seat) => JSON.parse(await readFile(join(ROOT, `.room/seats/${seat}.json`), "utf8"));
const RUFLO = ["mcp__claude-flow__swarm_init", "mcp__claude-flow__task_create"];

test("each seat requires its skills, and the orchestrating seats must make Ruflo calls", async () => {
  const expected = {
    "orchestrator": [],
    "planner": ["caveman", "writing-plans"],
    "brainstorm": ["caveman", "brainstorm-team", "anti-sycophancy", "brainstorming"],
    "prod-manager": ["caveman", "subagent-driven-development", "dispatching-parallel-agents"],
    "prod-backend": ["caveman", "test-driven-development", "verification-before-completion", "trailofbits-sharp-edges", "dispatching-parallel-agents"],
    "prod-info": ["caveman", "test-driven-development", "verification-before-completion", "dispatching-parallel-agents"],
    "prod-frontend": ["caveman", "test-driven-development", "verification-before-completion", "impeccable", "dispatching-parallel-agents"],
    "efficiency": ["caveman", "test-driven-development", "verification-before-completion"],
    "verification": ["caveman", "trailofbits-differential-review", "trailofbits-sharp-edges", "trailofbits-vulnerability-triage-brocards", "cloudflare-security-audit", "requesting-code-review", "verification-before-completion", "dispatching-parallel-agents"],
    "integrator": ["caveman", "verification-before-completion"],
    "researcher": ["caveman", "research-dig"],
    "archivist": ["caveman"],
    "chief-of-staff": ["caveman"],
  };
  const ruflo = ["planner", "brainstorm", "prod-manager", "prod-backend", "prod-info", "prod-frontend", "efficiency", "verification", "integrator", "researcher", "chief-of-staff"];
  assert.deepEqual(Object.keys(expected).sort(), [...SEATS].sort());
  for (const seat of SEATS) {
    const doc = await realJson(seat);
    assert.deepEqual([...(doc.required ?? [])].sort(), [...expected[seat]].sort(), `${seat} required`);
    assert.deepEqual(doc.requiredTools ?? [], ruflo.includes(seat) ? RUFLO : [], `${seat} requiredTools`);
  }
});

test("this repo's seat prompts carry the required line for their seat, and the orchestrator's has none", async () => {
  const config = await realConfig();
  for (const seat of SEATS) {
    const doc = await realJson(seat);
    const prompt = await renderPrompt(seat, {}, { root: ROOT, config });
    const thisSession = prompt.slice(prompt.indexOf("## This session")); // the rules mention the line to every seat, in words
    if (!doc.required?.length) {
      assert.doesNotMatch(thisSession, /Required skills/, seat);
      continue;
    }
    assert.ok(prompt.includes(`Required skills (a hook checks your transcript): ${doc.required.join(", ")}`), seat);
    assert.equal(prompt.includes("Also call mcp__claude-flow__swarm_init and mcp__claude-flow__task_create."), (doc.requiredTools ?? []).length > 0, seat);
  }
});

test("every skill a spawned seat uses is a folder in skills/ with a matching name, and linkSharedSkills links it into both folders", async () => {
  const roomSkills = (await readdir(join(ROOT, "skills"), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  const named = new Set();
  for (const seat of SEATS.filter((s) => s !== "orchestrator")) {
    const doc = await realJson(seat);
    for (const name of [...(doc.skills ?? []), ...(doc.required ?? [])]) named.add(name);
  }
  for (const name of named) {
    assert.ok(roomSkills.includes(name), `${name} is in skills/`);
    const md = await readFile(join(ROOT, "skills", name, "SKILL.md"), "utf8");
    assert.match(md, new RegExp(`^name:\\s*["']?${name}["']?\\s*$`, "m"), `${name}'s SKILL.md names itself`);
  }
  // Link into a scratch copy, never into this repo.
  const scratch = await mkdtemp(join(tmpdir(), "room-links-"));
  try {
    await mkdir(join(scratch, ".room"), { recursive: true });
    await copyFile(join(ROOT, ".room/clis.json"), join(scratch, ".room/clis.json"));
    await mkdir(join(scratch, ".room/seats"), { recursive: true });
    for (const seat of SEATS) await copyFile(join(ROOT, `.room/seats/${seat}.json`), join(scratch, `.room/seats/${seat}.json`));
    for (const name of roomSkills) {
      await mkdir(join(scratch, "skills", name), { recursive: true });
      await copyFile(join(ROOT, "skills", name, "SKILL.md"), join(scratch, "skills", name, "SKILL.md"));
    }
    const links = await linkSharedSkills(scratch);
    for (const name of named) {
      for (const dir of [".claude/skills", ".agents/skills"]) {
        assert.ok(links.includes(`${dir}/${name}`), `${dir}/${name} is linked`);
        assert.equal(await readlink(join(scratch, dir, name)), `../../skills/${name}`);
        assert.ok((await stat(join(scratch, dir, name, "SKILL.md"))).isFile(), `${dir}/${name} resolves to a skill`);
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
