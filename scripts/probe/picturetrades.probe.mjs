/**
 * Flight paths, Exit map and Bars: every row drawn or counted, best never
 * below the exit, tranches weighted, and the target slider's arithmetic.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { exitOf, tradePoints, tradesLine, latestFlights, flightOf, atTarget, targetResult, targetRange,
         newestFirst, gaveBackMost, inUnit } from "@/lib/pictures";
import { windowsFor } from "@/lib/flightBars";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const FILES = ["FlightPaths", "ExitMap", "Bars"].map((f) => src(`components/journal/pictures/${f}.jsx`));

let n = 0;
const T = (o = {}) => ({ id: `t${n++}`, symbol: "ACME", exchange: "NSE", side: "long", status: "closed",
  quantity: 100, entry_price: 100, exit_price: 110, stop_loss: 90, stop_source: "assumed",
  entry_date: "2026-03-02", exit_date: "2026-03-10", pct_to: "2026-03-10", best_pct: 14, worst_pct: -3, ...o });

test("a sale in tranches is one exit, weighted by quantity", () => {
  const exits = [{ quantity: 90, price: 110 }, { quantity: 10, price: 200 }];
  near(exitOf(T({ exits, exit_price: 200 })), 19, 1e-9);
  near(exitOf(T({ side: "short", exits, exit_price: 200 })), -19, 1e-9, "a short, mirrored");
  near(exitOf(T()), 10, 1e-9, "no tranches: the row's own exit");
});

test("best is never below the exit, nor worst above it", () => {
  const { points: [hi, lo] } = tradePoints([T({ exit_price: 120 }), T({ exit_price: 90 })]);
  eq(hi.best, 20, "sold above every close"); eq(hi.gave, 0);
  eq(lo.worst, -10, "sold below every close"); near(lo.gave, 24, 1e-9);
});

test("% covers an assumed stop; R does not, and reads only its own columns", () => {
  const assumed = T(), real = T({ stop_source: "recorded", path_to: "2026-03-10", mfe_r: 1.4, mae_r: -0.3 });
  eq(tradePoints([assumed, real]).points.length, 2);
  const r = tradePoints([assumed, real], "r");
  eq(r.points.length, 1); eq(r.points[0].best, 1.4); near(r.points[0].exit, 1, 1e-9); eq(r.why.stop, 1);
});

test("drawn plus every reason is the trades in rows", () => {
  const rows = [T(), T({ pct_to: null }), T({ exit_date: "2026-03-02" }), T({ status: "open", exit_date: null }),
    T({ entry_date_source: "assumed" }), T({ entry_price: 0 }), T({ exchange: "NYSE" , pct_to: null }), T({ best_pct: null })];
  for (const unit of ["pct", "r"]) {
    const { points, why, total } = tradePoints(rows, unit);
    eq(points.length + Object.values(why).reduce((a, b) => a + b, 0), rows.length, unit); eq(total, rows.length);
  }
  const { points, why } = tradePoints(rows);
  eq(points.length, 1); eq(why.unmeasured, 1); eq(why.sameDay, 1); eq(why.open, 1);
  eq(tradesLine({ shown: 840, total: 1212, why: { unmeasured: 340, sameDay: 32 } }),
    "840 of 1,212 shown. 340 not measured yet. 32 bought and sold the same day.");
});

test("flight paths: the latest twenty, and every other row counted", () => {
  const day = (i) => `2026-05-${String(i + 1).padStart(2, "0")}`;
  const rows = Array.from({ length: 25 }, (_, i) => T({ id: `f${i}`, entry_date: "2026-04-01", exit_date: day(i) }));
  rows.push(T({ entry_date: "2026-05-30", exit_date: "2026-05-30" }), T({ status: "open", exit_date: null }));
  const p = latestFlights(rows);
  eq(p.latest, 20); eq(p.draw.length, 19, "one of the twenty was same-day"); eq(p.draw[0].id, "f24");
  eq(p.draw.length + p.older + Object.values(p.why).reduce((a, b) => a + b, 0), rows.length);
});

const closes = [["2026-03-03", 4], ["2026-03-04", 12], ["2026-03-05", 6], ["2026-03-10", 60]].map(([d, pct]) => ({ d, pct }));

test("a path starts at entry and ends at the exit, not at the close after it", () => {
  const f = flightOf(T(), closes);
  eq(f.pts.map((p) => p.join(":")).join(" "), "0:0 1:4 2:12 3:6 4:10");
  eq(flightOf(T(), []), null); eq(flightOf(T(), null), null);
});

test("target: touched trades get it, untouched ones keep their own exit", () => {
  const up = flightOf(T(), closes), flat = flightOf(T({ exit_price: 95 }), [{ d: "2026-03-03", pct: 1 }]);
  const a = atTarget(up, 10); eq(a.hit, true); eq(a.value, 10, "filled at the target, not at the close of 12"); eq(a.at, 2);
  const b = atTarget(flat, 10); eq(b.hit, false); eq(b.value, -5);
  eq(atTarget(up, 13).value, 10, "the exit day's close of 60 was after the sale");
  near(targetResult([up, flat], 8), 1.5, 1e-9, "% averages"); near(targetResult([up, flat], 8, "r"), 3, 1e-9, "R totals");
  near(targetResult([up, flat], null), 2.5, 1e-9);
});

test("the slider's range is the data's, and one runaway does not own it", () => {
  const mk = (best) => ({ exit: 1, pts: [[0, 0], [1, best], [2, 1]] });
  const r = targetRange([mk(12), mk(30)]); ok(r.max > 30 && r.max < 33, `${r.max}`); eq(targetRange([mk(-2)]), null);
  const wild = targetRange([...Array.from({ length: 19 }, (_, i) => mk(5 + i)), mk(500)]);
  ok(wild.max < 30, `${wild.max}`);
});

test("sorting, and figures in their own unit", () => {
  const pts = tradePoints([T({ symbol: "A" }), T({ symbol: "B", exit_date: "2026-04-01", best_pct: 11 })]).points;
  eq([...pts].sort(newestFirst)[0].symbol, "B"); eq([...pts].sort(gaveBackMost)[0].symbol, "A");
  eq(inUnit(-1.234, "r"), "−1.23R"); eq(inUnit(5.55), "+5.5%"); eq(inUnit(-0.001), "0.0%");
});

test("one price request a listing, none for what is already held", () => {
  const a = T(), b = T({ entry_date: "2026-01-05", exit_date: "2026-01-20" });
  const [w, ...rest] = windowsFor([a, b], new Map());
  eq(rest.length, 0); eq(w.from, "2026-01-05"); eq(w.to, "2026-03-10");
  eq(windowsFor([a], new Map([[w.key, { from: "2026-01-05", to: "2026-03-10" }]])).length, 0);
  eq(windowsFor([b], new Map([[w.key, { from: "2026-03-02", to: "2026-03-10" }]])).length, 1);
});

test("the pictures draw rows, and measuring waits for the button", () => {
  ok(/<PictureCard view=\{chosenView\} rows=\{rows\}/.test(src("components/journal/Trades.jsx")));
  for (const f of FILES) { ok(/\{ rows[,\s}]/.test(f)); ok(!/useJournal|measurePaths/.test(f)); }
  const frame = src("components/journal/pictures/TradeFrame.jsx");
  eq((frame.match(/start\(rows/g) || []).length, 1); ok(/onClick=\{\(\) => start\(rows/.test(frame));
  ok(!/useEffect/.test(frame));
  ok(/pct: unit !== "r"/.test(frame), "the % button never writes an R column");
  eq((frame.match(/On daily closing prices/g) || []).length, 1);
});
