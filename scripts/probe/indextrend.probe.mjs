import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq, near } from "./harness.mjs";
import { distanceSeries, distanceBefore } from "@/lib/indexTrend";
import { sma } from "@/lib/market";
import { DIMENSIONS, dimensionRows, NOT_RECORDED } from "@/lib/edge";
import { reviewFindings } from "@/lib/analysis";
import { setActiveRegion } from "@/lib/format";

const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const read = (p) => readFileSync(path.join(SRC, p), "utf8");

/**
 * INDEX VS ITS 20 SMA AT ENTRY.
 *
 * The methodological point is lookahead: the entry day's close had not
 * happened when the decision was made, so the reading is the session BEFORE.
 */

/* Consecutive weekday-ish dates from 2026-03-02, one per close. */
const dates = (n) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(2026, 2, 2 + i));
  return d.toISOString().slice(0, 10);
});
const hist = (closes) => dates(closes.length).map((date, i) => ({ date, close: closes[i] }));

test("a 20 SMA over a known series matches the hand-computed value", () => {
  const closes = Array.from({ length: 25 }, (_, i) => i + 1);   // 1..25
  /* Mean of 6..25 = (6 + 25) / 2 = 15.5. */
  eq(sma(closes, 20, 24), 15.5);
  eq(sma(closes, 20, 18), null);                                   // not yet 20 closes
  /* Close 25 against 15.5: (25 − 15.5) / 15.5 = 61.29…% → 61.3. */
  eq(distanceSeries(hist(closes)).at(-1).pct, 61.3);
  eq(distanceSeries(hist(closes)).length, 6);                      // the first 19 have no average
});

test("the reading is the session BEFORE the entry, not the entry day's close", () => {
  /* Twenty closes of 100 (SMA 100), then a day above, then a crash day:
     prior close sits ABOVE its average, the entry-day close BELOW it. */
  const closes = [...Array(20).fill(100), 104, 90];
  const s = distanceSeries(hist(closes));
  const ds = dates(closes.length);
  const entry = ds[21];                                            // the crash day
  const prior = s.find((x) => x.date === ds[20]).pct;
  const same = s.find((x) => x.date === entry).pct;
  ok(prior > 0 && same < 0, `fixture: prior ${prior} and entry-day ${same} on opposite sides`);
  eq(distanceBefore(s, entry), prior);
});

test("a date before the series starts is null — not 0, not the first close", () => {
  const s = distanceSeries(hist([...Array(20).fill(100), 104, 90]));
  eq(distanceBefore(s, "2026-01-01"), null);
  /* The first session with an average has nothing before it. */
  eq(distanceBefore(s, s[0].date), null);
  /* Past a week of silence the series has stopped; no stale reading. */
  eq(distanceBefore(s, "2026-06-01"), null);
});

test("on Edge: banded adaptively, and a trade with no reading is Not recorded", () => {
  setActiveRegion("IN");
  const dim = DIMENSIONS.find((d) => d.id === "idx20");
  ok(dim && dim.continuous && dim.unit === "%" && dim.dp === 1, "continuous, %, one decimal");
  ok(!dim.fixed, "no hand-drawn bands");
  const trades = Array.from({ length: 30 }, (_, i) => ({
    id: i, status: "closed", r: i % 3 ? 1 : -1, idx20: i < 28 ? (i - 10) / 2 : null,
  }));
  const rows = dimensionRows(trades, "idx20");
  const nr = rows.find((r) => r.key === NOT_RECORDED);
  ok(nr && nr.trades === 2, "the two without a reading are Not recorded, not 0%");
  ok(/close before you bought/.test(dim.hint), "the hint says which close");
});

test("the dimension is absent on a US book", () => {
  const dim = DIMENSIONS.find((d) => d.id === "idx20");
  const book = [{ idx20: 1.2 }];
  setActiveRegion("IN");
  ok(dim.showIf(book), "shown in India");
  setActiveRegion("US");
  ok(!dim.showIf(book), "hidden in a US book");
  setActiveRegion("IN");
});

/* ---- the finding ------------------------------------------------------- */

const T = (i, idx20, r) => ({
  id: `t${i}`, symbol: `S${i}`, status: "closed", exchange: "NSE",
  entry_date: "2026-01-05", exit_date: "2026-02-20", quantity: 100,
  entry_price: 100, exit_price: 100, stop_loss: 90, stop_source: "recorded",
  exit_reason: "Target hit", mistakes: [], charges: 320, imported: true,
  riskPct: 1, riskAmt: 10000, exits: [], heldDays: 30, r, idx20,
});
const book = (nAbove, nBelow) => [
  ...Array.from({ length: nAbove }, (_, i) => T(i, 2.5, i % 2 ? 1.5 : -1)),
  ...Array.from({ length: nBelow }, (_, i) => T(100 + i, -1.5, i % 3 ? -1 : 1)),
];
const find = (rows) => {
  const out = reviewFindings(rows, { all: rows, diary: [] });
  return (out.findings || []).find((f) => f.id === "index-trend") || null;
};

test("the finding states both sides with their sample sizes, as an observation", () => {
  const f = find(book(20, 18));
  ok(f, "emitted when both sides clear the bar");
  eq(f.severity, "watch");
  ok(/across 20 trades/.test(f.detail) && /across 18/.test(f.detail), f.detail);
  ok(!/buy only|only buy|should|rule:/i.test(f.title + f.detail), "no rule, no instruction");
});

test("the finding stays silent when either side is below the sample bar", () => {
  ok(!find(book(20, 14)), "14 below is too few");
  ok(!find(book(14, 20)), "14 above is too few");
  /* Assumed stops do not count toward the bar. */
  const assumed = book(20, 15).map((t, i) => (i === 25 ? { ...t, stop_source: "assumed" } : t));
  ok(!find(assumed), "an assumed stop is not a measured trade");
});

test("source: the finding carries its own in-sample caveat", () => {
  const src = read("lib/analysis.js");
  const fn = src.slice(src.indexOf("function indexTrendSplit"), src.indexOf("function captureRate"));
  ok(/\+ IN_SAMPLE/.test(fn), "the detail appends IN_SAMPLE");
  ok(!/CONFOUND/.test(fn), "not the exit card's confound");
  const caveat = src.slice(src.indexOf("const IN_SAMPLE ="), src.indexOf("const LEDE_INDEX_TREND"));
  ok(/measured on them/.test(caveat) && /not\s+`?\s*`?evidence/.test(caveat.replace(/` \+\s*`/g, "")),
     "says it is not evidence");
  ok(/trades you take after today/.test(caveat), "says it must hold on later trades");
  const f = find(book(20, 18));
  ok(f.detail.includes("not evidence of anything"), "and it reaches the card");
});

test("laid on beside breadth in Edge and Trades, from the close before", () => {
  const edge = read("components/journal/Edge.jsx");
  const trades = read("components/journal/Trades.jsx");
  for (const s of [edge, trades]) {
    ok(/breadthBand: breadth\.bandAt\(t\.entry_date\),\s*idx20: trend\.distanceAt\(t\.entry_date\)/.test(s),
       "idx20 beside breadthBand");
  }
  const lib = read("lib/indexTrend.js");
  ok(/series\[mid\]\.date < d/.test(lib), "strictly before");
});

test("asks for daily history: 10y, never max (Yahoo's max is monthly)", () => {
  const lib = read("lib/indexTrend.js");
  ok(/TREND_RANGE = "10y"/.test(lib) && /range=\$\{TREND_RANGE\}/.test(lib), "the trend series");
  ok(!/apiFetch\(`[^`]*range=max/.test(lib), "the fetch itself never asks for max");
  const chart = read("components/journal/IndexTradesChart.jsx");
  ok(/wanted === "max" \? "10y" : wanted/.test(chart), "the trades-on-index chart too");
});
