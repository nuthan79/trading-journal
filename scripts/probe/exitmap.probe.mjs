/**
 * The exit map: what a trade kept of its best, the loss band, the range, and
 * the trades that could not be read, named today and tomorrow.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { exitMap, shareKept, hangOf, keptOverall, logTicks, bestBins, setAsideUnread, tradesLine } from "@/lib/pictures";
import { noteUnread, unreadReader } from "@/lib/unread";
import { measurePaths } from "@/lib/measure";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
let n = 0;
/* Entry 100, stop 93: 7% is one R. */
const T = (best, exit, o = {}) => ({ id: `t${n++}`, symbol: "ACME", exchange: "NSE", side: "long", status: "closed", quantity: 10,
  entry_price: 100, exit_price: 100 + exit, stop_loss: 93, stop_source: "recorded", entry_date: "2026-03-02", exit_date: "2026-03-20",
  pct_to: "2026-03-20", best_pct: best, worst_pct: -1, path_to: "2026-03-20", mfe_r: best / 7, mae_r: -0.1, ...o });
const one = (t, unit) => exitMap([t], unit).points[0];
const total = (m) => m.points.length + Object.values(m.why).reduce((a, b) => a + b, 0);

test("half kept is 50%, sold at the best is 100%, a loss is in the band", () => {
  const half = one(T(20, 10), "pct"), top = one(T(20, 20), "pct"), loss = one(T(20, -10), "pct");
  eq(shareKept(half), 0.5); eq(hangOf(half, "pct").at, 0.5);
  eq(shareKept(top), 1); eq(hangOf(top, "pct").at, 0);
  eq(shareKept(one(T(20, 23), "pct")), 1, "sold above every close is still 100%");
  eq(shareKept(loss), null, "not a negative share"); eq(hangOf(loss, "pct").at, 1.5);
  eq(hangOf(one(T(20, 0), "pct"), "pct").at, 1, "flat is on the entry line");
});

test("one R lost is on the dotted line, and past the band is parked", () => {
  const h = hangOf(one(T(20, -7), "r"), "r"); near(h.at, 1.5, 1e-9); eq(h.past, false);
  const deep = hangOf(one(T(20, -40), "r"), "r"); eq(deep.at, 2); eq(deep.past, true);
});

test("the same trade keeps the same share in % and in R", () => {
  for (const [b, e] of [[20, 10], [35, 28], [14, 3]]) near(shareKept(one(T(b, e), "pct")), shareKept(one(T(b, e), "r")), 1e-9);
});

test("shown and left out are every row, the ones never in front among them", () => {
  const rows = [T(20, 10), T(3, 1), T(4.9, -5), T(9, 2, { status: "open" }), T(9, 2, { pct_to: null, path_to: null })];
  const p = exitMap(rows, "pct"), r = exitMap(rows, "r");
  eq(p.points.length, 1); eq(p.why.low, 2); eq(total(p), 5); eq(r.why.low, 1, "4.9% is 0.7R here"); eq(total(r), 5);
  ok(/2 never got 5% in front\./.test(tradesLine(p))); ok(/1 never got half an R in front\./.test(tradesLine(r)));
});

test("what was kept is money over money, and never below nothing", () => {
  const pts = exitMap([T(20, 10), T(80, 60), T(100, -20)], "pct").points;
  near(keptOverall(pts), 50 / 200, 1e-9); eq(keptOverall(exitMap([T(20, 2), T(10, -9)], "pct").points), null);
  ok(/"nothing overall"/.test(src("components/journal/pictures/ExitMap.jsx")));
});

test("ticks are round and apart; the bins hold every trade once", () => {
  const t = logTicks(0.5, 34, 1200); ok([1, 2, 5, 10, 20].every((v) => t.includes(v)), t.join());
  const at = (v) => (Math.log(v / 0.5) / Math.log(68)) * 1200;
  t.slice(1).forEach((v, i) => ok(at(v) - at(t[i]) >= 56));
  ok(logTicks(2, 2.3, 300).length > 0, "a tight zoom still has one");
  const pts = exitMap([T(5, 1), T(20, -3), T(80, 60)], "pct").points;
  const b = bestBins(pts, 5, 80, 36);
  eq(b.reduce((a, v) => a + v.won + v.lost, 0), 3); eq(b[35].won, 1); eq(b.reduce((a, v) => a + v.lost, 0), 1);
});

/* ---- trades that could not be read ---------------------------------- */

const store = new Map();
const remembering = () => { store.clear(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }; };

test("an unreadable trade is named with its reason, after a reload too", () => {
  remembering();
  const dead = T(9, 2, { symbol: "GONE", pct_to: null }), fresh = T(9, 2, { symbol: "NEW", pct_to: null });
  const split = T(9, 2, { symbol: "SPLIT", best_pct: null });
  noteUnread({ failed: [{ t: dead, why: "HTTP 404" }] });
  const s = setAsideUnread(exitMap([dead, fresh, split, T(20, 10)], "pct"), unreadReader());
  eq(s.why.unmeasured, 1, "only the one nobody asked about"); eq(s.failed.length, 1); eq(s.failed[0], dead);
  const line = tradesLine(s);
  ok(/2 could not be read: GONE \(the price source has nothing under this name\); SPLIT \(its price history does not match/.test(line), line);
  eq(s.points.length + Object.values(s.why).reduce((a, b) => a + b, 0) + s.unread.reduce((a, g) => a + g.symbols.length, 0), 4);
});

test("reading it, or correcting the trade, makes it new again", () => {
  remembering();
  const t = T(9, 2, { pct_to: null });
  noteUnread({ failed: [{ t, why: "no bars" }] }); ok(unreadReader()(t));
  eq(unreadReader()({ ...t, symbol: "RENAMED" }), null);
  noteUnread({ read: [t] }); eq(unreadReader()(t), null);
  globalThis.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  noteUnread({ failed: [{ t, why: "x" }] }); eq(unreadReader()(t), null, "blocked storage costs the memory only");
});

test("Measure them goes when only failed trades are left, and Try again takes just those", () => {
  const f = src("components/journal/pictures/TradeFrame.jsx");
  ok(/\{\(waiting > 0 \|\| busy\) && \(\s*<button/.test(f)); ok(/start\(rows\.filter\(\(t\) => !again\.has\(t\)\)/.test(f));
  ok(/again\.size > 0 && \(\s*<button[^>]*onClick=\{\(\) => start\(said\.failed/.test(f));
  ok(/noteUnread\(result\)/.test(f));
});

test("a pass says which trades failed, and a refusal is not one of them", async () => {
  const was = globalThis.fetch;
  const rows = ["DEAD", "BUSY", "FINE"].map((symbol) => T(9, 2, { symbol, pct_to: null, path_to: null }));
  const bars = Array.from({ length: 18 }, (_, i) => ({ d: `2026-03-${String(i + 2).padStart(2, "0")}`, o: 100, h: 104, l: 96, c: 101 }));
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ bars: { "FINE:NSE": bars }, error: null,
    skipped: [{ key: "DEAD:NSE", why: "HTTP 404" }, { key: "BUSY:NSE", why: "HTTP 429" }] }) });
  const r = await measurePaths(rows, null, { pct: true });
  globalThis.fetch = was;
  eq(r.failed.map((f) => `${f.t.symbol} ${f.why}`).join(), "DEAD HTTP 404"); eq(r.read.map((t) => t.symbol).join(), "FINE");
});
