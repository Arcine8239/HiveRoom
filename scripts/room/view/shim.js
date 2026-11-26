// Room View data shim: gives the page the small `window.claude.use("db")` interface it reads the board through
// (collection / where / orderBy / limit / onSnapshot), backed by this server's /api/<collection> and /events (server-sent events).
(function () {
  const full = Object.freeze({ fromCache: false, hasPendingWrites: false });
  const cmp = (op, a, b) => ({ "==": a === b, "!=": a !== b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b, in: Array.isArray(b) && b.includes(a) })[op] ?? false;
  const cache = new Map(); // collection -> [{id, data}]
  const subs = new Set();
  async function load(col) {
    const r = await fetch(`/api/${encodeURIComponent(col)}`, { cache: "no-store" });
    if (!r.ok) throw Object.assign(new Error(`board ${r.status}`), { code: "unavailable" });
    cache.set(col, (await r.json()).map((x) => ({ id: x.id, data: Object.freeze(x.data) })));
  }
  function matched(q) {
    let docs = (cache.get(q.col) ?? []).slice();
    for (const [f, op, v] of q.filters) docs = docs.filter((d) => cmp(op, d.data?.[f], v));
    if (q.order) {
      const [f, dir] = q.order;
      docs.sort((a, b) => {
        const x = a.data?.[f], y = b.data?.[f];
        if (x === y) return a.id < b.id ? -1 : 1;
        if (x === undefined) return 1;
        if (y === undefined) return -1;
        return (x < y ? -1 : 1) * (dir === "desc" ? -1 : 1);
      });
    } else docs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return q.lim ? docs.slice(0, q.lim) : docs;
  }
  const snapOf = (id, data) => Object.freeze({ id, exists: true, data: () => data, metadata: full });
  function deliver(sub) {
    const docs = matched(sub.q), changes = [], ids = new Set(docs.map((d) => d.id));
    for (const [id, old] of sub.prev) if (!ids.has(id)) changes.push({ type: "removed", doc: old.snap, oldIndex: old.i, newIndex: -1 });
    const snaps = docs.map((d, i) => {
      const old = sub.prev.get(d.id);
      const snap = old && JSON.stringify(old.data) === JSON.stringify(d.data) ? old.snap : snapOf(d.id, d.data);
      if (!old) changes.push({ type: "added", doc: snap, oldIndex: -1, newIndex: i });
      else if (old.snap !== snap) changes.push({ type: "modified", doc: snap, oldIndex: old.i, newIndex: i });
      return snap;
    });
    sub.prev = new Map(docs.map((d, i) => [d.id, { data: d.data, snap: snaps[i], i }]));
    if (sub.delivered && !changes.length) return;
    sub.delivered = true;
    sub.next(Object.freeze({ docs: snaps, size: snaps.length, empty: !snaps.length, docChanges: () => changes, metadata: full }));
  }
  function query(col, filters = [], order = null, lim = null) {
    const q = { col, filters, order, lim };
    return {
      where: (f, op, v) => query(col, [...filters, [f, op, v]], order, lim),
      orderBy: (f, dir = "asc") => query(col, filters, [f, dir], lim),
      limit: (n) => query(col, filters, order, n),
      get: async () => { await load(col); const docs = matched(q).map((d) => snapOf(d.id, d.data)); return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: full }; },
      onSnapshot(next, error) {
        const sub = { q, next, error, prev: new Map(), delivered: false };
        subs.add(sub);
        load(col).then(() => subs.has(sub) && deliver(sub), (e) => error?.(e));
        return () => subs.delete(sub);
      },
    };
  }
  const readOnly = async () => { throw Object.assign(new Error("the Room View is read-only"), { code: "permission-denied" }); };
  const docRef = (path) => ({ id: path.split("/").pop(), path, set: readOnly, update: readOnly, delete: readOnly, get: async () => ({ exists: false, data: () => undefined, metadata: full }), onSnapshot: () => () => {} });
  const db = Object.freeze({ collection: (p) => Object.assign(query(p), { path: p, doc: (id) => docRef(`${p}/${id}`), add: readOnly }), doc: docRef });
  window.claude = Object.freeze({ use: async (name) => (name === "db" ? db : null) });
  const es = new EventSource("/events");
  es.addEventListener("change", async (ev) => {
    const cols = new Set([...subs].map((s) => s.q.col));
    const changed = ev.data ? JSON.parse(ev.data) : [...cols];
    await Promise.all([...cols].filter((c) => changed.includes(c)).map((c) => load(c).catch(() => {})));
    for (const s of subs) if (changed.includes(s.q.col)) deliver(s);
  });
  es.onerror = () => { for (const s of subs) s.error?.({ code: "unavailable", message: "lost the board" }); };
})();
