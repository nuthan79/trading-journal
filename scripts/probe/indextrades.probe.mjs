import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { tradeEvents, isPyramid, fullExitDate, rangeStart } from "@/lib/indexTrades";
import { fetchIndexHistory, classifyRegime, indexSnapshot } from "@/lib/market";

const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const read = (p) => readFileSync(path.join(SRC, p), "utf8");

/**
 * TRADES ON INDEX — the pyramid inference, the exit kinds, and the candles.
 *
 * A pyramid is inferred, not stored: a buy while another position in the same
 * symbol was still open. "Still open" is the half that matters — a name sold
 * out and bought again later is a first entry, which a "seen this symbol
 * before" test calls a pyramid.
 */

const trade = (id, symbol, entry_date, quantity, exits = [], extra = {}) => ({
  id, symbol, entry_date, quantity, entry_price: 100, side: "long",
  status: exits.reduce((s, e) => s + e.quantity, 0) >= quantity ? "closed" : "open",
  exits: exits.map((e) => ({ price: 110, ...e })), realisedPnl: NaN, ...extra,
});

const kindsFor = (evs, id) => evs.filter((e) => e.trade.id === id).map((e) => e.kind);

test("a second entry while the first is still open is a pyramid", () => {
  const a = trade("a", "TATAELXSI", "2026-03-02", 100, [{ exit_date: "2026-05-10", quantity: 100 }]);
  const b = trade("b", "TATAELXSI", "2026-03-20", 50);
  const evs = tradeEvents([a, b]);
  eq(kindsFor(evs, "a")[0], "first");
  eq(kindsFor(evs, "b")[0], "pyramid");
  ok(isPyramid(b, [a, b]));
});

test("the same second entry AFTER the first fully exited is a first entry", () => {
  const a = trade("a", "TATAELXSI", "2026-03-02", 100, [{ exit_date: "2026-03-15", quantity: 100 }]);
  const b = trade("b", "TATAELXSI", "2026-03-20", 50);
  eq(kindsFor(tradeEvents([a, b]), "b")[0], "first");
  ok(!isPyramid(b, [a, b]));
});

test("part-sold is still open: an entry after a partial exit is a pyramid", () => {
  const a = trade("a", "KAYNES", "2026-03-02", 100, [{ exit_date: "2026-03-10", quantity: 40 }]);
  const b = trade("b", "KAYNES", "2026-03-20", 50);
  eq(kindsFor(tradeEvents([a, b]), "b")[0], "pyramid");
  eq(fullExitDate(a), null);
});

test("another symbol is never a pyramid, and order in the list does not matter", () => {
  const a = trade("a", "KAYNES", "2026-03-02", 100);
  const b = trade("b", "DIXON", "2026-03-20", 50);
  eq(kindsFor(tradeEvents([b, a]), "b")[0], "first");
  const c = trade("c", "KAYNES", "2026-03-25", 10);
  eq(kindsFor(tradeEvents([c, b, a]), "c")[0], "pyramid");
  eq(kindsFor(tradeEvents([c, b, a]), "a")[0], "first");
});

test("a partial exit that leaves shares is partial; the one taking it to zero is full", () => {
  const a = trade("a", "KAYNES", "2026-03-02", 100, [
    { exit_date: "2026-04-01", quantity: 30 },
    { exit_date: "2026-04-15", quantity: 30 },
    { exit_date: "2026-05-01", quantity: 40 },
  ]);
  eq(JSON.stringify(kindsFor(tradeEvents([a]), "a")), JSON.stringify(["first", "partial", "partial", "full"]));
  eq(fullExitDate(a), "2026-05-01");
  const open = trade("o", "DIXON", "2026-03-02", 100, [{ exit_date: "2026-04-01", quantity: 99 }]);
  eq(JSON.stringify(kindsFor(tradeEvents([open]), "o")), JSON.stringify(["first", "partial"]));
});

test("each sell carries its own realised figure where the split is honest", () => {
  const a = trade("a", "KAYNES", "2026-03-02", 100, [
    { exit_date: "2026-04-01", quantity: 50, price: 120 },
    { exit_date: "2026-05-01", quantity: 50, price: 90 },
  ], { realisedPnl: 500 });
  const sells = tradeEvents([a]).filter((e) => e.kind !== "first");
  eq(JSON.stringify(sells.map((e) => Math.round(e.pnl))), JSON.stringify([1000, -500]));
});

test("ranges count back from the last session on the string", () => {
  eq(rangeStart("2026-12-10", "3m"), "2026-09-10");
  eq(rangeStart("2026-02-10", "6m"), "2025-08-10");
  eq(rangeStart("2026-12-10", "1y"), "2025-12-10");
  eq(rangeStart("2026-12-10", "all", "2024-01-05"), "2024-01-05");
});

test("the index series carries open, high and low; close and date unchanged", async () => {
  const day = (s) => Date.UTC(...s.split("-").map((v, i) => (i === 1 ? v - 1 : +v))) / 1000 + 4 * 3600;
  const body = { chart: { result: [{
    timestamp: [day("2026-12-08"), day("2026-12-09"), day("2026-12-10")],
    indicators: { quote: [{ open: [10, null, 12], high: [11, 13, 14], low: [9, 10, 11],
                            close: [10.5, null, 13] }] },
  }] } };
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => body });
  try {
    const rows = await fetchIndexHistory("^CRSLDX", "5d");
    eq(rows.length, 2);                                  // the null-close holiday still drops
    eq(JSON.stringify(rows.map((r) => r.date)), JSON.stringify(["2026-12-08", "2026-12-10"]));
    eq(JSON.stringify(rows.map((r) => r.close)), JSON.stringify([10.5, 13]));
    eq(JSON.stringify(rows.map((r) => [r.open, r.high, r.low])), JSON.stringify([[10, 11, 9], [12, 14, 11]]));
    /* Every existing caller still reads `.close`. */
    eq(JSON.stringify(classifyRegime(rows).map((r) => r.close)), JSON.stringify([10.5, 13]));
    eq(indexSnapshot(rows).last, 13);
  } finally { globalThis.fetch = real; }
});

test("trades view hides the deployment tiles and caption; the selector is shared", () => {
  const src = read("components/journal/CapitalDeployment.jsx");
  const split = src.indexOf("{onTrades ? (\n        <div className=\"card\"");
  ok(split > 0, "the trades/deployment fork");
  const trades = src.slice(split, src.indexOf(") : (<>", split));
  ok(trades.includes("<IndexTradesChart"), "the chart is in the trades branch");
  ok(!/Most committed|Average committed|Typical day|Average cash|Return on capital at work/.test(trades),
     "no deployment tile in the trades branch");
  /* The tiles live inside the deployment branch, after the fork. */
  ok(src.indexOf('label="Most committed"') > split, "tiles follow the fork");
  ok(src.indexOf("label=\"Return on capital at work\"") > split);
  /* The caption sits under onTrades ? … : (caption). */
  const cap = src.indexOf("How much of the account was committed on each day");
  const capFork = src.lastIndexOf("{onTrades ? (", cap);
  ok(capFork > 0 && cap - capFork < 400, "caption is behind the view fork");
  /* One benchmark selector, rendered once, used by both views. */
  eq((src.match(/indexChoices\(activeRegion\(\)\)\.map\(/g) || []).length, 1);
  ok(/disabled=\{onTrades && c\.id === "none"\}/.test(src), "None disabled in trades view");
  ok(/index=\{chartIndex\}/.test(src), "the chart takes the shared choice");
  const chart = read("components/journal/IndexTradesChart.jsx");
  ok(!/indexChoices|indicesFor/.test(chart), "the chart builds no selector of its own");
  ok(/import \{ lib \} from "\.\/TradeChart"/.test(chart), "one shared library import");
  ok(!/import\("lightweight-charts"\)/.test(chart));
  ok(/capOf\(e\.trade\.symbol, e\.trade\.entry_date\)/.test(chart), "market cap by entry date");
  ok(/second account/.test(chart), "the pyramid hover says it may be another account");
  /* One chart across the book: zoom and pan are left on, unlike the wall. */
  ok(!/handleScroll|handleScale/.test(chart), "zoom and pan at the library defaults");
  ok(/crosshair: \{ mode: 0 \}/.test(chart), "free crosshair, as TradeChart");
  /* Fast dashed, slow solid — the stroke carries it, not the colour. */
  ok(/line\(emaSeries\(closes, 9\), brass, 2\)/.test(chart), "9 EMA dashed, brass");
  ok(/line\(smaSeries\(closes, 20\), long\)/.test(chart), "20 SMA solid, long");
  ok(/\$\{P\}-ema \{ border-top-style: dashed/.test(chart), "the legend shows the dash too");
});
