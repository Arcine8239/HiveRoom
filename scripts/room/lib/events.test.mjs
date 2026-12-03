// node --test scripts/room/lib/events.test.mjs
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { EVENT_KINDS, formatEvent, parseEvents } from "./events.mjs";

test("the event kinds are the five the board knows", () => {
  assert.deepEqual(EVENT_KINDS, ["map_read", "file_read", "message", "state", "deploy", "skill", "ruflo"]);
});

test("formatEvent is ROOM_EVENT, one space, then one line of JSON", () => {
  const line = formatEvent({ agent: "fe1", kind: "map_read", detail: { scope: "a.ts", files: 2 }, at: "2026-10-20T03:00:00.000Z" });
  assert.equal(line, 'ROOM_EVENT {"agent":"fe1","kind":"map_read","detail":{"scope":"a.ts","files":2},"at":"2026-10-20T03:00:00.000Z"}');
  assert.ok(!line.includes("\n"));
});

test("parseEvents keeps the good ROOM_EVENT lines and skips noise and broken JSON", () => {
  const events = parseEvents('noise\nROOM_EVENT {"agent":"fe1","kind":"map_read"}\nROOM_EVENT {bad');
  assert.deepEqual(events, [{ agent: "fe1", kind: "map_read" }]);
});

test("parseEvents round-trips formatEvent, in order, across CRLF line ends", () => {
  const a = { agent: "be1", kind: "state", detail: "working", at: "2026-10-20T03:00:00.000Z" };
  const b = { agent: "be1", kind: "deploy", detail: { ok: true }, at: "2026-10-20T03:05:00.000Z" };
  const text = `start\r\n${formatEvent(a)}\r\nsome output\r\n${formatEvent(b)}\r\n`;
  assert.deepEqual(parseEvents(text), [a, b]);
});

test("parseEvents ignores a prefix that is not at the start of the line and JSON that is not an object", () => {
  assert.deepEqual(parseEvents('he said ROOM_EVENT {"agent":"x"}\nROOM_EVENT 5\nROOM_EVENT null\nROOM_EVENT [1]\nROOM_EVENT "s"'), []);
});

test("parseEvents on empty or non-string input is an empty list", () => {
  assert.deepEqual(parseEvents(""), []);
  assert.deepEqual(parseEvents(undefined), []);
});
