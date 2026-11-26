// Command-line option parsing shared by room.mjs and spawn.mjs (kept apart so the two never import each other).
/** `--key value`, `--flag`, and repeated `--where a=b`. Words that are not options are `_`. */
export function parseArgs(argv) {
  const o = { _: [], where: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      o._.push(...argv.slice(i + 1));
      break;
    }
    if (!a.startsWith("--")) {
      o._.push(a);
      continue;
    }
    const k = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const next = argv[i + 1];
    if (next === undefined || (next.startsWith("--") && next.length > 2)) o[k] = true;
    else {
      i++;
      if (k === "where") o.where.push(next.split(/=(.*)/s).slice(0, 2));
      else o[k] = next;
    }
  }
  return o;
}

