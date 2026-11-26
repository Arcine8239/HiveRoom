// Test helper (t69): builds Claude Code session transcripts (JSONL) in the shape a real session writes, for the skill gate's and the
// ledger's tests. The shape was checked against a real room transcript on 27 Oct 2026: one JSON object per line; a user turn is
// {type:"user", message:{role:"user", content}}; a tool call is an assistant line with a {type:"tool_use", id, name, input} block; its answer is
// a user line with a {type:"tool_result", tool_use_id, content, is_error?} block. A Skill call answers "Launching skill: <name>".
let counter = 0;
const nextId = (prefix) => `${prefix}_${String(++counter).padStart(6, "0")}`;

/** The opening line of a seat session, exactly as `seat.mjs session` words it. */
export const seatOpening = (seat, task) =>
  task
    ? `You are the ${seat} seat, on task ${task}. Read the task's document and your messages on the board, then start.`
    : `You are the ${seat} seat. Read your open tasks and your messages on the board, then start.`;

const base = { parentUuid: null, isSidechain: false, userType: "external", entrypoint: "remote", sessionId: "fixture-session" };

export const userLine = (text, extra = {}) => ({ ...base, type: "user", message: { role: "user", content: text }, uuid: nextId("u"), ...extra });

export const toolUseLine = (name, input = {}, id = nextId("toolu"), extra = {}) => ({
  ...base,
  type: "assistant",
  message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] },
  uuid: nextId("a"),
  ...extra,
});

export const toolResultLine = (id, content = "ok", { isError = false, success, extra = {} } = {}) => ({
  ...base,
  type: "user",
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] },
  ...(success === undefined ? {} : { toolUseResult: { success, commandName: String(content) } }),
  uuid: nextId("r"),
  ...extra,
});

/** A tool call and its answer, as two lines. */
export function call(name, input = {}, result = "ok", opts = {}) {
  const id = nextId("toolu");
  return [toolUseLine(name, input, id), toolResultLine(id, result, opts)];
}

/** A Skill call that loaded, or (ok false) one the harness refused. */
export function skill(name, { ok = true, args } = {}) {
  return call("Skill", { skill: name, ...(args ? { args } : {}) }, ok ? `Launching skill: ${name}` : `Unknown skill: ${name}`, { isError: !ok, success: ok });
}

/** A text turn from the assistant. */
export const assistantText = (text) => ({ ...base, type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, uuid: nextId("a") });

/** JSONL text from lines (arrays are flattened). */
export const jsonl = (...lines) =>
  `${lines
    .flat(Infinity)
    .map((l) => JSON.stringify(l))
    .join("\n")}\n`;

/** Padding: `bytes` of ordinary session traffic (Bash calls with long results), so a test can make a multi-megabyte transcript. */
export function filler(bytes) {
  const out = [];
  let size = 0;
  const blob = "x".repeat(2000);
  while (size < bytes) {
    for (const l of call("Bash", { command: "ls -la" }, blob)) {
      out.push(l);
      size += JSON.stringify(l).length + 1;
    }
  }
  return out;
}
