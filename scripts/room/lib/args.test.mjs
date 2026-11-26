import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs } from "./args.mjs";

test("parseArgs: words, options, flags and repeated --where", () => {
  const a = parseArgs(["tasks", "t1", "--status", "running", "--desc", "--where", "seat=a", "--where", "x=y=z"]);
  assert.deepEqual(a._, ["tasks", "t1"]);
  assert.equal(a.status, "running");
  assert.equal(a.desc, true);
  assert.deepEqual(a.where, [["seat", "a"], ["x", "y=z"]]);
});
