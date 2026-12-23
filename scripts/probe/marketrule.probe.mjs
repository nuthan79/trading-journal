/**
 * The Dashboard gauge: off unless asked for, never a call without a number,
 * and the same number as the ticker.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok } from "./harness.mjs";
import { marketRule, rulePrefs, rulePatch, lineFrom } from "@/lib/marketRule";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const ON = { market_rule: true, market_rule_line: 2 };
const at = (vs20, o = {}) => marketRule({ profile: ON, book: "IN",
  items: [{ key: "NIFTY50", name: "Nifty 50", vs20: 9 }, { key: "NIFTYSML250", name: "Smallcap 250", vs20 }], ...o });

test("2.00 presses, 1.99 trades light, judged on the figure as printed", () => {
  eq(at(2).press, true); eq(at(1.99).press, false);
  eq(at(1.996).press, true, "the ticker prints this as +2.00%"); eq(at(1.994).press, false);
  eq(at(-0.25).gap, 2.25); eq(at(1.99, { profile: { market_rule: true, market_rule_line: 1.5 } }).press, true);
});

test("past either end the needle rests and the text keeps the real figure", () => {
  eq(at(-5).needle, -3); eq(at(-5).vs, -5); eq(at(7.5).needle, 3); eq(at(7.5).vs, 7.5); eq(at(1).needle, 1);
});

test("nothing shows: setting off, US book, or no number", () => {
  for (const profile of [null, {}, { market_rule: false }, { market_rule: null, market_rule_line: 2 }]) eq(at(3, { profile }), null);
  eq(at(3, { book: "US" }), null);
  for (const v of [null, undefined, NaN]) eq(at(v), null);
  for (const items of [undefined, [], [{ key: "NIFTY50", vs20: 3 }], [{ key: "NIFTYSML250", error: "no data", vs20: 3 }]]) eq(at(3, { items }), null);
  ok(/if \(!rule\) return null;/.test(src("components/journal/MarketGauge.jsx")));
});

test("a profile from before 062 is off with a line of 2, and still saves", () => {
  eq(rulePrefs({}).on, false); eq(rulePrefs({}).line, 2); eq(rulePrefs({ market_rule_line: 0 }).line, 0, "zero is a line");
  const sent = (p, n) => JSON.stringify(rulePatch(p, n));
  eq(sent({}, { on: false, line: "2" }), "{}", "untouched sends no column");
  eq(sent({}, { on: true, line: "2" }), '{"market_rule":true}');
  eq(sent(ON, { on: true, line: "1.5" }), '{"market_rule_line":1.5}');
  eq(sent(ON, { on: true, line: "abc" }), "{}"); eq(lineFrom(""), null); eq(lineFrom("99"), null); eq(lineFrom("-1"), -1);
  ok(/\.\.\.rulePatch\(profile/.test(src("components/journal/SettingsSheet.jsx")));
});

test("the ticker and the gauge read one copy, on one timer", async () => {
  for (const f of ["components/MarketStrip.jsx", "components/journal/MarketGauge.jsx"]) {
    ok(/useIndexStrip\(book\)/.test(src(f)), f); ok(!/apiFetch|fetch\(/.test(src(f)), f);
  }
  const { watchIndices } = await import("@/lib/indexStrip");
  let timers = 0;
  const real = [globalThis.setInterval, globalThis.clearInterval, globalThis.document];
  globalThis.setInterval = () => ++timers; globalThis.clearInterval = () => { timers--; };
  globalThis.document = { hidden: true, addEventListener() {}, removeEventListener() {} };
  const a = watchIndices("IN", () => {}), b = watchIndices("IN", () => {});
  eq(timers, 1); a(); eq(timers, 1); b(); eq(timers, 0);
  [globalThis.setInterval, globalThis.clearInterval, globalThis.document] = real;
});

test("under FirstWeek, above the summary, with the user's own capital", () => {
  const d = src("components/journal/Dashboard.jsx");
  ok(d.indexOf("<FirstWeek") < d.indexOf("<MarketGauge") && d.indexOf("<MarketGauge") < d.indexOf("<Summary"));
  const p = src("app/(app)/dashboard/page.jsx");
  ok(/trades\.length \? Number\(regionSettings\(profile, bookRegion\)\.account_size\)/.test(p));
  ok(/deploymentSeries\(all, \{ openingCapital: capital, flows \}\)\?\.current\?\.pct/.test(src("components/journal/MarketGauge.jsx")));
});
