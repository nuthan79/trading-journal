import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { recentCompliance, stopsUntested } from "@/lib/bottleneck";

/** "No losses to test the stop against", beside seven losses. */
const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const review = readFileSync(path.join(SRC, "components/journal/Review.jsx"), "utf8");
const T = (i, r, stop_source) => ({
  id: `t${i}`, symbol: `S${i}`, entry_date: `2026-12-${String(i + 1).padStart(2, "0")}`,
  stop_loss: 90, stop_source, r, pnl: r * 1000,
});
const week = (rows) => recentCompliance(rows, { last: 10 });

test("seven losses on assumed stops say why they cannot be tested", () => {
  const w = week(Array.from({ length: 7 }, (_, i) => T(i, -1, "assumed")));
  eq(w.losses, 0); eq(w.lost, 7);
  eq(stopsUntested(w), "None of the 7 losses had a real stop, so this can't be tested.");
  eq(stopsUntested(week([T(0, -1, "assumed")])), "The one loss had no real stop, so this can't be tested.");
});

test("no losses at all keeps the sentence it had", () => {
  eq(stopsUntested(week([T(0, 2, "recorded"), T(1, 1, "assumed")])), "No losses to test the stop against.");
});

test("a loss with a real stop is tested, whatever sits beside it", () => {
  eq(stopsUntested(week([T(0, -1, "recorded"), T(1, -1, "assumed")])), null);
});

test("the strip prints that sentence and none of its own", () => {
  ok(/w\.losses === 0 \? \(\s*<>\{stopsUntested\(w\)\}<\/>/.test(review));
  ok(!/No losses to test/.test(review));
});
