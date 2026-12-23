/**
 * Hanging and Lanes: one mark a stock, from the figures the table
 * already has, and every stock either drawn or counted.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { holdingMarks, holdingsShown, holdingsLine, ifSold, axisRange, ticks, placeLabels, parkedLine,
         highOf, fallBack, fallText, laneTop, journeyAt, clearOf } from "@/lib/pictures";
import { deploymentSeries } from "@/lib/deployment";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/* A Holdings row, with the fields the table's own useMemo puts on it. */
const row = (o = {}) => {
  const r = { symbol: "ACME", side: "long", entry_price: 100, stop: 90, stop_loss: 90, stop_source: "recorded",
              mark: 80, qtyOpen: 10, days: 40, ...o };
  const dir = r.side === "short" ? -1 : 1;
  const riskPerShare = Math.abs(r.entry_price - r.stop);
  return { riskPerShare, buyValue: r.entry_price * r.qtyOpen, liveExposure: r.mark * r.qtyOpen,
           unrealisedPnl: (r.mark - r.entry_price) * dir * r.qtyOpen,
           atR: ((r.mark - r.entry_price) * dir) / riskPerShare,
           changePct: ((r.mark - r.entry_price) / r.entry_price) * 100 * dir,
           openRiskAmt: riskPerShare * r.qtyOpen, unknownRisk: r.stop == null, riskFree: false,
           breached: dir > 0 ? r.mark <= r.stop : r.mark >= r.stop, ...r };
};

test("a stock bought once carries its row's own figures, untouched", () => {
  /* Values nobody could arrive at by working them out again. */
  const [m] = holdingMarks([row({ atR: 1.234, changePct: 5.678, unrealisedPnl: 91, riskPerShare: 0, buyValue: 0 })]);
  eq(m.atR, 1.234); eq(m.changePct, 5.678); eq(m.unrealised, 91); eq(m.days, 40); eq(m.lots, 1);
});

test("several buys are one mark, added up as the table's grouped row adds them", () => {
  const a = row(), b = row({ entry_price: 200, stop: 180, mark: 80, qtyOpen: 30, days: 9 });
  const marks = holdingMarks([a, b]);
  eq(marks.length, 1);
  const [m] = marks;
  eq(m.invested, 1000 + 6000); eq(m.unrealised, -200 - 3600); eq(m.worth, 3200); eq(m.days, 40, "the oldest buy");
  /* −2R on ₹100 of risk and −6R on ₹600: money lost over money risked. */
  near(m.atR, -3800 / 700, 1e-9); near(m.changePct, -3800 / 7000 * 100, 1e-9);
  eq(m.planned, 700); eq(m.beyond, 100 + 3000);
});

test("one buy without a stop, and the stock has no R", () => {
  const [m] = holdingMarks([row(), row({ stop: null, stop_loss: null, riskPerShare: 5, atR: 2, openRiskAmt: NaN })]);
  eq(m.everyStop, false); ok(Number.isNaN(m.atR)); ok(Number.isNaN(m.stopPct));
});

test("an assumed stop on any buy is said", () => {
  eq(holdingMarks([row(), row({ stop_source: "assumed" })])[0].assumed, true);
  eq(holdingMarks([row()])[0].assumed, false);
  ok(/m\.assumed && <span className="pic-as">stop assumed/.test(src("components/journal/pictures/HoldingBar.jsx")));
  ok(/<HoldingBar m=/.test(src("components/journal/pictures/Lanes.jsx")));
});

test("drawn plus left out is every holding, one reason each", () => {
  const rows = [row(), row({ symbol: "NP", mark: NaN, stop: null, days: NaN }),
    row({ symbol: "NS", stop: null, atR: NaN }), row({ symbol: "ND", days: NaN })];
  const marks = holdingMarks(rows);
  for (const [view, want] of [["lanes", "2,1,1"], ["hanging", "3,1,0"]]) {
    const { shown, why, total } = holdingsShown(marks, view);
    eq([shown.length, why.price, why.stop].join(), want, view);
    eq(shown.length + why.price + why.stop, total, view);
  }
  ok(/2 of 4 shown\. Left out: 1 with no price, 1 without a stop on every buy\./
    .test(holdingsLine(holdingsShown(marks, "lanes"))));
});

test("if you sold: cash, the loss made real, and capital before and after", () => {
  const [a, b] = holdingMarks([row({ qtyOpen: 100 }), row({ symbol: "B", mark: 120, qtyOpen: 50 })]);
  const now = { deployed: 15000, capital: 50000 };
  const s = ifSold([a], now);
  eq(s.cash, 8000); eq(s.pnl, -2000); eq(s.before, 30);
  near(s.after, 5000 / 48000 * 100, 1e-9, "the loss comes out of capital too");
  const all = ifSold([a, b], now);
  eq(all.after, 0); eq(all.cash, 14000); eq(all.pnl, -1000);
  eq(ifSold([a], null).before, null, "no account size, no claim"); eq(ifSold([a], null).after, null);
});

test("before is what Performance's Today tile says", () => {
  const t = { status: "open", entry_price: 100, quantity: 100, entry_date: "2026-01-05", stop_loss: 90, exits: [] };
  const cur = deploymentSeries([t], { openingCapital: 40000 }).current;
  eq(ifSold([], cur).before, cur.pct); eq(Math.round(cur.pct), 25);
  ok(/deploymentSeries\(all, \{ openingCapital: funded, flows \}\)\?\.current/.test(src("app/(app)/holdings/page.jsx")));
});

test("picking a column saves nothing", () => {
  const s = src("components/journal/pictures/Hanging.jsx") + src("lib/pictures.js");
  ok(!/lib\/db"|\.\/db"|apiFetch|fetch\(|localStorage|on(Exit|Edit|Delete|Save)/.test(s));
  ok(/Before charges and tax/.test(s));
});

test("an axis stops at the crowd only when something is far outside it", () => {
  eq(axisRange([1, 2, 3]).hi, 3, "a handful reaches its furthest");
  const crowd = Array.from({ length: 200 }, (_, i) => i / 10);
  const r = axisRange([...crowd, 400, 900]);
  ok(r.hi < 25 && r.hi > 18, `${r.hi}`); eq(r.lo, 0);
  eq(axisRange([-70, -60, -50, -30, -20, -10, -5, 5, 13, 34]).hi, 34, "not far out beside losers this deep");
  const t = ticks(-12, 60, 5); ok(t.includes(0) && t.every((v) => v >= -12 && v <= 60), t.join());
  eq(parkedLine([]), ""); ok(/2 past the end of the scale: A, B\./.test(parkedLine(["A", "B"])));
});

test("no two names overlap, however many land on one spot", () => {
  const pts = Array.from({ length: 30 }, (_, i) => ({ id: `S${i}`, text: `SYMBOL${i}`, r: 6, must: i === 7,
    x: 300 + (i % 6) * 9, y: 200 + (i % 5) * 7 }));
  const at = placeLabels(pts, { width: 700, height: 400 });
  ok(at.has("S7"), "the selected one is always named");
  ok(at.size > 2 && at.size < 30, `${at.size} fitted`);
  const boxes = pts.filter((p) => at.has(p.id)).map((p) => {
    const l = at.get(p.id), w = p.text.length * 8;
    const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
    return [x0, x0 + w, l.y - 11, l.y + 3];
  });
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) =>
    ok(!(a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2]), "two names overprint")));
});

/* ---- the high ------------------------------------------------------ */

test("the high is the best anything has seen, over the row's own risk", () => {
  const near1 = (o, want, why) => { const h = highOf(row(o)); near(h.r, want, 1e-9, why); eq(h.known, true, why); };
  near1({ mark: 105, peak_mark: 130, mfe_r: 2.2 }, 3, "peak_mark above mfe_r");
  near1({ mark: 105, peak_mark: 115, mfe_r: 2.2 }, 2.2, "peak_mark below mfe_r");
  near1({ side: "short", stop: 110, stop_loss: 110, mark: 95, peak_mark: 70 }, 3, "a short's best is its lowest");
  near1({ side: "short", stop: 110, stop_loss: 110, mark: 95, peak_mark: 104, mfe_r: 0.1 }, 0.5, "and it is never below now");
  near1({ mark: 125, peak_mark: 110 }, 2.5, "the price now can be the best yet");
  /* A row whose risk is not entry to stop: both are turned into its R. */
  near1({ mark: 105, riskPerShare: 20, atR: 0.25, mfe_r: 3 }, 1.5, "the price mfe_r stands for, over this risk");
});

test("with only the price now there is no high, and it is not at one", () => {
  const h = highOf(row({ mark: 130 })); eq(h.known, false);
  const [m] = holdingMarks([row({ mark: 130 })]);
  eq(m.highKnown, false); ok(Number.isNaN(m.highR)); eq(fallBack(m).state, "none"); eq(fallText(fallBack(m)), "");
  eq(highOf(row({ mark: 11, peak_mark: 1300, split_adjusted_to: "2026-05-01" })).known, false, "a peak in the old shares");
  ok(/no high recorded yet/.test(src("components/journal/pictures/HoldingBar.jsx")));
});

test("two buys: the high is weighted by risk, as now is", () => {
  const a = row({ mark: 105, peak_mark: 130 }), b = row({ entry_price: 110, stop: 90, stop_loss: 90, mark: 105, peak_mark: 130, qtyOpen: 30 });
  const [m] = holdingMarks([a, b]);
  near(m.highR, (3 * 100 + 1 * 600) / 700, 1e-9); near(m.atR, (0.5 * 100 - 0.25 * 600) / 700, 1e-9);
  ok(m.highR >= m.atR);
  eq(holdingMarks([a, row({ mark: 105 })])[0].highKnown, false, "one buy with none, and the stock has none");
});

test("gave back, fell, and at its high", () => {
  const f = (atR, highR) => fallBack({ atR, highR, highKnown: true });
  eq(fallText(f(4, 5.6)), "gave back 1.6R"); near(f(1.15, 2.3).share, 50, 1e-9);
  eq(fallText(f(-3.99, 1.6)), "fell 5.6R"); ok(Number.isNaN(f(-3.99, 1.6).share));
  eq(fallText(f(4, 4.05)), "at its high");
});

test("the scale reaches the highest high, to a limit", () => {
  const top = (...rs) => laneTop(rs.map((r) => ({ atR: 0, highR: r, highKnown: true })));
  eq(top(1), 3); eq(top(5.6), 5.6); eq(top(40), 8);
});

test("the journey: entry, high, now; labels step over a line", () => {
  eq(journeyAt(4, 1, 0), 0); eq(journeyAt(4, 1, 0.45), 4); eq(journeyAt(4, 1, 1), 1);
  eq(clearOf(10, 50, [100]), 10); eq(clearOf(60, 50, [100]), 106); eq(clearOf(60, 50, [100, 140]), 146);
});

test("the bar adds up: planned, beyond and MTF interest are the loss", () => {
  const price = -(100 - 80) * 10;
  const [m] = holdingMarks([row({ unrealisedPnl: price - 37, openInterest: 37, marginInPnl: true })]);
  near(m.planned + m.beyond + m.mtf, -m.unrealised, 1e-9);
  eq(holdingMarks([row({ openInterest: 37, marginInPnl: false })])[0].mtf, 0, "not counted in P&L, not listed");
  eq(holdingMarks([row()])[0].mtf, 0);
  ok(/m\.mtf > 0 && <Fact k="MTF interest">/.test(src("components/journal/pictures/HoldingBar.jsx")));
});
