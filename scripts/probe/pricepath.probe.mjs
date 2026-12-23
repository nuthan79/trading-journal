/**
 * Best and worst point in per cent — for the trades whose stop was assumed.
 *
 * R stays refused for those. These pin that the percentage never looks at the
 * stop, never leaks into an R column, and never changes what the Analysis
 * button counts.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { pricePath, pctCloses, priceScale, tradePath } from "@/lib/path";
import { needsMeasuring, needsPct, measurePaths } from "@/lib/measure";
import { written } from "@/lib/db";

const bar = (d, c, o = {}) => ({ d, o: c, h: c + 2, l: c - 2, c, ...o });
/* Entry on the 2nd at 100. The entry day itself closes far away, on both
   sides across the two series, so counting it would show. */
const BARS = [bar("2026-03-02", 150, { h: 150, l: 60 }), bar("2026-03-03", 104),
  bar("2026-03-04", 112), bar("2026-03-05", 95), bar("2026-03-06", 101), bar("2026-03-09", 300)];
const T = (o = {}) => ({
  id: "a", symbol: "ACME", exchange: "NSE", side: "long", status: "closed",
  entry_date: "2026-03-02", exit_date: "2026-03-06", entry_price: 100, exit_price: 101,
  stop_loss: 93, stop_source: "assumed", ...o,
});

test("a long: best and worst daily close, entry day and later days out", () => {
  const p = pricePath(T(), BARS);
  eq(p.bestPct, 12); eq(p.worstPct, -5); eq(p.to, "2026-03-06");
});

test("a short is mirrored", () => {
  const p = pricePath(T({ side: "short" }), BARS);
  eq(p.bestPct, 5); eq(p.worstPct, -12);
});

test("the stop makes no difference, and an assumed one is no obstacle", () => {
  const base = JSON.stringify(pricePath(T(), BARS));
  for (const o of [{ stop_loss: null, stop_source: null }, { stop_loss: 50 }, { stop_loss: 99.9 },
                   { stop_source: "recorded" }, { stop_source: "none", stop_loss: null }]) {
    eq(JSON.stringify(pricePath(T(o), BARS)), base, JSON.stringify(o));
  }
  eq(tradePath(T(), BARS), null, "and R is still refused for the same trade");
});

test("nothing to read is null, not a zero", () => {
  eq(pricePath(T(), []), null);
  eq(pricePath(T({ exit_date: "2026-03-02" }), BARS), null, "same day: no close while held");
  eq(pricePath(T({ entry_price: 0 }), BARS), null, "a free share has no percentage");
});

/* ---- a split after the trade closed ------------------------------------- */

const split = (n) => BARS.map((b) => ({ ...b, o: b.o / n, h: b.h / n, l: b.l / n, c: b.c / n }));

test("a trade closed before a 10:1 split does not read as a 90% loss", () => {
  /* The journal leaves such a trade alone; the history is restated. */
  const p = pricePath(T(), split(10).map((b, i) => (i ? b : { ...b, h: 10.1, l: 9.9 })));
  near(p.bestPct, 12, 1.5); near(p.worstPct, -5, 1.5);
});

test("where the two ends disagree there is no figure, and it counts as read", () => {
  /* Split in the middle, never applied to this trade. */
  const mixed = [bar("2026-03-02", 100), ...split(10).slice(1)];
  eq(priceScale(T({ exit_price: 101 }), [bar("2026-03-02", 100), bar("2026-03-06", 10, { h: 10.2, l: 9.8 })]), null);
  const p = pricePath(T(), mixed);
  eq(p.bestPct, null); eq(p.worstPct, null); eq(p.to, "2026-03-06");
  eq(pctCloses(T(), mixed).length, 0);
});

test("an ordinary fill leaves the prices exactly as they are", () => {
  eq(priceScale(T(), BARS), 1);
  eq(priceScale(T(), BARS.map(({ d, c }) => ({ d, c }))), 1, "closes only: nothing to check against");
});

/* ---- who gets read ------------------------------------------------------- */

test("the Analysis button's count does not move", () => {
  eq(needsMeasuring([T(), T({ id: "b", stop_loss: null, stop_source: null })]).length, 0);
  eq(needsMeasuring([T({ stop_source: "recorded" })]).length, 1);
  eq(needsMeasuring([T({ stop_source: "recorded", pct_to: null, path_to: "2026-03-06" })]).length, 0);
});

test("needsPct: closed, dated, and not already read to the exit", () => {
  const n = (o) => needsPct([T(o)]).length;
  eq(n(), 1);
  eq(n({ pct_to: "2026-03-06" }), 0);
  eq(n({ pct_to: "2026-03-03" }), 0, "three days of tolerance");
  eq(n({ pct_to: "2026-03-02" }), 1, "read to before the exit is not finished");
  eq(n({ entry_date_source: "assumed" }), 0, "the window would be invented");
  eq(n({ exit_date: "2026-03-02" }), 0, "same day");
  eq(n({ status: "open", exit_date: null }), 0);
  eq(n({ status: "partial" }), 0);
  eq(n({ symbol: "533022", exchange: "BSE" }), 0, "a scrip code is another company");
});

/* ---- the pass ------------------------------------------------------------ */

let asked = [];
const serve = () => {
  asked = [];
  globalThis.fetch = async (url, init) => {
    const want = JSON.parse(init.body).want;
    asked.push(want);
    const bars = {};
    for (const w of want) bars[`${w.symbol}:${w.exchange}`] = BARS;
    return { ok: true, status: 200, json: async () => ({ bars, skipped: [], error: null }) };
  };
};
const clear = () => { written.paths.length = 0; written.pcts.length = 0; };

test("measuring in % never writes an R column", async () => {
  serve(); clear();
  const r = await measurePaths([T()], null, { pct: true });
  eq(r.measured, 1);
  eq(written.paths.length, 0, "nothing goes through the R writer");
  eq(Object.keys(written.pcts[0]).sort().join(), "best_pct,id,pct_to,worst_pct");

  /* And the real writer names three columns, whatever it is handed. */
  const db = readFileSync(new URL("../../src/lib/db.js", import.meta.url), "utf8");
  const fn = db.slice(db.indexOf("export async function savePcts"));
  const upd = fn.slice(fn.indexOf(".update({"));
  const sent = upd.slice(0, upd.indexOf("})")).match(/(\w+): r\./g).join();
  eq(sent, "best_pct: r.,worst_pct: r.,pct_to: r.");
});

test("a trade wanting both readings costs one fetch, whichever button asked", async () => {
  for (const opts of [{}, { pct: true }]) {
    serve(); clear();
    const r = await measurePaths([T({ stop_source: "recorded" })], null, opts);
    eq(asked.length, 1); eq(asked[0].length, 1);
    eq(written.paths.length, 1); eq(written.pcts.length, 1);
    eq(r.measured, 1, "counted once");
  }
});

test("the Analysis pass still leaves assumed stops alone", async () => {
  serve(); clear();
  const r = await measurePaths([T()], null);
  eq(asked.length, 0); eq(r.measured, 0); eq(written.pcts.length, 0);
});
