import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { processStages } from "@/lib/bottleneck";
import { reviewThesis } from "@/lib/analysis";

/**
 * ONE SCREEN, THREE ANSWERS ABOUT EXIT. It read "Solid", stood under "Holding
 * up", and was named the bottleneck at −6.2R, while the headline above said
 * the thing in the way was something else again.
 */
const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const review = readFileSync(path.join(SRC, "components/journal/Review.jsx"), "utf8");

const day = (i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
/* 100 shares at 100, ₹1,000 risked. Half sold at `first`, half at `last`. A
   first sell below the last is a partial that cost against holding on. */
const trade = (i, first, last) => ({
  id: `t${i}`, symbol: `S${i}`, side: "long", entry_date: day(i), exit_date: day(i + 1),
  entry_price: 100, quantity: 100, riskAmt: 1000, riskPct: 1, stop_source: "recorded", stop_loss: 90,
  exits: first == null ? [{ quantity: 100, price: last }]
    : [{ quantity: 50, price: first }, { quantity: 50, price: last }],
  r: first == null ? (last - 100) / 10 : ((first - 100) * 50 + (last - 100) * 50) / 1000,
});
const book = (first, scaled = 10, n = 40) =>
  Array.from({ length: n }, (_, i) => (i >= n - scaled ? trade(i, first, 120) : trade(i, null, 110)));
const GOOD = { id: "scale-out-good", severity: "good", title: "Good" };
const CADENCE = { id: "revenge-cadence", severity: "warning", title: "Cadence" };
const stage = (p, k) => p.stages.find((s) => s.key === k);

test("a good finding over a recent cost is leaking, not solid", () => {
  const p = processStages(book(110), [GOOD]);
  const exit = stage(p, "exit");
  eq(exit.basis, "recent"); ok(exit.costR < 0, "the fixture costs");
  eq(exit.state, "weak");
  ok(!p.strong.includes("Exit"), "and it is not holding up");
  eq(exit.thin, true, "ten scaled trades is still provisional");
  eq(p.bottleneck, null, "so it does not name the page");
  eq(processStages(book(110, 25), [GOOD]).bottleneck.key, "exit", "twenty-five are enough to");
});

test("a good finding with nothing against it is still solid", () => {
  const p = processStages(book(130), [GOOD]);
  ok(stage(p, "exit").costR > 0);
  eq(stage(p, "exit").state, "solid"); ok(p.strong.includes("Exit"));
  eq(p.bottleneck, null);
});

test("a cost shown from the whole book counts the same", () => {
  /* Too few trades for a recent window, so the row shows the lifetime cost. */
  const p = processStages(book(110, 8, 15), [GOOD]);
  eq(stage(p, "exit").basis, "lifetime");
  eq(stage(p, "exit").state, "weak");
});

test("no stage is ever both the bottleneck and holding up", () => {
  for (const first of [90, 105, 119, 120, 130]) {
    const p = processStages(book(first), [GOOD]);
    ok(!p.bottleneck || !p.strong.includes(p.bottleneck.name), `first sell at ${first}`);
  }
});

test("the headline names the costed bottleneck over the worst finding", () => {
  const b = book(110, 25);
  const p = processStages(b, [CADENCE, GOOD]);
  eq(reviewThesis(b, [CADENCE, GOOD], null, p.bottleneck).subject, "the way you get out");
  eq(reviewThesis(b, [], null, { key: "sizing" }).subject, "how much you are betting");
  eq(reviewThesis(b, [], null, { key: "risk-control" }).subject, "where your losses actually end");
});

test("with nothing costed the headline is what it was", () => {
  const b = book(130);
  const none = processStages(b, [CADENCE, GOOD]).bottleneck;
  eq(none, null);
  eq(reviewThesis(b, [CADENCE, GOOD], null, none).subject, "how soon you re-enter");
  eq(reviewThesis(b, [GOOD], null, none).subject, null);
});

test("the page hands the headline the same bottleneck the stages show", () => {
  ok(/reviewThesis\(closed, result\.findings, stats, process\?\.bottleneck\)/.test(review));
  ok(review.indexOf("const process = useMemo(") < review.indexOf("const thesis = useMemo("), "worked out first");
  ok(/<ProcessMap data=\{process\}/.test(review));
});

/* −31R from a handful of part-sold trades stood over −21R from sixty. */
const mixed = () => {
  const b = book(100, 12, 40);
  /* Bigger bets on losers: a sizing cost on every trade, so not thin. */
  return b.map((t, i) => (i < 28 && i % 4 === 0 ? { ...t, exits: [{ quantity: 100, price: 90 }], r: -1, riskAmt: 2500, riskPct: 2.5 } : t));
};

test("a provisional leak never names the page over an established one", () => {
  const b = mixed(), p = processStages(b, []);
  const exit = stage(p, "exit"), sizing = stage(p, "sizing");
  ok(exit.thin && exit.costR < sizing.costR && sizing.costR < 0 && !sizing.thin, `${exit.costR} thin beside ${sizing.costR}`);
  eq(p.bottleneck.key, "sizing");
  eq(reviewThesis(b, [], null, p.bottleneck).subject, "how much you are betting");
  ok(p.stages.indexOf(sizing) < p.stages.indexOf(exit), "and is ranked below it");
  ok(exit.state === "measured" || exit.state === "weak"); ok(exit.leak < 0, "with its figures kept");
});

test("only provisional leaks: neither sentence names one", () => {
  const b = book(100, 12, 40), p = processStages(b, []);
  ok(stage(p, "exit").leak < 0 && stage(p, "exit").thin);
  eq(p.bottleneck, null); ok(p.worstStage?.key !== "exit"); eq(p.provisionalOnly, true);
  eq(reviewThesis(b, [], null, p.bottleneck).subject, null);
});

test("exit is not said to be against a plan", () => {
  const code = review.replace(/\/\*[\s\S]*?\*\//g, "");
  ok(!/own plan/.test(code)); ok(/exit: "against holding it all to your last exit"/.test(code));
  ok(/s\.key === "exit" && \(\s*<span className="rv-proc-life">\{COST_AGAINST\.exit\}/.test(code));
});
