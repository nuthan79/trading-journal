/**
 * Exits: the colour, order and seat of every dot, the groups, the unit, what
 * was kept, and the trades that could not be read, named today and tomorrow.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { exitsBook, exitsShown, exitsUnit, keptClass, keptOverall, keptQuery, keptTest, exitOrder, seatsFor, middleSize,
         exitText, exitStrip, setAsideUnread, tradesLine, KEPT } from "@/lib/pictures";
import { noteUnread, unreadReader } from "@/lib/unread";
import { measurePaths } from "@/lib/measure";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
let n = 0;
/* Entry 100, stop 93: 7% is one R. Every one a day after the last. */
const T = (best, exit, o = {}) => ({ id: `t${String(n++).padStart(5, "0")}`, symbol: "ACME", exchange: "NSE", side: "long", status: "closed", quantity: 10,
  entry_price: 100, exit_price: 100 + exit, stop_loss: 93, stop_source: "recorded", entry_date: "2026-03-02", exit_date: "2026-03-20",
  pct_to: "2026-03-20", best_pct: best, worst_pct: -1, path_to: "2026-03-20", mfe_r: best / 7, mae_r: -0.1, ...o });
const assumed = { stop_source: "assumed", path_to: null, mfe_r: null, mae_r: null };
const view = (rows, unit, older, group) => exitsShown(exitsBook(rows, unit), older, group);
const all = (c) => c.shown + Object.values(c.why).reduce((a, b) => a + b, 0);
const mixed = (k) => Array.from({ length: k }, (_, i) => T(8 + (i * 37) % 90, i % 3 ? ((8 + (i * 37) % 90) * ((i * 13) % 100)) / 100 : -1 - (i % 9)));

test("colour: a loss, 49%, 50%, at entry, sold at its best", () => {
  const c = (best, exit) => KEPT[keptClass(exitsBook([T(best, exit)], "pct").list[0])].id;
  eq(c(20, -1), "loss"); eq(c(100, 49), "some"); eq(c(20, 10), "most", "half is most"); eq(c(20, 0), "some", "at entry is no loss");
  eq(c(20, 20), "most"); eq(c(20, 23), "most", "sold above every close");
  const r = exitsBook([T(14, 7)], "r").list[0]; eq(KEPT[keptClass(r)].id, "most", "half in R too, rounding and all");
});

test("order: worst loss first, then the least kept, and colours never interleave", () => {
  const { dots } = view([T(20, 18), T(20, -2), T(20, 4), T(20, -9), T(20, 12), T(20, 1)], "pct");
  eq(dots.map((p) => Math.round(p.exit)).join(), "-9,-2,1,4,12,18");
  const c = view(mixed(150), "pct").dots.map(keptClass);
  ok(c.every((v, i) => !i || v >= c[i - 1])); eq(new Set(c).size, 3);
});

test("a seat for every trade, none touching, left to right", () => {
  for (const k of [1, 7, 29, 90, 150]) {
    const { seats, dot, inner } = seatsFor(k); eq(seats.length, k);
    let least = Infinity;
    seats.forEach((a, i) => { ok(a.y >= -1e-9 && Math.abs(a.x) <= 1);
      if (i) ok(a.t >= seats[i - 1].t); seats.slice(i + 1).forEach((b) => { least = Math.min(least, Math.hypot(a.x - b.x, a.y - b.y)); }); });
    ok(least >= dot * 2, `${k}: ${least} for dots of ${dot * 2}`); ok(inner > 0.4);
  }
  eq(seatsFor(0).seats.length, 0);
});

test("the words in the middle stay clear of the dots, on a phone too", () => {
  for (const k of [7, 29, 49, 90, 150]) for (const [R, o] of [[330, { most: 46, under: 36, gap: 14 }], [170, { most: 34, under: 26, gap: 10 }]]) {
    const inner = seatsFor(k).inner * R, size = middleSize("Nothing", inner, o);
    ok(Math.hypot((7 * size * 0.56) / 2, o.under + size * 0.74) + o.gap <= inner, `${k} at ${R}`); ok(size > 20);
  }
});

test("groups: an edge belongs to the group above, and they add up to All", () => {
  const g = (r) => view([T(r * 7, 1)], "r").groups.slice(1).findIndex((x) => x.n);
  eq(g(1.99), 0); eq(g(2), 1); eq(g(4.99), 1); eq(g(5), 2);
  const two = [0.1, 0.3, 1.1, 2.3, 7.7, 19.9].map((d) => T(0, 0, { entry_price: 333.3, stop_loss: 333.3 - d, exit_price: 333.3 + 2 * d, mfe_r: 1.2 }));
  eq(view(two, "r").groups[2].n, 6, "2R worked out from prices is 2R");
  for (const unit of ["r", "pct"]) { const [a, ...rest] = view(mixed(90), unit).groups; eq(rest.reduce((s, x) => s + x.n, 0), a.n); }
  const one = view([T(20, 5)], "r", 0, 3); eq(one.group, 0, "an empty group is not stayed in"); eq(one.dots.length, 1);
  ok(/view\.groups\.filter\(\(b\) => b\.n > 0\)/.test(src("components/journal/pictures/Exits.jsx")));
});

test("what was kept is total over total", () => {
  const v = view([T(10, 10), T(90, 37)], "pct"); near(v.kept, 0.47, 1e-9, "not the 71% the two average to");
  eq(view([T(20, 2), T(10, -9)], "pct").kept, null); eq(keptOverall([]), null);
  ok(/view\.kept == null \? "Nothing"/.test(src("components/journal/pictures/Exits.jsx")));
});

test("the unit: R where most stops are real, % where most are not", () => {
  const real = [T(20, 9), T(20, 9)], guess = [T(20, 9, assumed), T(20, 9, assumed)];
  const b = exitsBook([...real, guess[0]]); eq(b.unit, "r"); eq(b.list.length, 2); eq(b.why.noReal, 1);
  ok(/1 has no real stop, so no R\./.test(tradesLine(exitsShown(b).counts)));
  eq(exitsUnit([...real, ...guess]), "r", "exactly half"); eq(exitsUnit([real[0], ...guess]), "pct");
  eq(exitsBook([real[0], ...guess]).list.length, 3, "% leaves none of them out");
  eq(exitsUnit([real[0], ...guess.map((t) => ({ ...t, pct_to: null }))]), "r", "only the measured are asked");
  const s = src("components/journal/pictures/Exits.jsx"); ok(!/useUnit|setUnit/.test(s)); ok(/In %, because these/.test(s));
});

test("a book of 1,200 draws 150, and every figure is of those", () => {
  const rows = mixed(1200), v = view(rows, "pct");
  eq(v.n, 1200); eq(v.dots.length, 150); eq(v.from, 1050); eq(v.to, 1200); eq(v.hasNewer, false);
  const last = new Set(rows.slice(-150).map((t) => t.id)); ok(v.dots.every((p) => last.has(p.id)));
  eq(v.tally.reduce((a, b) => a + b, 0), 150);
  near(v.kept, v.dots.reduce((a, p) => a + p.exit, 0) / v.dots.reduce((a, p) => a + p.best, 0), 1e-12);
  const seen = new Set(); for (let i = 0; i < 8; i++) view(rows, "pct", i).dots.forEach((p) => seen.add(p.id));
  eq(seen.size, 1200, "Older reaches every one, once"); eq(view(rows, "pct", 99).older, 7);
});

test("shown and left out are every row", () => {
  const rows = [...mixed(200), T(3, 1), T(9, 2, { status: "open" }), T(9, 2, { pct_to: null, path_to: null }),
    T(9, 2, { exit_date: "2026-03-02" }), T(20, 9, assumed), T(20, 9, { best_pct: null, mfe_r: null })];
  for (const unit of ["r", "pct"]) for (const older of [0, 1]) for (const g of [0, 1, 2, 3]) {
    const { counts, dots } = view(rows, unit, older, g); eq(all(counts), rows.length, `${unit} ${older} ${g}`); eq(counts.shown, dots.length);
  }
  const line = tradesLine(view(rows, "pct", 0, 1).counts); ok(/1 never got 5% in front\./.test(line)); ok(/in the other groups\./.test(line)); ok(/older or newer than these\./.test(line));
});

test("a count opens exactly its own trades, and still does tomorrow", () => {
  const rows = [...mixed(400), T(3, 1), T(20, 9, assumed)];
  for (const unit of ["r", "pct"]) for (const [older, g] of [[0, 0], [1, 0], [0, 2]]) {
    const v = view(rows, unit, older, g);
    KEPT.forEach((_, c) => {
      if (!v.tally[c]) return;
      const q = Object.fromEntries(new URLSearchParams(keptQuery(v, unit, c)));
      const got = [...rows, T(40, -3, { exit_date: "2026-04-20" })].filter(keptTest(q).has).map((t) => t.id).sort().join();
      eq(got, v.dots.filter((p) => keptClass(p) === c).map((p) => p.id).sort().join(), `${unit} ${older} ${g} ${c}`);
    });
  }
  eq(keptTest({ kept: "junk" }), null); eq(keptTest({}), null);
  const s = src("components/journal/Trades.jsx");
  ok(/if \(keptOnly\) r = r\.filter\(keptOnly\.has\)/.test(s)); ok(/setPicView\(TABLE\); onKept\?\.\(null\)/.test(s));
});

test("the picked trade: its words, and labels that never overlap or leave", () => {
  const p = (b, e, u = "r") => exitsBook([T(b * (u === "r" ? 7 : 1), e * (u === "r" ? 7 : 1))], u).list[0];
  eq(exitText(p(33.7, 17.2), "r"), "gave back 16.5R of 33.7R"); eq(exitText(p(0.7, -1), "r"), "was up +0.7R, ended in loss");
  eq(exitText(p(3, 3), "r"), "sold at its best"); eq(exitText(p(20, 9, "pct"), "pct"), "gave back 11.0% of 20.0%");
  for (const W of [310, 700, 1180]) for (const [b, e] of [[33.7, 17.2], [0.7, -1], [3, 3], [2, 0], [2, 0.1], [0.5, -9], [4, 3.9], [90, 0.2]]) {
    const { labels } = exitStrip(p(b, e), "r", W);
    labels.forEach((l, i) => { ok(l.x0 >= 0 && l.x1 <= W, `${l.id} ${W}`);
      labels.slice(i + 1).forEach((o) => ok(l.row !== o.row || l.x1 < o.x0 || o.x1 < l.x0, `${l.id}/${o.id} ${b} ${e} ${W}`)); });
  }
});

/* ---- trades that could not be read ---------------------------------- */

const store = new Map();
const remembering = () => { store.clear(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }; };

test("an unreadable trade is named with its reason, after a reload too", () => {
  remembering();
  const dead = T(9, 2, { symbol: "GONE", pct_to: null }), fresh = T(9, 2, { symbol: "NEW", pct_to: null });
  const split = T(9, 2, { symbol: "SPLIT", best_pct: null });
  noteUnread({ failed: [{ t: dead, why: "HTTP 404" }] });
  const s = setAsideUnread(exitsShown(exitsBook([dead, fresh, split, T(20, 10)], "pct")).counts, unreadReader());
  eq(s.why.unmeasured, 1, "only the one nobody asked about"); eq(s.failed.length, 1); eq(s.failed[0], dead);
  const line = tradesLine(s);
  ok(/2 could not be read: GONE \(the price source has nothing under this name\); SPLIT \(its price history does not match/.test(line), line);
  eq(s.shown + Object.values(s.why).reduce((a, b) => a + b, 0) + s.unread.reduce((a, g) => a + g.symbols.length, 0), 4);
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
  ok(/again\.size > 0 && \(\s*<button[^>]*onClick=\{\(\) => start\(ask\.failed/.test(f));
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
