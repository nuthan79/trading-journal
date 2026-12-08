import { test, ok, eq } from "./harness.mjs";
import { byPeriod, monthLabel } from "@/lib/calc";
import { derivePosition } from "@/lib/positions";

/**
 * BY ENTRY, A PART-SOLD POSITION HAS NO VERDICT YET.
 *
 * Found by opening every Performance row of a real book against its trades:
 * six by-entry rows said one to three more "closed" than were fully sold —
 * exactly the book's part-sold positions, whose sold part was also entering
 * the period's win rate and expectancy as a finished result.
 */
const mk = (t) => ({ ...t, ...derivePosition(t, 5e6), status: t.status, exits: t.exits || [] });
const base = { side: "long", stop_loss: 90, stop_source: "recorded", charges: 0, entry_price: 100, quantity: 100 };

const ACROSS = mk({ ...base, id: "across", status: "closed", entry_date: "2026-03-20", exit_date: "2026-04-02",
  exits: [{ exit_date: "2026-03-31", quantity: 50, price: 120, charges: 0 },
          { exit_date: "2026-04-02", quantity: 50, price: 110, charges: 0 }] });
const DONE = mk({ ...base, id: "done", status: "closed", entry_date: "2026-07-10", exit_date: "2026-08-05",
  exits: [{ exit_date: "2026-08-05", quantity: 100, price: 95, charges: 0 }] });
const HELD = mk({ ...base, id: "held", status: "open", entry_date: "2026-11-03", last_price: 105 });
const PART = mk({ ...base, id: "part", status: "partial", entry_date: "2026-11-12", last_price: 130,
  exits: [{ exit_date: "2026-12-01", quantity: 40, price: 125, charges: 0 }] });
const OLD = mk({ ...base, id: "old", status: "closed", entry_date: "2025-12-01", exit_date: "2026-01-15", exit_price: 112 });

const ALL = [ACROSS, DONE, HELD, PART, OLD];
const BANKING = [ACROSS, DONE, PART, OLD];   // what Performance hands the table

test("by entry, a part-sold position is in the money but not in the verdict", () => {
  const [nov] = byPeriod(BANKING, "month", { openingCapital: 5e6, basis: "entry", universe: ALL })
    .filter((r) => r.key === "Nov 26");
  eq(nov.started, 2, "HELD and PART were entered");
  eq(nov.settled, 0, "neither has finished");
  ok(!(nov.n > 0), "so there is no win rate or expectancy to give");
  ok(Math.abs(nov.pnl - PART.realisedPnl) < 0.01, "but PART's banked sale is still in net P&L");
});

test("by entry, every row's closed count is its fully sold positions", () => {
  const rows = byPeriod(BANKING, "month", { openingCapital: 5e6, basis: "entry", universe: ALL });
  for (const r of rows) {
    const finished = ALL.filter((t) => t.status === "closed" && monthLabel(t.entry_date) === r.key).length;
    eq(r.settled, finished, r.key);
  }
});

test("by exit, a part-sold position's sale is still that period's result", () => {
  const [dec] = byPeriod(BANKING, "month", { openingCapital: 5e6, basis: "exit" }).filter((r) => r.key === "Dec 26");
  eq(dec.trades, 1);
  eq(dec.n, 1, "a sell is a realisation, and by exit it counts — unchanged");
});
