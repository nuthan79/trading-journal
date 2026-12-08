import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { byPeriod } from "@/lib/calc";
import { derivePosition } from "@/lib/positions";
import { inPeriod, periodHref, periodFilterFrom, periodBackHref } from "@/lib/periodFilter";

const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const read = (p) => readFileSync(path.join(SRC, p), "utf8");

/**
 * A ROW OF "PERFORMANCE BY PERIOD" OPENS THE TRADES BEHIND IT.
 *
 * Only worth having if the list is the row: "6 / 9" must open nine trades and
 * "Sold in Mar 26 · 4" must open four. So the test is not a fixture of
 * expected names — it runs the table's own byPeriod over a book built to
 * cross every boundary, and checks every row at every grain on both bases.
 */
const mk = (t) => ({ ...t, ...derivePosition(t, 5e6), status: t.status, exits: t.exits || [] });
const base = { side: "long", stop_loss: 90, stop_source: "recorded", charges: 0, entry_price: 100, quantity: 100 };

/* Sold across the March 31 year end: in March AND April, FY26 AND FY27. */
const ACROSS = mk({ ...base, id: "across", symbol: "ACROSS", status: "closed", entry_date: "2026-03-20",
  exit_date: "2026-04-02", exits: [
    { exit_date: "2026-03-31", quantity: 50, price: 120, charges: 0 },
    { exit_date: "2026-04-02", quantity: 50, price: 110, charges: 0 }] });
const DONE = mk({ ...base, id: "done", symbol: "DONE", status: "closed", entry_date: "2026-07-10",
  exit_date: "2026-08-05", exits: [{ exit_date: "2026-08-05", quantity: 100, price: 95, charges: 0 }] });
/* Open, nothing sold: entered in November, sold in no period. */
const HELD = mk({ ...base, id: "held", symbol: "HELD", status: "open", entry_date: "2026-11-03", last_price: 105 });
/* Part-sold: entered November, a sell in December. */
const PART = mk({ ...base, id: "part", symbol: "PART", status: "partial", entry_date: "2026-11-12", last_price: 130,
  exits: [{ exit_date: "2026-12-01", quantity: 40, price: 125, charges: 0 }] });
/* Legacy row: closed with only the flat exit columns, no tranches. */
const OLD = mk({ ...base, id: "old", symbol: "OLD", status: "closed", entry_date: "2025-12-01",
  exit_date: "2026-01-15", exit_price: 112 });

const ALL = [ACROSS, DONE, HELD, PART, OLD];
/* What Performance hands the table: every position that has sold something. */
const BANKING = [ACROSS, DONE, PART, OLD];
const ids = (rows) => rows.map((t) => t.id).sort().join();

test("every row's count is exactly the trades its link opens — every grain, both bases", () => {
  let checked = 0;
  for (const grain of ["month", "quarter", "year"]) {
    for (const basis of ["entry", "exit"]) {
      const rows = byPeriod(BANKING, grain, { openingCapital: 5e6, basis, universe: ALL });
      ok(rows.length > 0, `${grain}/${basis} has rows`);
      for (const r of rows) {
        const f = { key: r.key, grain, basis };
        const listed = ALL.filter((t) => inPeriod(t, f));
        if (basis === "entry") {
          eq(listed.length, r.started, `${grain} entry ${r.key}: started`);
          /* The Closed tab on Trades: fully sold only. A part-sold position is
             not finished, so it is not in the row's "closed" either. */
          eq(listed.filter((t) => t.status === "closed").length, r.settled, `${grain} entry ${r.key}: settled = the Closed tab`);
        } else {
          eq(listed.length, r.trades, `${grain} exit ${r.key}`);
        }
        checked += 1;
      }
    }
  }
  ok(checked >= 15, `checked ${checked} rows`);
});

test("by exit, a position sold across a boundary is in both periods", () => {
  eq(ids(ALL.filter((t) => inPeriod(t, { key: "Mar 26", grain: "month", basis: "exit" }))), "across");
  eq(ids(ALL.filter((t) => inPeriod(t, { key: "Apr 26", grain: "month", basis: "exit" }))), "across");
  eq(ids(ALL.filter((t) => inPeriod(t, { key: "FY26", grain: "year", basis: "exit" }))), "across,old");
  eq(ids(ALL.filter((t) => inPeriod(t, { key: "FY27", grain: "year", basis: "exit" }))), "across,done,part");
});

test("by exit an unsold position is in no period; by entry it is in its month", () => {
  for (const key of ["Nov 26", "Dec 26"]) {
    ok(!inPeriod(HELD, { key, grain: "month", basis: "exit" }), `${key}: nothing sold`);
  }
  eq(ids(ALL.filter((t) => inPeriod(t, { key: "Nov 26", grain: "month", basis: "entry" }))), "held,part");
  eq(ids(ALL.filter((t) => inPeriod(t, { key: "Dec 26", grain: "month", basis: "exit" }))), "part",
     "a part-sold position is in the month of its sell");
});

test("the link carries the row's own label, and Trades reads back exactly that", () => {
  const f = { key: "FY27 Q1", grain: "quarter", basis: "exit" };
  const href = periodHref(f);
  eq(href, "/trades?period=FY27%20Q1&grain=quarter&basis=exit");
  const back = periodFilterFrom(new URLSearchParams(href.split("?")[1]));
  eq(JSON.stringify(back), JSON.stringify(f));
  eq(periodBackHref(f), "/performance?grain=quarter&basis=exit");
  eq(periodFilterFrom(new URLSearchParams("period=Nov%2026&grain=week&basis=exit")), null, "an unknown grain is no filter");
  eq(periodFilterFrom(new URLSearchParams("grain=month&basis=exit")), null);
});

test("the table links each row, on its current grain and basis", () => {
  const src = read("components/journal/PeriodPerformance.jsx");
  ok(/href=\{periodHref\(\{ key: r\.key, grain, basis \}\)\}/.test(src), "every row, the row's own key");
  ok(/PERIOD_GRAINS\.includes\(g\) \? g : "year"/.test(src) && /PERIOD_BASES\.includes\(b\) \? b : "exit"/.test(src),
     "Back returns to the view you left, and the defaults are unchanged");
});

test("Trades filters by the table's rule, and not to closed trades only", () => {
  const src = read("components/journal/Trades.jsx");
  ok(/if \(period\) r = r\.filter\(\(t\) => inPeriod\(t, period\)\);/.test(src),
     "the same function, with no status test beside it — part-sold and open entries belong");
  ok(/: period \? periodBackHref\(period\)/.test(src), "Back goes to the table");
  ok(/period=\{period\}/.test(read("app/(app)/trades/page.jsx")));
});

/**
 * BY ENTRY, A PART-SOLD POSITION HAS NO VERDICT YET.
 *
 * Found by opening every row of a real book: six by-entry rows said one to
 * three more "closed" than the Closed tab listed — exactly its part-sold
 * positions, whose sold part was also entering the win rate as a result.
 */
test("by entry, a part-sold position is in the money but not in the verdict", () => {
  const [nov] = byPeriod(BANKING, "month", { openingCapital: 5e6, basis: "entry", universe: ALL })
    .filter((r) => r.key === "Nov 26");
  eq(nov.started, 2, "HELD and PART were entered");
  eq(nov.settled, 0, "neither has finished");
  ok(!(nov.n > 0), "so there is no win rate or expectancy to give");
  ok(Math.abs(nov.pnl - PART.realisedPnl) < 0.01, "but PART's banked sale is still in net P&L");
});

test("by exit, a part-sold position's sale is still that period's result", () => {
  const [dec] = byPeriod(BANKING, "month", { openingCapital: 5e6, basis: "exit" }).filter((r) => r.key === "Dec 26");
  eq(dec.trades, 1);
  eq(dec.n, 1, "a sell is a realisation, and by exit it counts — unchanged");
});
