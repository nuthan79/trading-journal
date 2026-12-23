/**
 * Paths: the window on the strip, the typical lines, every row placed once,
 * and prices asked for slowly enough not to be refused.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { historyOf, windowAt, quietList, typicalLine, tallyOf, pathCounts, tradesLine, QUIET } from "@/lib/pictures";
import { loadFlightBars, waitFor, askAgain, PACE } from "@/lib/flightBars";

const pic = readFileSync(new URL("../../src/components/journal/pictures/FlightPaths.jsx", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const day = (i) => new Date(Date.UTC(2025, 0, 6 + i)).toISOString().slice(0, 10);
let n = 0;
const T = (i, exit = 5, o = {}) => ({ id: `t${n++}`, symbol: `S${i}`, exchange: "NSE", side: "long", status: "closed", quantity: 10,
  entry_price: 100, exit_price: 100 + exit, stop_loss: 93, stop_source: "recorded", entry_date: day(i), exit_date: day(i + 9), pct_to: day(i + 9), ...o });
const total = (c) => c.shown + Object.values(c.why).reduce((a, b) => a + b, 0);

test("the window: at the start, at the end, and with fewer trades than its size", () => {
  const w = (...a) => { const { from, to } = windowAt(...a); return `${from}-${to}`; };
  eq(w(154, 20), "134-154", "the latest by default"); eq(w(154, 20, 0), "0-20");
  eq(w(154, 20, -7), "0-20", "never off the start"); eq(w(154, 20, 150), "134-154", "never off the end");
  eq(w(7, 20), "0-7"); eq(w(7, 20, 5), "0-7"); eq(w(154, Infinity), "0-154"); eq(w(0, 20), "0-0");
});

test("the strip: every closed trade by exit date, and a reason for the rest", () => {
  const rows = [T(5, 4), T(1, -3), T(3, 2, { exit_date: day(3) }), T(2, 1, { status: "open" }), T(4, 1, { stop_source: "assumed" }),
    T(4, 1, { entry_price: 0 }), T(6, 9, { entry_date_source: "assumed", stop_source: "assumed" })];
  const h = historyOf(rows, "pct"), r = historyOf(rows, "r");
  eq(h.list.map((e) => e.v).join(), "2,-3,1,4,9"); eq(h.list[0].gap, "sameDay", "a bar and no path");
  eq(h.list.length + h.why.open + h.why.price, 7);
  eq(r.why.stop, 2, "an assumed stop, whatever its date"); eq(r.list.length, 3); near(r.list[1].v, -3 / 7, 1e-9);
});

const flight = (...v) => ({ pts: v.map((x, i) => [i, x]), sessions: v.length - 1 });

test("the typical line is the middle trade, and a closed one holds its result", () => {
  /* Nine quick trades that ended at 5, and two that ran on. */
  const short = Array.from({ length: 9 }, () => flight(0, 2, 5)), runs = [flight(0, 1, 2, 40, 80), flight(0, 1, 2, 50, 90)];
  const l = typicalLine([...short, ...runs], 4);
  eq(l.length, 5); eq(l[2][1], 5); eq(l[4][1], 5, "not 85, which is what the two still open would say");
  eq(typicalLine([...Array.from({ length: 5 }, () => flight(0, 1)), ...Array.from({ length: 5 }, () => flight(0, 3))], 1)[1][1], 2, "even: the two middle ones");
});

test("no typical line from fewer than ten", () => {
  eq(typicalLine(Array.from({ length: 9 }, () => flight(0, 1))), null); ok(typicalLine(Array.from({ length: 10 }, () => flight(0, 1))));
});

test("shown plus left out is every row, wherever the window is", () => {
  const rows = Array.from({ length: 260 }, (_, i) => T(i, i % 3 ? 4 : -4, i % 10 === 5 ? { pct_to: null } : {}));
  rows.push(T(3, 1, { status: "open" }), T(400, 2, { exit_date: day(400) }));
  const h = historyOf(rows), m = new Map(h.list.slice(100, 240).map((e, i) => [e.id, i % 50 === 7 ? "mismatch" : flight(0, e.v)]));
  for (const [size, at] of [[20, null], [40, 0], [40, 110], [Infinity, null]]) for (const kind of ["all", "win", "lose"]) for (const coming of [true, false]) {
    const c = pathCounts(h, windowAt(h.list.length, size, at), kind, m, coming);
    eq(total(c), rows.length, `${size} ${at} ${kind}`); eq(c.drawn.length, c.shown);
    ok(tradesLine(c).startsWith(`${c.shown} of 262 shown.`));
  }
  const all = pathCounts(h, windowAt(h.list.length, Infinity), "all", m);
  ok(all.why.far > 0 && all.why.unmeasured > 0 && all.why.sameDay === 1);
});

test("the sentence: R is totalled, % averaged", () => {
  const e = [{ v: 4 }, { v: -1 }, { v: 0 }];
  eq(tallyOf(e, "r").sum, 3); eq(tallyOf(e, "pct").sum, 1); eq(tallyOf(e).won, 1); eq(tallyOf(e).lost, 2);
});

/* ---- asking for prices ---------------------------------------------- */

test("the quiet loading: measured trades only, from the latest 200", () => {
  const rows = Array.from({ length: 300 }, (_, i) => T(i, 5, i % 4 === 0 ? { pct_to: null } : {}));
  const q = quietList(historyOf(rows).list);
  eq(QUIET, 200); eq(q.length, 150); ok(q.every((t) => t.pct_to)); eq(q[0].symbol, "S299", "latest first");
  ok(q.every((t) => Number(t.symbol.slice(1)) >= 100), "nothing before the latest 200");
  eq(quietList(historyOf([T(1, 5, { pct_to: null, path_to: day(9) })]).list).length, 1, "measured in R counts");
});

/* A clock that only moves when somebody waits. */
let clock = 1e6, wants = [], open = 0, most = 0;
const opts = { now: () => clock, sleep: async (ms) => { clock += ms; } };
const serve = (answer) => { globalThis.fetch = async (u, init) => {
  open++; most = Math.max(most, open); await null; await null;
  const want = JSON.parse(init.body).want; wants.push({ at: clock, n: want.length }); open--;
  return answer(want, wants.length); }; };
const good = (want) => ({ ok: true, status: 200, json: async () => ({ error: null, skipped: [],
  bars: Object.fromEntries(want.map((w) => [`${w.symbol}:${w.exchange}`, [{ d: w.from, o: 1, h: 1, l: 1, c: 1 }]])) }) });
const fresh = (tag, k) => Array.from({ length: k }, (_, i) => T(i, 5, { symbol: `${tag}${i}` }));
const reset = () => { clock += 1e6; wants = []; most = 0; askAgain(); };

test("twelve a call, one call at a time, and well inside thirty a minute", async () => {
  const was = globalThis.fetch; reset(); serve(good);
  eq(await loadFlightBars(fresh("A", 200), { ...opts, quiet: true }), null);
  eq(wants.length, 17); ok(wants.every((w) => w.n <= 12)); eq(most, 1);
  for (const w of wants) ok(wants.filter((o) => o.at >= w.at && o.at < w.at + 60_000).length <= PACE.quiet);
  ok(PACE.window < 30 && PACE.quiet < PACE.window);
  eq(waitFor([0, 10, 20], 50, 3), 59_950); eq(waitFor([0, 10], 50, 3), 0);
  globalThis.fetch = was;
});

test("a refusal stops it, keeps what came, and nothing else is asked", async () => {
  const was = globalThis.fetch; reset();
  serve((want, k) => (k < 3 ? good(want) : { ok: false, status: 429, json: async () => ({ error: "Too many history requests." }) }));
  const rows = fresh("B", 100); let batches = 0;
  eq(await loadFlightBars(rows, { ...opts, quiet: true, onBatch: () => { batches++; } }), "Too many history requests.");
  eq(wants.length, 3);
  eq(await loadFlightBars(fresh("C", 5), opts), "Too many history requests.", "the window is refused too"); eq(wants.length, 3);
  reset(); serve(good); await loadFlightBars(rows, opts);
  eq(wants.reduce((a, w) => a + w.n, 0), 76, "the 24 that came are not asked for again");
  globalThis.fetch = was;
});

test("the window and the quiet loading never ask at the same moment", async () => {
  const was = globalThis.fetch; reset(); serve(good);
  await Promise.all([loadFlightBars(fresh("G", 40), opts), loadFlightBars(fresh("H", 40), opts)]);
  eq(wants.length, 8); eq(most, 1); globalThis.fetch = was;
});

test("one symbol refused is a refusal; one with nothing is not", async () => {
  const was = globalThis.fetch; reset();
  serve((want) => ({ ok: true, status: 200, json: async () => ({ bars: {}, error: null, skipped: [{ key: `${want[0].symbol}:NSE`, why: "HTTP 429" }] }) }));
  ok(/asking us to wait/.test(await loadFlightBars(fresh("D", 30), opts))); eq(wants.length, 1);
  reset(); serve((want) => ({ ok: true, status: 200, json: async () => ({ bars: {}, error: null, skipped: want.map((w) => ({ key: `${w.symbol}:NSE`, why: "HTTP 404" })) }) }));
  const dead = fresh("E", 5); eq(await loadFlightBars(dead, opts), null); await loadFlightBars(dead, opts);
  eq(wants.length, 1, "and is not asked for again every time the window passes");
  globalThis.fetch = was;
});

test("abandoned, it stops before the next call", async () => {
  const was = globalThis.fetch; reset(); serve(good);
  let live = true;
  await loadFlightBars(fresh("F", 60), { ...opts, alive: () => live, onBatch: () => { live = false; } });
  eq(wants.length, 1); globalThis.fetch = was;
});

test("nothing is asked while it plays or before it settles, and unmeasured trades wait for the button", () => {
  ok(/if \(playing \|\| measuring\) return undefined;/.test(pic)); ok(/setTimeout\(go, moving\.current \? SETTLE : 0\)/.test(pic));
  ok(/loadFlightBars\(quiet, \{ quiet: true/.test(pic)); ok(/const quiet = useMemo\(\(\) => quietList\(list\)/.test(pic));
  ok(/everything \? \[\]/.test(pic), "All asks only through the quiet loading");
  ok(!/measurePaths/.test(pic)); eq((pic.match(/loadFlightBars\(/g) || []).length, 2);
});
