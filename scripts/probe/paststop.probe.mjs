import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { pastStop } from "@/lib/holdings";

/**
 * OPEN RISK HID WHAT WAS ALREADY LOST. It is entry to stop and stays that once
 * the price is through it: a live book read ₹4.85 L while fourteen breached
 * holdings were down ₹17 L.
 */
const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const src = readFileSync(path.join(SRC, "components/journal/Holdings.jsx"), "utf8");

const long = { side: "long", stop: 95, mark: 80, qtyOpen: 10, breached: true, riskFree: false, unknownRisk: false };
const short = { ...long, side: "short", stop: 105, mark: 125, qtyOpen: 4 };
const above = { ...long, mark: 99, breached: false };

test("a breached long is counted from its stop, not its entry", () => {
  const p = pastStop([long]);
  eq(p.amount, 150); eq(p.count, 1); eq(p.assumed, 0);
});

test("a breached short is counted the other way up", () => {
  const p = pastStop([short]);
  eq(p.amount, 80); eq(p.count, 1);
});

test("a holding above its stop adds nothing", () => {
  const p = pastStop([above]);
  eq(p.amount, 0); eq(p.count, 0);
});

test("nor does a risk-free one, nor one with no stop", () => {
  for (const x of [{ riskFree: true }, { unknownRisk: true }]) {
    const p = pastStop([{ ...long, ...x }]);
    eq(p.amount, 0, JSON.stringify(x)); eq(p.count, 0);
  }
});

test("a price exactly on the stop has lost nothing past it", () => {
  eq(pastStop([{ ...long, mark: 95 }]).count, 0);
});

test("a book sums, and counts the assumed stops among those only", () => {
  const p = pastStop([long, short, { ...long, stop_source: "assumed" }, { ...above, stop_source: "assumed" }]);
  eq(p.amount, 380); eq(p.count, 3); eq(p.assumed, 1);
  eq(pastStop([]).count, 0);
});

test("one line, under the holdings count, absent when there is nothing past a stop", () => {
  const i = src.indexOf("across {rows.length - totals.unknownCount}"), j = src.indexOf("{past.count > 0 && (");
  ok(i > 0 && j > i && j - i < 400, "straight under 'across N of M holdings'");
  ok(/<span style=\{\{ color: "var\(--short\)" \}\}><Money v=\{past\.amount\} \/><\/span> more already\s+lost past the stop, on \{past\.count\} holding/.test(src));
  ok(/\{past\.assumed > 0 && ` · \$\{past\.assumed\} stop/.test(src));
});

test("open risk and the dial are what they were", () => {
  ok(/const openRisk = sum\(\(r\) => \(r\.riskFree \|\| r\.unknownRisk \? 0 : r\.openRiskAmt\)\);/.test(src));
  const totals = src.slice(src.indexOf("const totals = useMemo("), src.indexOf("const totals = useMemo(") + 6000);
  ok(!/\bpast\.(amount|count)/.test(totals), "the loss past the stop is added to no total");
  ok(/<RiskDial riskR=\{totals\.openRiskR\}/.test(src));
});
