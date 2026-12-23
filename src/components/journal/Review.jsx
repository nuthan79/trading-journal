"use client";

import { useEffect, useMemo, useState } from "react";
import { REGIME_LABEL_FOR, indexSnapshot } from "@/lib/market";
import { SHOW_LAST_TEN } from "@/lib/flags";
import { useRegimeHistory } from "@/lib/useRegimeHistory";

import { ChevronDown } from "lucide-react";
import { track } from "@/lib/db";
import { level } from "@/components/MarketStrip";
import { reviewFindings, reviewThesis, recentBook } from "@/lib/analysis";
import { regimeIndex, REGIME_LABEL } from "@/lib/market";
import { useIndexTrend } from "@/lib/indexTrend";
import { signedPct, money } from "@/lib/format";
import Money from "@/components/Money";
import Link from "next/link";
import { setupGaps } from "@/lib/gaps";
import { isOpen } from "@/lib/positions";
import LosingRun from "./LosingRun";
import { processStages, recentCompliance, stopsUntested } from "@/lib/bottleneck";
import { needsMeasuring, measurePaths } from "@/lib/measure";
import { tickerFor } from "@/lib/bars";

/**
 * Behavioural review — arithmetic findings from the trader's own closed
 * trades: stop discipline, sizing, entries, exits, and how the trading
 * tracked the market regime. Every figure here is computed in
 * src/lib/analysis.js, so the page owes nothing to a third party and costs
 * nothing to run.
 *
 * A model-written summary used to sit on top of this. It was removed along
 * with its route: the endpoint spent an API key on every call and had no
 * authentication, which is fine for a private tool and untenable for a paid
 * one. The findings below were always the substance; the prose was a layer.
 */

const SEVERITY = {
  critical: { label: "Critical", color: "var(--short)" },
  warning: { label: "Warning", color: "var(--brass)" },
  /* Violet, not the body grey it used to be. Watch is a severity like the
     others and was the only one drawn in the same colour as ordinary text, so
     a card with nothing critical on it came out monochrome — the page reading
     as switched off rather than as calm. Violet sits apart from the red, brass
     and green already spoken for and carries no good/bad charge of its own,
     which is the whole meaning of Watch. */
  watch: { label: "Watch", color: "var(--violet)" },
  good: { label: "Good", color: "var(--long)" },
};

const SEVERITY_ORDER = ["critical", "warning", "watch", "good"];

const REGIME_COLOR = {
  uptrend: "var(--long)",
  pressure: "var(--brass)",
  correction: "var(--short)",
  unknown: "var(--ink3)",
};

/**
 * Turn a key into a label. `topDecileSharePct` reads as "Top decile share %".
 *
 * Words are lowercased after the first, because a row of Title Case Everywhere
 * reads like a form and these are sentences about someone's trading. Single
 * capitals and all-caps stay as they are, which keeps R and FY intact.
 */
/**
 * Keys whose generated label is technically correct and useless.
 *
 * `label()` turns camelCase into words, which gets "Sd risk %" and "Coeff
 * variation" and "Over2pct" — variable names with spaces in. These are the
 * ones a reader would have to already know the code to understand.
 */
const KEY_NAMES = {
  sdRiskPct: "Spread of risk",
  coeffVariation: "How spread out",
  over2pct: "Trades over 2%",
  avgRiskPct: "Average risk",
  minRiskPct: "Smallest risk",
  maxRiskPct: "Largest risk",
  firstQuarterAvg: "First quarter",
  lastQuarterAvg: "Most recent quarter",
  changePct: "Change",
  beyondStopCount: "Past the stop",
  beyondStopPct: "Share past the stop",
  medianLossR: "Typical loss",
  worstLossR: "Worst loss",
  avgOverrunR: "Average overrun",
  taggedIgnoredStop: 'Tagged "ignored the stop"',
  sizeOutcomeCorrelation: "Size vs outcome",
  avgRiskAfterLoss: "Risk after a loss",
  avgRiskAfterWin: "Risk after a win",
  differencePct: "Difference",
  sampleAfterLoss: "Trades after a loss",
  chargesRecordedPct: "Trades with charges",
  tradesWithNoCharges: "Trades with none",
  /* The unit lives in the label because value() will not invent one — the key
     carries a rate, not a percentage of anything the table knows about. */
  measuredChargeRatePctOfTurnover: "Charges as % of turnover",
  estimatedMissingCharges: "Estimated cost missing (₹)",
};

function label(key) {
  if (KEY_NAMES[key]) return KEY_NAMES[key];
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    // And between a run of capitals and the word that follows it, or
    // `tradesWithAFeeling` splits as "with AFeeling" and prints "afeeling".
    // One rule catches camelCase; it takes two to catch all of it.
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_]+/)
    .map((w, i) => {
      if (/^pct$/i.test(w)) return "%";
      if (/^[A-Z0-9]+$/.test(w)) return w;
      return i === 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase();
    })
    .join(" ")
    .replace(/ %/, " %");
}

/**
 * Units come from the key, and only where the key says so plainly.
 *
 * A suffix invented by inference is worse than none: a number labelled % that
 * is not one misleads in a way raw JSON never did. So only `…Pct`, `…Rate`,
 * `…R` and `expectancy` get a unit, and everything else is printed as it is.
 * The fix for a bare number is to name the key better, not to guess harder.
 */
function value(key, v) {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  /**
   * A cell that was handed an object printed `[object Object]` — String() on
   * anything non-scalar, straight into the table. It shipped that way in the
   * duplicate-positions evidence and showed nobody a single useful character.
   *
   * Compact JSON instead, because the failure this replaces was silent: the
   * fix for an ugly cell is to flatten the evidence at its source, and that
   * only happens if the cell is legible enough to notice. The table scrolls
   * sideways, so a long one costs nothing but its own width.
   */
  if (typeof v === "object") {
    const s = JSON.stringify(v);
    return s.length > 80 ? `${s.slice(0, 79)}…` : s;
  }
  if (typeof v !== "number") return String(v);
  const k = String(key);
  if (/Pct$/.test(k) || /Rate$/i.test(k)) return `${v}%`;
  if (k === "r" || /[a-z]R$/.test(k) || k === "expectancy") {
    return `${v > 0 ? "+" : ""}${v}R`;
  }
  return Number.isInteger(v) ? v.toLocaleString("en-IN") : String(v);
}

const isRow = (v) => v && typeof v === "object" && !Array.isArray(v);

/** A table from a list of like-shaped objects, columns taken from the union. */
function EvTable({ rows, firstCol }) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r.data)))];
  return (
    <div className="rv-ev-scroll">
      <table className="rv-ev-table">
        <thead>
          <tr>
            {firstCol && <th>{firstCol}</th>}
            {cols.map((c) => <th key={c} className="num">{label(c)}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {firstCol && <th scope="row">{r.name}</th>}
              {cols.map((c) => (
                <td key={c} className="num">
                  {r.data[c] === undefined ? "—" : value(c, r.data[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The evidence behind a finding, as something to read.
 *
 * It used to be `JSON.stringify(evidence, null, 2)` in a <pre>. That is
 * developer output: braces, quoted keys, camelCase, and a reader left to work
 * out that "topDecileSharePct" is a percentage. The numbers were always the
 * interesting part of these findings and they were the hardest part to look at.
 *
 * Four shapes cover every check: plain numbers, a list of like objects, an
 * object of objects (a matrix, one row per regime), and an object of plain
 * numbers. Anything unforeseen falls back to compact JSON rather than
 * disappearing — a finding that showed nothing would be worse than one that
 * showed something ugly.
 */
function Evidence({ data }) {
  const entries = Object.entries(data || {});
  if (!entries.length) return null;

  const flat = entries.filter(([, v]) => !v || typeof v !== "object");
  const blocks = entries.filter(([, v]) => v && typeof v === "object");

  return (
    <div className="rv-ev">
      {flat.length > 0 && (
        <dl className="rv-ev-facts">
          {flat.map(([k, v]) => (
            <div key={k}>
              <dt>{label(k)}</dt>
              <dd className="mono">{value(k, v)}</dd>
            </div>
          ))}
        </dl>
      )}

      {blocks.map(([k, v]) => {
        // A list of like-shaped things: the five biggest trades, say.
        if (Array.isArray(v) && v.length && isRow(v[0])) {
          return (
            <div key={k} className="rv-ev-block">
              <div className="rv-ev-cap">{label(k)}</div>
              <EvTable rows={v.map((d) => ({ data: d }))} />
            </div>
          );
        }
        if (Array.isArray(v)) {
          return (
            <div key={k} className="rv-ev-block">
              <div className="rv-ev-cap">{label(k)}</div>
              <div className="rv-ev-list mono">{v.join(" · ") || "—"}</div>
            </div>
          );
        }
        const inner = Object.entries(v);
        // An object of objects — one row each, keyed by name.
        if (inner.length && inner.every(([, iv]) => isRow(iv))) {
          return (
            <div key={k} className="rv-ev-block">
              <div className="rv-ev-cap">{label(k)}</div>
              <EvTable firstCol="" rows={inner.map(([name, d]) => ({ name: label(name), data: d }))} />
            </div>
          );
        }
        // An object of plain numbers.
        if (inner.length && inner.every(([, iv]) => !iv || typeof iv !== "object")) {
          return (
            <div key={k} className="rv-ev-block">
              <div className="rv-ev-cap">{label(k)}</div>
              <dl className="rv-ev-facts">
                {inner.map(([ik, iv]) => (
                  <div key={ik}>
                    <dt>{label(ik)}</dt>
                    <dd className="mono">{value(ik, iv)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        }
        return (
          <div key={k} className="rv-ev-block">
            <div className="rv-ev-cap">{label(k)}</div>
            <pre className="mono rv-ev-raw">{JSON.stringify(v, null, 2)}</pre>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Two shapes, three findings, no chart library.
 *
 * WHY NOT ONE PER FINDING. Fourteen bespoke SVGs is what the page that
 * inspired this did, and it could — it was drawn once, by hand, for one
 * export. This has to render whatever a live account contains, so every chart
 * is a shape with a contract rather than a drawing: give `strip` a list of
 * values and a line, give `bars` a list of labelled values.
 *
 * COLOURS COME FROM THE FINDING'S SEVERITY, not from a palette of their own.
 * The card already carries that colour on its left edge; a chart that
 * introduced a second one would make the reader work out whether the two mean
 * the same thing.
 */

/** Values on one axis with a line drawn through it. The whole point is how
 *  many sit past the line, so the region beyond it is tinted and those points
 *  take the finding's colour. */
function StripChart({ data, color }) {
  const W = 640, PAD = 34;
  const vs = data.points.map((p) => p.v);
  const lo = Math.min(...vs, data.threshold) - 0.25;
  const hi = Math.max(...vs, 0) + 0.15;
  const x = (v) => PAD + ((v - lo) / (hi - lo)) * (W - PAD * 2);
  const tx = x(data.threshold);
  const past = data.points.filter((p) => p.past).length;

  /**
   * Points can land on the same value, so they stack upward instead of
   * overprinting — an overlap would hide exactly the count being claimed.
   *
   * THE STACK IS SCALED TO FIT, not spaced at a fixed step. At a fixed 11px a
   * book with fifty losses clustered on a few values grew columns straight out
   * of the chart and through the label above it; spacing that looked right on
   * eight points was never going to hold on fifty. The tallest column decides
   * the step now, and the dots shrink with it so a dense column reads as a
   * column rather than a smear.
   */
  const seen = new Map();
  const tiers = data.points.map((p) => {
    const key = Math.round(x(p.v));
    const tier = seen.get(key) || 0;
    seen.set(key, tier + 1);
    return tier;
  });
  /**
   * THE BOX IS SIZED TO THE DATA, not the data fitted into a box.
   *
   * Height was fixed. A book whose losses spread thinly across many values
   * stacks nothing, so the tint became a large empty rectangle with a row of
   * dots along its floor — the chart claiming a lot of room to say very
   * little. It grows with the tallest column instead, and only compresses the
   * step when that column would otherwise run off the top.
   */
  const maxTier = Math.max(0, ...tiers);
  const LBL_Y = 28;                       // the "N past your stop" line
  /* 92, not 150. A book with many losses on a few values builds columns tall
     enough to make this the biggest thing on the card, and it is one finding
     among several — the stacks are there to be counted, not to dominate. */
  const MAX_STACK = 92;
  const step = maxTier * 11 > MAX_STACK ? MAX_STACK / maxTier : 11;
  const dotR = Math.max(2.2, Math.min(5, step * 0.46));
  const BASE = Math.max(58, LBL_Y + 16 + maxTier * step);
  /* Room for two lines under the axis now: the scale, then the captions.
     Was 46 with only the captions, which is why there was nowhere to put a
     number and the chart could be looked at but not read. */
  const H = BASE + 64;

  /**
   * A SCALE, BECAUSE UNTIL NOW THE DOTS HAD NO VALUES.
   *
   * Every bar chart on this screen prints its number at the end of the bar.
   * This one printed nothing at all: seven dots, an axis captioned "furthest
   * in front" with no figure on it, and no way to tell whether the rightmost
   * trade made 3R or 30R without hovering it. The chart was decoration with a
   * tooltip attached.
   *
   * Ticks on round numbers rather than at the data, so the axis reads the
   * same whatever the book contains, and one close to the threshold is
   * dropped — that line already carries its own value underneath it.
   */
  const span = hi - lo;
  const rough = span / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(rough || 1)));
  const n = rough / mag;
  const tickStep = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / tickStep) * tickStep; v <= hi; v += tickStep) {
    const rounded = +v.toFixed(6);
    if (Math.abs(x(rounded) - tx) < 20) continue;   // the threshold owns that spot
    ticks.push(rounded);
  }
  const placed = data.points.map((p, i) => ({
    ...p, cx: x(p.v), cy: BASE - tiers[i] * step,
  }));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rv-chart" role="img"
         aria-label={`${past} of ${data.points.length} past ${data.thresholdLabel}`}>
      {/* Everything worse than the line, shaded — the area the finding is about. */}
      {/* The area past the line, named inside itself — a tint with no label
          is decoration, and the count in it is the entire finding. */}
      <rect x={PAD} y={14} width={Math.max(0, tx - PAD)} height={BASE + 6 - 14}
            fill={color} opacity="0.08" />
      {/* The three captions were written for the stop-discipline chart and
          hardcoded into it. This shape now also plots how far trades went
          AGAINST you before working, where "past your stop" and "bigger
          losses" both describe the wrong thing — a dip is not a loss. Each
          falls back to the original wording, so the chart that had them
          reads exactly as it did. */}
      {past > 0 && (() => {
        const text = data.pastLabel
          ? `${past} ${data.pastLabel}` : `${past} past your stop`;
        /**
         * The caption sits INSIDE the tint when the tint is wide enough to
         * hold it, and beside it when it is not.
         *
         * It was always pinned to the left edge, which held while the only
         * chart of this shape tinted most of its width — a book with a lot of
         * losses past the stop. Plotting how far winners went AGAINST you
         * tints a sliver instead, and the caption ran straight through the
         * threshold line and out the other side.
         *
         * 6.2px a character is measured off the 11.5px semibold face this
         * uses; it only has to be close enough to choose a side.
         */
        const w = text.length * 6.2;
        const inside = tx - PAD > w + 12;
        return (
          <text x={inside ? PAD + 6 : Math.min(tx + 8, W - PAD - w)} y={28}
                className="rv-chart-val" fill={color}>
            {text}
          </text>
        );
      })()}
      <line x1={PAD} x2={W - PAD} y1={BASE + 6} y2={BASE + 6}
            stroke="var(--rule)" strokeWidth="1" />
      {ticks.map((v) => (
        <g key={v}>
          <line x1={x(v)} x2={x(v)} y1={BASE + 6} y2={BASE + 10}
                stroke="var(--rule)" strokeWidth="1" />
          <text x={x(v)} y={BASE + 22} textAnchor="middle" className="rv-chart-tick">
            {String(v).replace("-", "\u2212")}{data.unit}
          </text>
        </g>
      ))}
      <line x1={tx} x2={tx} y1={12} y2={BASE + 14} stroke={color}
            strokeWidth="1.5" strokeDasharray="4 3" />
      {(() => {
        /**
         * THREE LABELS ON ONE LINE, AND THE MIDDLE ONE MOVES.
         *
         * The threshold caption is centred on its own line, which is fine
         * while the line sits somewhere in the middle of the axis. On a chart
         * whose points are ALL past the threshold it sits hard against the
         * left edge instead, and "risk free \u00b7 1.5R" printed straight through
         * "least in front" \u2014 two captions in the same pixels, both unreadable.
         *
         * The end captions give way rather than the threshold one, because the
         * threshold is the only one carrying a number. 5.4px a character for
         * the 10.5px face; it only has to be close enough to decide whether
         * two strings touch.
         */
        const CH = 5.4;
        const mid = `${data.thresholdLabel} \u00b7 ${String(data.threshold).replace("-", "\u2212")}${data.unit}`;
        const left = data.leftLabel || "bigger losses";
        const right = data.rightLabel || `break even \u00b7 0${data.unit}`;
        const half = (mid.length * CH) / 2;
        return (
          <>
            <text x={tx} y={H - 22} textAnchor="middle" className="rv-chart-lbl" fill={color}>
              {mid}
            </text>
            {tx - half > PAD + left.length * CH + 8 && (
              <text x={PAD} y={H - 22} className="rv-chart-lbl">{left}</text>
            )}
            {tx + half < W - PAD - right.length * CH - 8 && (
              <text x={W - PAD} y={H - 22} textAnchor="end" className="rv-chart-lbl">{right}</text>
            )}
          </>
        );
      })()}
      {placed.map((p, i) => (
        <circle key={i} cx={p.cx} cy={p.cy} r={dotR}
                fill={p.past ? color : "var(--card)"}
                stroke={p.past ? color : "var(--ink3)"}
                strokeWidth={dotR > 3.4 ? 1.6 : 1}>
          <title>{`${p.label}: ${String(p.v).replace("-", "\u2212")}${data.unit}`}</title>
        </circle>
      ))}
    </svg>
  );
}

/** Labelled horizontal bars. Reads left to right like the sentence it
 *  replaces, and holds long labels — an exit reason is words, not a number. */
function BarsChart({ data, color }) {
  const rows = data.rows;
  /**
   * Both gutters are measured, not chosen.
   *
   * They were fixed at 132 and 84, which held until a chart arrived with
   * bigger numbers in it: "+128.30R · 135" ran past the viewBox and lost its
   * count, and a row named "The other 135" would have done the same on the
   * left. A gutter picked for the charts that existed when it was written is a
   * gutter that breaks on the next one — so each is taken from the longest
   * string it actually has to hold.
   *
   * 6.4 and 5.9 px per character are measured off this stylesheet's own
   * figures at 11.5px and 10.5px. Over-wide by a few pixels is invisible;
   * under-wide loses text.
   */
  const W = 640, ROW = 30;
  /**
   * Formatting follows the unit, because one rule does not fit them.
   *
   * R is signed and to two places — the sign is the point, and 0.93 against
   * 0.9 matters. A percentage is neither: a fill rate of "+100.00%" claims a
   * direction it does not have and pads two decimals onto a whole number, and
   * it was wide enough to clip on its own. Days take one place.
   */
  const dp = data.unit === "R" ? 2 : data.unit === "d" ? 1 : 0;
  const signed = data.unit === "R";
  const valueText = (r) =>
    `${signed && r.value > 0 ? "+" : ""}${r.value.toFixed(dp)}${data.unit}` +
    `${r.sub ? ` · ${r.sub}` : ""}${r.n != null ? ` · ${r.n}` : ""}`;
  const PAD_R = Math.max(60, Math.ceil(Math.max(...rows.map((r) => valueText(r).length)) * 6.4) + 14);
  const PAD_L = Math.max(90, Math.ceil(Math.max(...rows.map((r) => String(r.label).length)) * 5.9) + 14);
  const H = rows.length * ROW + 22;
  const vals = rows.map((r) => r.value);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  const x = (v) => PAD_L + ((v - lo) / span) * (W - PAD_L - PAD_R);
  const zero = x(0);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rv-chart" role="img"
         aria-label={rows.map((r) => `${r.label} ${r.value}${data.unit}`).join(", ")}>
      <line x1={zero} x2={zero} y1={4} y2={rows.length * ROW + 2}
            stroke="var(--rule)" strokeWidth="1" />
      {rows.map((r, i) => {
        const y = i * ROW + 6, h = ROW - 14;
        const x0 = Math.min(zero, x(r.value)), w = Math.abs(x(r.value) - zero);
        /* The weakest row is the finding on the exit-method card, so it is the
           one drawn solid; everything else recedes. Where no row is flagged
           (the size buckets) they share one weight and the shape does the
           talking. */
        const strong = r.worst || (r.worst === undefined && r.value === Math.min(...vals));
        return (
          <g key={i}>
            <text x={PAD_L - 10} y={y + h - 2} textAnchor="end" className="rv-chart-lbl">
              {r.label}
            </text>
            <rect x={x0} y={y} width={Math.max(2, w)} height={h}
                  fill={color} opacity={strong ? 0.9 : 0.42} rx="1" />
            <text x={Math.max(zero, x(r.value)) + 8} y={y + h - 2} className="rv-chart-val">
              {signed && r.value > 0 ? "+" : ""}{r.value.toFixed(dp).replace("-", "−")}{data.unit}
              {r.sub && <tspan className="rv-chart-lbl"> · {r.sub}</tspan>}
              {r.n != null && <tspan className="rv-chart-lbl"> · {r.n}</tspan>}
            </text>
          </g>
        );
      })}
      {/* At the card's edge, not the bar column's. PAD_L is measured off the
          longest label, so a caption hung on it started somewhere different
          on every card — 262, 290, 316, 377px on one page. */}
      {data.axisNote && (
        <text x={0} y={H - 3} className="rv-chart-lbl">{data.axisNote}</text>
      )}
    </svg>
  );
}

/** A value per trade, in order, with the claim drawn across it as lines.
 *  Dots not a path: these are separate decisions, not a continuous quantity,
 *  and joining them would invent a journey between two trades that had none. */
function SeriesChart({ data, color }) {
  /* PAD_R carries the band label, which is a value AND a phrase — "0.39% your
     average" lost its last word at 96. */
  /* An extra line of height when the quarter labels are drawn, or they land
     on top of the axis note. */
  const W = 640, H = data.steps ? 168 : 150;
  const PAD_L = 40, PAD_R = 138, TOP = 14, BASE = 112;
  /* Points may be plain numbers or {v, win}. */
  const pts = data.points.map((p) => (typeof p === "number" ? { v: p, win: null } : p));
  /* The bands were the first and last quarter. With the full step line drawn
     they say the same thing twice, so the steps replace them when present. */
  const bands = data.steps ? [] : (data.bands || []);
  const hi = Math.max(...pts.map((p) => p.v), ...bands.map((b) => b.value),
                      ...(data.steps || []).map((q) => q.value)) * 1.08;
  const x = (i) => PAD_L + (i / Math.max(1, pts.length - 1)) * (W - PAD_L - PAD_R);
  const y = (v) => BASE - (v / (hi || 1)) * (BASE - TOP);
  const won = pts.filter((p) => p.win === true).length;
  const lost = pts.filter((p) => p.win === false).length;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="rv-chart" role="img"
         aria-label={`Risk per trade across ${pts.length} trades`}>
      <line x1={PAD_L} x2={W - PAD_R} y1={BASE} y2={BASE} stroke="var(--rule)" />
      {/*
        TWO SCALES, ONE ON EACH EDGE. The share of the account on the left, the
        rupees it came to on the right — the same quantity in the two units a
        trader actually thinks in, without either one sitting on the data.
        Drawn as rules rather than floating text so it is clear they belong to
        the whole chart and not to any point in it.
      */}
      <line x1={PAD_L} x2={PAD_L} y1={TOP - 2} y2={BASE} stroke="var(--rule)" />
      <text x={PAD_L - 6} y={TOP + 4} textAnchor="end" className="rv-chart-lbl">
        {hi.toFixed(2)}{data.unit}
      </text>
      <text x={PAD_L - 6} y={BASE + 4} textAnchor="end" className="rv-chart-lbl">0</text>
      {data.rupeeAxis && (
        <>
          <line x1={W - PAD_R} x2={W - PAD_R} y1={TOP - 2} y2={BASE} stroke="var(--rule)" />
          <text x={W - PAD_R + 7} y={TOP + 4} className="rv-chart-lbl">
            {money(Math.round(hi * data.rupeeAxis.perPct))}
          </text>
          <text x={W - PAD_R + 7} y={BASE + 4} className="rv-chart-lbl">
            {money(0)}
          </text>
        </>
      )}
      {/* Coloured by outcome, not by severity — the one place on this screen a
          second colour earns itself, because it carries a fact the shape
          cannot: whether the bet worked. Green and red are already what gain
          and loss mean everywhere else in the app, so nothing new is being
          taught. A trade with no R stays grey rather than guessing. */}
      {pts.map((p, i) => (
        /* pointerEvents none: the quarter band underneath is the hover target,
           and a dot intercepting it would leave silent gaps across the chart
           wherever a trade happened to sit. */
        <circle key={i} cx={x(i)} cy={y(p.v)} r="2.6"
                fill={p.win === null ? "var(--ink3)" : p.win ? "var(--long)" : "var(--short)"}
                opacity={p.win === null ? 0.35 : 0.65} pointerEvents="none" />
      ))}
      {/* The quarterly path, drawn as steps rather than a smoothed line: each
          segment is one quarter's average and holds flat across it, because
          that IS what the number is — an average over a period, not a value at
          a moment. A curve through them would invent movement between
          quarters that nothing measured. */}
      {data.steps && data.steps.length > 1 && (() => {
        /**
         * The level, not just the shape.
         *
         * A staircase with no numbers on it says risk moved and refuses to say
         * to what — which is the half of the claim a reader cannot supply
         * themselves. So each tread carries its own average.
         *
         * IT DOES GET CUMBERSOME, at about a dozen quarters, where the treads
         * are narrower than the numbers standing on them. So a label is drawn
         * only where its own segment has room, and if that silences nearly
         * everything the first and last are forced back — the two that carry
         * the "from here to here" the finding is actually about.
         */
        const st = data.steps;
        /* Only the quarter name rides under the axis now — the levels moved to
           the two scales at the edges, which is where a value that applies to
           the whole chart belongs. Centre-to-centre distance between adjacent
           labels IS the segment width, so one fits when the segment is as wide
           as the string plus a small gap. */
        const wide = (q) => x(q.to) - x(q.from) >= String(q.label).length * 5.6 + 10;
        const roomy = st.filter(wide).length;
        const show = (q, i) => wide(q) || (roomy < 2 && (i === 0 || i === st.length - 1));
        return (
          <>
            {/**
              * One invisible band per quarter, carrying that quarter's numbers
              * as a native tooltip.
              *
              * The levels moved to the edges so they would stop sitting on the
              * data; hover is where they come back on demand, per quarter,
              * without anything being drawn. A <title> rather than a built
              * tooltip because it costs no state, follows keyboard focus, and
              * is read out rather than merely seen.
              *
              * Drawn BEFORE the line so the line still reads as the top layer,
              * and spanning the full plot height so the whole column is the
              * target rather than a 2px stroke.
              */}
            {st.map((q, i) => (
              <rect key={`h${i}`} x={x(q.from)} y={TOP - 2}
                    width={Math.max(1, x(q.to) - x(q.from))} height={BASE - TOP + 2}
                    fill="transparent" pointerEvents="all">
                <title>
                  {`${q.label} · ${q.value.toFixed(2)}${data.unit} per trade` +
                   (q.amount != null ? ` · ${money(q.amount)} average` : "")}
                </title>
              </rect>
            ))}
            <path
              d={st.map((q, i) => {
                const x0 = x(q.from), x1 = x(q.to);
                return `${i ? "L" : "M"} ${x0} ${y(q.value)} L ${x1} ${y(q.value)}`;
              }).join(" ")}
              fill="none" stroke={color} strokeWidth="2.2"
              strokeLinejoin="round" strokeLinecap="round"
              opacity="0.9" pointerEvents="none" />
            {st.map((q, i) => {
              const mid = (x(q.from) + x(q.to)) / 2;
              return (
                <g key={i}>
                  {show(q, i) && (
                    <text x={mid} y={BASE + 14} textAnchor="middle" className="rv-chart-lbl">
                      {q.label}
                    </text>
                  )}
                </g>
              );
            })}
          </>
        );
      })()}
      {/* Drawn after the points so the claim sits on top of its evidence. */}
      {bands.map((b, i) => (
        <g key={i}>
          <line x1={PAD_L} x2={W - PAD_R} y1={y(b.value)} y2={y(b.value)}
                stroke={color} strokeWidth={b.strong ? 2 : 1.4}
                strokeDasharray={b.strong ? "" : "5 4"} opacity={b.strong ? 1 : 0.6} />
          {/* Inside the plot when the rupee scale owns the right gutter —
              drawn there they printed straight through it. */}
          <text
            x={data.rupeeAxis ? W - PAD_R - 8 : W - PAD_R + 8}
            y={y(b.value) - 7}
            textAnchor={data.rupeeAxis ? "end" : "start"}
            className={b.strong ? "rv-chart-val" : "rv-chart-lbl"}
            fill={b.strong ? color : "var(--ink3)"}>
            {b.value}{data.unit} {b.label}
          </text>
        </g>
      ))}
      {/* Note and legend share one baseline — stacked, they sat on top of the
          figure caption below and the two lines overlapped. The legend starts
          after the note, measured off its own length rather than a guessed
          offset, since the note differs per finding. */}
      {/* At the card's edge, as the bar charts have it, so every caption on
          the page starts at one x. */}
      {data.axisNote && (
        <text x={0} y={H - 6} className="rv-chart-lbl">{data.axisNote}</text>
      )}
      {data.pointLegend && (won > 0 || lost > 0) && (() => {
        const after = data.axisNote ? data.axisNote.length * 5.35 + 26 : PAD_L;
        return (
          <g>
            <circle cx={after + 4} cy={H - 10} r="3.4" fill="var(--long)" opacity="0.65" />
            <text x={after + 13} y={H - 6} className="rv-chart-lbl">{won} won</text>
            <circle cx={after + 74} cy={H - 10} r="3.4" fill="var(--short)" opacity="0.65" />
            <text x={after + 83} y={H - 6} className="rv-chart-lbl">{lost} lost</text>
          </g>
        );
      })()}
    </svg>
  );
}

function FindingChart({ chart, color }) {
  if (!chart) return null;
  if (chart.type === "strip") return <StripChart data={chart} color={color} />;
  if (chart.type === "bars") return <BarsChart data={chart} color={color} />;
  if (chart.type === "series") return <SeriesChart data={chart} color={color} />;
  return null;
}

/**
 * A finding, read as a page rather than a paragraph.
 *
 * ORDER IS THE POINT. What was measured, then the numbers, then the reasoning,
 * then what it means. The old card put all four in one dense paragraph and led
 * with the arithmetic — "18 of 54 losing trades (33%) closed worse than −1.15R,
 * averaging −1.42R" — which asks somebody to parse a sentence to learn
 * something a number could have shown them, and buries the conclusion at the
 * end where it reads as an afterthought.
 *
 * THE FIGURES ARE LIFTED OUT OF THE PROSE, NOT ADDED TO IT. Every one already
 * appeared in the detail text; they are the same facts, given a size that
 * matches how much they matter.
 *
 * THE VERDICT IS THE PART PEOPLE CAME FOR, so it is last and it is marked. A
 * finding that measures something and never says what to do about it is a
 * statistic, not a review.
 *
 * FALLS BACK CLEANLY. A finding with no `figures` renders the way it always
 * did, so the eight not yet rewritten are unaffected.
 */
function FindingCard({ f, n }) {
  const sev = SEVERITY[f.severity] || SEVERITY.watch;
  const rich = Array.isArray(f.figures) && f.figures.length > 0;

  /*
   * ONE LINE IN THE OPEN. A card used to stack an opening line, a detail
   * paragraph and a "What it means" box — three passes of prose over one
   * finding, on every card, with up to a dozen cards on the page. What stays
   * visible is the title, one line, the chart and the figures; the rest is
   * one click down, with the evidence.
   *
   * THE LINE IS THE CONCLUSION, NOT THE METHOD. It used to be the lede, which
   * explains how the chart was built — read before the chart, by somebody who
   * has not yet seen what it says. The verdict is what the finding means, and
   * that is what belongs under the title; the lede moves down with the
   * workings, and onto the chart as a hover for anyone who wants it there.
   *
   * A card with no figures still shows its detail, since that is all it has.
   */
  const oneLine = rich ? (f.verdict || f.lede) : f.detail;
  const moreDetail = rich && f.detail;
  const moreLede = rich && f.verdict && f.lede;
  const hasMore = moreDetail || moreLede || f.evidence;

  return (
    <div className="rv-card" style={{ borderLeftColor: sev.color }}>
      <div className="rv-card-head">
        <span className="rv-tag" style={{ color: sev.color, borderColor: sev.color }}>{sev.label}</span>
        <div className="rv-title">{f.title}</div>
      </div>

      {rich ? (
        <>
          {oneLine && <p className="rv-lede">{oneLine}</p>}
          {/* The chart is the centre of the card, not an illustration under
              it. The figures that used to sit here in boxes now read as its
              caption — the same numbers, but a legend for something you can
              already see rather than three tiles to be taken on trust. */}
          {f.chart && <FindingChart chart={f.chart} color={sev.color} />}
          {f.figures.length > 0 && (
            <p className="rv-cap">
              {f.figures.map((g, i) => (
                <span key={i}>
                  {/*
                    A figure can overrule the card's severity colour and its
                    size, because a card is not always one register throughout.
                    The sizing advice is the case that forced it: on a card
                    coloured GOOD, one of the three figures is what a bad trade
                    would cost, and printing a loss in the same green as the
                    encouragement reads as though the loss were the good news.

                    `lead` is for the figure the card is actually recommending,
                    so the eye lands on the number to act on rather than on the
                    one it should move away from.
                  */}
                  <b className={g.lead ? "rv-fig-lead" : undefined}
                     style={{ color: g.tone === "neg" ? "var(--short)"
                       : g.tone === "dim" ? "var(--ink3)" : sev.color }}>
                    {g.value}
                  </b> {g.label}
                </span>
              ))}
            </p>
          )}
        </>
      ) : (
        <p className="rv-detail">{oneLine}</p>
      )}

      {hasMore && (
        <details className="rv-evidence">
          <summary>{moreDetail || moreLede ? "Why, and the numbers" : "Check the numbers"}</summary>
          {/* The method, now that the conclusion has been read and the chart
              seen. It was the first thing on the card and explained a picture
              nobody had looked at yet. */}
          {moreLede && (
            <p className="rv-verdict" style={{ borderLeftColor: sev.color }}>
              <b className="rv-verdict-cap">How this is measured</b>
              {f.lede}
            </p>
          )}
          {moreDetail && <p className="rv-detail">{f.detail}</p>}
          {f.evidence && <Evidence data={f.evidence} />}
        </details>
      )}
    </div>
  );
}

const STATE_WORD = {
  weak: "Leaking", watch: "Worth watching", improving: "Improving",
  solid: "Solid", measured: "Holding", quiet: "Nothing to flag",
  unmeasured: "Not recorded",
};
const STATE_COLOUR = {
  weak: "var(--short)", watch: "var(--violet)", improving: "var(--brass)",
  solid: "var(--long)", measured: "var(--ink2)", quiet: "var(--ink3)",
  unmeasured: "var(--ink3)",
};

/** "a, b and c" — the plain English version. Joining with " and " throughout
 *  produced "Selection and Timing and Cadence" on the first render. */
const listWords = (xs) =>
  xs.length <= 1 ? (xs[0] || "")
  : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/**
 * One recent stretch of trading, read the way somebody opens this screen on a
 * Sunday: what closed, whether the stops held, how steady the sizing was.
 *
 * Two of these render — the last seven days and the last ten closed trades —
 * over the same three questions and two different samples. Written once
 * because two copies of a strip drift, and the whole point of showing them
 * together is that they are compared line for line.
 *
 * Its classes are in the global style block, which is what lets this be a
 * component at all: a scoped `<style jsx>` reaches nothing rendered from in
 * here. See the styled-jsx note in CLAUDE.md.
 */
/** Fewer closed trades than this in the last seven days and the week strip
 *  gives way to the last ten — see ProcessMap. */
const WEEK_MIN_CLOSED = 3;

function ProcessWindow({ w, quiet }) {
  if (!w) return null;
  return (
    <div className="rv-proc-week" data-quiet={w.trades === 0 ? "1" : undefined}>
      <div className="rv-proc-week-h">
        {w.last ? `Last ${w.last} taken` : `Last ${w.days} days`}
        {w.from && w.to && <span className="rv-dim"> · {w.from} to {w.to}</span>}
      </div>
      {w.trades === 0 ? (
        <p className="rv-proc-week-p">{quiet}</p>
      ) : (
        <ul className="rv-proc-week-l">
          <li>
            <b>{w.trades}</b> closed
            {w.netR != null && (
              <span className="rv-dim">
                {" "}· {w.won} won, {w.lost} lost ·{" "}
                <b style={{ color: w.netR >= 0 ? "var(--long)" : "var(--short)" }}>
                  {w.netR > 0 ? "+" : ""}{w.netR}R
                </b>
                {/* AND WHAT THAT WAS IN MONEY. R is the unit this page argues
                    in, and it stays the bold one — but "−11.5R" is a size
                    nobody feels. These are closed positions, so pnl is what
                    was realised and not a mark. */}
                {w.netPnl != null && (
                  <span style={{ color: w.netPnl >= 0 ? "var(--long)" : "var(--short)" }}>
                    {" "}· <Money v={w.netPnl} />
                  </span>
                )}
              </span>
            )}
            {/* THE SHAPE, NOT ONLY THE COUNT. Nine losses scattered through
                ten trades is variance; nine at the end is a regime, and the
                sentence cannot tell them apart. Oldest on the left, so the
                eye lands on what just happened. Only on the fixed sample —
                a week of three marks is a row of dots, not a sequence. */}
            {w.last && w.marks?.length > 0 && (
              <span className="rv-marks"
                    title={"Each trade in this sample, oldest first — filled for a "
                      + "winner, hollow for a loser."}>
                {w.marks.map((m, i) => (
                  <i key={i} data-w={m > 0 ? 1 : 0} />
                ))}
              </span>
            )}
          </li>
          <li>
            {w.losses === 0 ? (
              <>{stopsUntested(w)}</>
            ) : w.overruns === 0 ? (
              <><b style={{ color: "var(--long)" }}>Every stop held</b> — {w.losses}{" "}
                {w.losses === 1 ? "loss" : "losses"}, none past 1R.</>
            ) : (
              <>
                <b style={{ color: "var(--short)" }}>
                  {w.overruns} of {w.losses}
                </b>{" "}
                {w.losses === 1 ? "loss" : "losses"} ran past the stop
                {w.overrunSymbols.length > 0 && (
                  <span className="rv-dim"> · {w.overrunSymbols.join(", ")}</span>
                )}
              </>
            )}
          </li>
          {w.riskMin != null && (
            <li>
              Risk {w.riskMin}%
              {w.riskMax !== w.riskMin && <> to {w.riskMax}%</>}
              <span className="rv-dim"> per trade</span>
            </li>
          )}
          {/*
            THE SAMPLE READ AGAINST THE BOOK. "+23.2R" cannot be judged on
            its own; beside a usual ten it can. Only on the fixed sample —
            "your usual seven days" is a claim about pace rather than about
            trading, and a week that happened to be quiet would read as a
            slump it was not.
          */}
          {w.last && w.stillOpen > 0 && (
            <li className="rv-dim rv-sub"
                title={`${w.stillOpen} more ${w.stillOpen === 1 ? "entry" : "entries"} from `
                  + "this stretch have not resolved, so they are not counted above. An entry "
                  + "can only be closed already if it resolved fast, and fast mostly means "
                  + "stopped out — these are the ones still running."}>
              {w.stillOpen} more taken since, still open
            </li>
          )}
          {w.last && w.baseline && (
            <li className="rv-dim rv-sub">
              <span title={`The other ${w.baseline.n} closed trades in this book, `
                + `averaging ${w.baseline.perTrade > 0 ? "+" : ""}${w.baseline.perTrade}R each. `
                + `These ${w.trades} are left out of it, so the comparison is against `
                + `everything except themselves.`}>
                Usual {w.trades}: {w.baseline.expectedWins} won ·{" "}
                {w.baseline.expectedR > 0 ? "+" : ""}{w.baseline.expectedR}R
              </span>
            </li>
          )}
          {w.assumedStops > 0 && (
            <li className="rv-dim rv-sub">
              {w.assumedStops} carried an assumed stop, so {w.assumedStops === 1
                ? "it is" : "they are"} not counted above.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * The process as stages, ranked by what each one is costing.
 *
 * WHY A TABLE AND NOT SIX CARDS. Six cards is what the findings below already
 * are, and the entire point of this block is the comparison between stages —
 * which is a thing you read across rows, not by scrolling. The bar in the cost
 * cell carries the ranking at a glance; the numbers beside it are for the one
 * row you stop on.
 *
 * THE COST COLUMN IS BLANK ON PURPOSE for three of the six stages. Only three
 * have a baseline the trader themselves set, and filling the gap with a
 * plausible estimate would make the two kinds of number indistinguishable —
 * see the note at the top of bottleneck.js. An empty cell says "not costed"
 * more honestly than any figure could.
 */
/* What each costed stage is measured against. Exit's is a comparison, not a
   plan anybody made. */
const COST_AGAINST = {
  sizing: "against your usual size",
  "risk-control": "against your own stops",
  exit: "against holding it all to your last exit",
};

function ProcessMap({ data, week, lastTen, closed }) {
  if (!data) return null;
  const showTen = SHOW_LAST_TEN && lastTen?.trades > 0;
  const { stages, bottleneck, strong, unmeasured } = data;

  /* One scale across every bar so the lengths mean something relative to each
     other. Gains and leaks share it — a partial that protected the account is
     drawn at the same scale as a stop that did not hold. */
  const span = Math.max(...stages.map((s) => Math.abs(s.costR || 0)), 1);

  return (
    <section className="rv-proc">
      <div className="eyebrow">Your process, stage by stage</div>

      <h3 className="rv-proc-h">
        {bottleneck ? (
          <>
            The bottleneck is <em>{bottleneck.name.toLowerCase()}</em>. It has cost you{" "}
            {Math.abs(bottleneck.costR)}R
            {/* money() emits "₹8.26 L" — one value, one space, and on a narrow
                screen the headline broke the line between the number and its
                tier. */}
            {bottleneck.costRupees
              ? <> — <span style={{ whiteSpace: "nowrap" }}><Money v={Math.abs(bottleneck.costRupees)} /></span></>
              : null}
            {" "}{COST_AGAINST[bottleneck.key]}.
          </>
        ) : data.worstStage && (data.worstStage.state === "weak" || data.worstStage.state === "watch") ? (
          /**
           * A THIRD CASE, BECAUSE TWO WERE NOT ENOUGH ONCE THE PATH FINDINGS
           * ARRIVED.
           *
           * The fallback said "what is left is what you cannot see yet",
           * which was true while only three stages had any evidence at all.
           * Exit now rests on three real measurements and none of them is
           * costed — deliberately, since what a trade reached is not a
           * baseline anybody set — so a stage can be plainly weak with no
           * number beside it. Saying nothing was found would be wrong; so
           * would naming it a bottleneck, which is a claim about cost.
           */
          <>
            {data.provisionalOnly ? "Nothing here is costed on enough trades to call yet"
              : "Nothing here can be costed against a baseline you set"}. The stage carrying the
            most anyway is <em>{data.worstStage.name.toLowerCase()}</em>.
          </>
        ) : (
          data.provisionalOnly
            ? <>No stage is leaking on enough trades to call yet. The ones marked provisional are below.</>
            : <>No stage is measurably leaking. What is left is what you cannot see yet.</>
        )}
      </h3>

      {/* One line. It was five sentences on why only three stages carry a
          cost; the "not costed" in those rows now says it where it applies. */}
      <p className="rv-proc-lead">
        Each stage is a decision you make on every trade, in order. Three carry a cost:
        sizing against your usual size, risk control against your stop, and exit against
        holding it all to your last exit. The rest are ranked.
      </p>

      {/* Above the strips because it is the conclusion they lead to, and
          because somebody opening this tab to ask how the recent trading has
          gone should not have to read two rows of figures to find out.
          Holdings carries one line pointing here — see LosingRun. */}
      <LosingRun closed={closed} />

      {/* Under WEEK_MIN_CLOSED the week is a line like "1 closed · 0 won, 1
          lost" — a sample too small to say anything — so it gives way and the
          last ten carry the recent period alone. Only while they are there to
          carry it: without them the week, quiet or not, is all there is. */}
      {(!showTen || week?.trades >= WEEK_MIN_CLOSED) && <ProcessWindow w={week} quiet={
        <>Nothing closed. The ranking above needs dozens of trades to move, so a quiet
          week changes none of it — that is the point of looking at this weekly rather
          than recomputing it.</>
      } />}

      {/* The same three questions of a fixed sample. A week goes quiet when
          you do; ten trades is always ten trades, and the dates it spans say
          how fast you have been trading without being asked. On trial — see
          SHOW_LAST_TEN in flags.js. Hidden while there are none, rather than
          printed empty beside a week that already said so. */}
      {showTen && <ProcessWindow w={lastTen} quiet={null} />}

      <div className="rv-proc-scroll">
        <table className="rv-proc-t">
          <thead>
            <tr>
              <th>Stage</th>
              <th>State</th>
              <th className="num">
                What it cost you
                <span className="rv-proc-th-sub">recent trades, where measurable</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {stages.map((s) => {
              const w = s.costR != null ? (Math.abs(s.costR) / span) * 100 : 0;
              const good = (s.costR || 0) > 0;
              return (
                <tr key={s.key} data-state={s.state}>
                  {/* What the reading rests on, on hover over the stage — it was a
                      fourth column of method beside every result. */}
                  <th scope="row" title={s.findingTitle
                    || (s.reason === "no-data"
                      ? "Nothing recorded that would show this"
                      : s.reason === "no-finding"
                      ? "Every check on this stage ran and found nothing"
                      : "Measured, nothing to flag")}>
                    <span className="rv-proc-step">{s.step}</span>
                    <span className="rv-proc-name">{s.name}</span>
                    <span className="rv-proc-blurb">{s.blurb}</span>
                  </th>
                  <td>
                    <span className="rv-proc-chip" style={{ color: STATE_COLOUR[s.state] }}>
                      {STATE_WORD[s.state]}
                    </span>
                    {/* Kept in sight: a reading on a handful of trades should
                        not look as settled as one on a hundred. */}
                    {s.thin && s.state !== "unmeasured" && (
                      <span className="rv-proc-thin" title={`Only ${s.sample} trades`}> provisional</span>
                    )}
                  </td>
                  <td className="num">
                    {s.costR == null ? (
                      <span className="rv-proc-none">not costed</span>
                    ) : (
                      <>
                      <span className="rv-proc-cost">
                        <span className="rv-proc-bar">
                          <i style={{
                            width: `${w}%`,
                            background: good ? "var(--long)" : "var(--short)",
                          }} />
                        </span>
                        <b style={{
                          color: s.costR === 0 ? "var(--ink3)"
                            : good ? "var(--long)" : "var(--short)",
                        }}>
                          {s.costR === 0 ? "" : good ? "+" : "−"}{Math.abs(s.costR)}R
                        </b>
                        {s.costRupees ? (
                          <span className="rv-dim"><Money v={Math.abs(s.costRupees)} /></span>
                        ) : null}
                      </span>
                      {/* The lifetime figure sits under the recent one rather
                          than replacing it. The gap between the two is the
                          part worth reading: a leak that is shrinking and one
                          that is not look identical with a single number. */}
                      {s.key === "exit" && (
                        <span className="rv-proc-life">{COST_AGAINST.exit}</span>
                      )}
                      {s.basis === "recent" && s.lifetimeCostR != null &&
                       Math.abs(s.lifetimeCostR - s.costR) > 0.5 && (
                        <span className="rv-proc-life">
                          of {s.lifetimeCostR > 0 ? "+" : "−"}
                          {Math.abs(s.lifetimeCostR)}R all time
                          {/* Not when the chip beside it already says so. */}
                          {s.trend && s.trend !== s.state && <> · {s.trend}</>}
                        </span>
                      )}
                      </>
                    )}
                  </td>

                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="rv-proc-foot">
        {strong.length > 0 && (
          <>Holding up: {listWords(strong).toLowerCase()}. </>
        )}
        {unmeasured.length > 0 && (
          <>
            {listWords(unmeasured)} {unmeasured.length === 1 ? "is" : "are"} dark — not
            passing, just unrecorded. Whatever is happening there is not in any number on
            this page.
          </>
        )}
      </p>
    </section>
  );
}

/**
 * The offer to read the price path, shown only while there is one to read.
 *
 * WHY IT IS A BUTTON AND NOT AUTOMATIC. It fetches history for every symbol in
 * the book from an unofficial endpoint that rate-limits, and doing that
 * unasked on page load would mean a screen that sometimes takes a minute to
 * settle for reasons the reader cannot see. Asking also makes the cost
 * legible: this reads market history, it writes to your trades, and you
 * started it.
 *
 * IT SAYS WHAT IT CANNOT DO BEFORE IT RUNS. BSE listings and trades carrying
 * an assumed stop are skipped, and both are common enough that discovering it
 * afterwards — as a count that quietly does not add up — would read as a bug.
 */
function MeasureOffer({ trades, onMeasured }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);

  const todo = useMemo(() => needsMeasuring(trades), [trades]);
  const skippable = useMemo(() => {
    const closedOnes = (trades || []).filter((t) => t.status === "closed" && !t.path_to);
    /* Not "on BSE" — that was wrong, and BSE reads fine through its ticker.
       What cannot be read is a symbol that is still a bare scrip code because
       its ISIN never resolved. */
    const unresolved = closedOnes.filter((t) => !tickerFor(t.symbol, t.exchange));
    return {
      unresolved: unresolved.length,
      assumed: closedOnes.filter(
        (t) => tickerFor(t.symbol, t.exchange) && t.stop_source === "assumed"
      ).length,
    };
  }, [trades]);

  if (!todo.length && !result) return null;

  const run = async () => {
    setBusy(true); setResult(null);
    try {
      const r = await measurePaths(trades, setProgress);
      setResult(r);
      if (r.measured > 0) await onMeasured?.();
    } catch (err) {
      setResult({ measured: 0, skipped: 0, stopped: err?.message || "Could not read price history." });
    } finally {
      setBusy(false); setProgress(null);
    }
  };

  return (
    <section className="rv-measure">
      <div className="eyebrow" style={{ marginBottom: 6 }}>Not measured yet</div>
      <p className="rv-measure-p">
        The journal knows what these trades returned, not what they offered along the way.
        Reading the daily closes for each one adds the checks that compare a trade against
        its own best price — how much of a move you kept, which trades got in front and came
        back, and which ran hardest in their first week.
      </p>
      <div className="rv-measure-row">
        <button className="btn" onClick={run} disabled={busy}>
          {busy
            ? progress?.phase === "saving" ? "Saving…" : "Reading price history…"
            : `Measure ${todo.length} trade${todo.length === 1 ? "" : "s"}`}
        </button>
        {busy && progress?.total > 0 && (
          <span className="rv-dim">{progress.done} of {progress.total} symbols</span>
        )}
        {!busy && (skippable.unresolved > 0 || skippable.assumed > 0) && (
          <span className="rv-dim">
            {skippable.unresolved > 0 && `${skippable.unresolved} are still recorded under a scrip
              code rather than a ticker, so there is no price history to look up — correcting the
              symbol on those trades makes them readable`}
            {skippable.unresolved > 0 && skippable.assumed > 0 && " · "}
            {skippable.assumed > 0 && `${skippable.assumed} carry an assumed stop, so there is no
              real 1R to measure against`}
          </span>
        )}
      </div>
      {result && (
        <p className="rv-measure-p" style={{ marginTop: 10 }}>
          {result.measured > 0
            ? `Measured ${result.measured} trade${result.measured === 1 ? "" : "s"}.`
            : "Nothing new was measured."}
          {result.skipped > 0 && (
            <>
              {" "}{result.skipped} could not be read
              {/* The upstream reason, so a failure explains itself instead of
                  leaving the reader to guess between a rate limit, a bad
                  symbol and a service that is simply down. */}
              {/* NAMED, not counted. "1 HTTP 404" is unactionable; the symbol
                  is the whole fix. Capped at six so one bad import cannot
                  print a paragraph of tickers. */}
              {result.reasons?.length > 0 && (
                <> — {result.reasons.map((r) => {
                  const shown = (r.symbols || []).slice(0, 6).join(", ");
                  const more = (r.symbols?.length || 0) - 6;
                  return `${shown}${more > 0 ? ` +${more} more` : ""} (${r.why})`;
                }).join("; ")}</>
              )}.
              {result.reasons?.some((r) => /404/.test(r.why)) && (
                <> A 404 means the price source has no such ticker — usually a
                  listing that was renamed or delisted, or a symbol that never
                  resolved on import. Correcting it on the trade is the fix.</>
              )}
            </>
          )}
          {result.stopped && (
            <>
              {" "}<b>Stopped early:</b> {result.stopped} Everything measured so far is saved —
              running it again picks up the rest.
            </>
          )}
        </p>
      )}
    </section>
  );
}

export default function Review({ closed, stats, all, diary, onMeasured }) {
  /**
   * Setup fields the form no longer asks for by default.
   *
   * Folding them away only works if something eventually asks. Left alone the
   * "Base pattern" cut does not break, it hollows — one huge "Not recorded"
   * row with the real patterns as slivers beside it, and nobody ever decides
   * to lose it. This is the asking.
   */
  const gaps = useMemo(() => setupGaps(closed, recentBook(closed)), [closed]);

  // Opening the review is the habit this journal is actually for — recording
  // trades is bookkeeping, reading them back is the point.
  useEffect(() => { track("review_opened"); }, []);

  /* The market regime behind the findings — loaded and kept for the session
     by the shared hook, which the diary's day strip reads as well. */
  const market = useRegimeHistory();
  const indexName = market.indexName;

  const regimes = useMemo(
    () => (market.classified.length ? regimeIndex(market.classified) : null),
    [market.classified]
  );

  /* Where the small-cap index stood against its 20-day average at the close
     before each entry, for the index-trend finding. India only; null
     elsewhere, and the finding stays silent. */
  const trend = useIndexTrend(true);
  const scored = useMemo(
    () => (trend.series ? closed.map((t) => ({ ...t, idx20: trend.distanceAt(t.entry_date) })) : closed),
    [closed, trend]
  );

  const result = useMemo(
    () => reviewFindings(scored, { regimes, stats, all, diary }),
    [scored, regimes, stats, all, diary]
  );

  /* A finding that only reports something not yet recorded — "not enough
     diary entries to read your moods" — is a gap, not a card: it joins the
     "Worth filling in" rows above instead of taking a card's height to say
     nothing is there. */
  const moodGap = useMemo(() => result.findings.find((f) => f.absence) || null, [result]);

  const groups = useMemo(() => {
    const by = { critical: [], warning: [], watch: [], good: [] };
    result.findings.forEach((f) => { if (by[f.severity] && !f.absence) by[f.severity].push(f); });
    return by;
  }, [result]);

  /**
   * WHICH GROUPS ARE OPEN. Every finding the record supports used to render at
   * once — Critical, Warning, Watch and Good, up to a dozen cards. Critical and
   * Warning are what to act on and stay open; Watch and Good fold to a count
   * you can open. Watch used to open when nothing was critical or a warning;
   * it no longer does — six watch cards were half the page for the least
   * actionable content on it, and the verdict and the stage table above
   * already keep the page from being only a row of counts. A click opens it.
   */
  const [opened, setOpened] = useState({});
  const groupOpen = (k) => opened[k] ?? (k === "critical" || k === "warning");
  const FOLDED_LABEL = { watch: "to watch", good: "going well", critical: "critical", warning: "warnings" };

  /**
   * The process view, and the week measured against it.
   *
   * Both take the findings that already exist rather than recomputing
   * anything, so a stage can never disagree with the card underneath it.
   * `asOf` is a fresh Date here and only here — the module takes it as an
   * argument so it stays testable.
   */
  const process = useMemo(
    () => processStages(closed, result.findings),
    [closed, result]
  );
  /**
   * One sentence about the whole record, above everything.
   *
   * The screen used to open on a market-regime strip and a list of empty
   * fields — housekeeping — and left the reader to assemble a verdict from
   * eleven cards sorted by severity. Every finding said something true and
   * nothing said what the record amounted to.
   *
   * Worked out after the stages, so it can name the bottleneck they found.
   */
  const thesis = useMemo(
    () => reviewThesis(closed, result.findings, stats, process?.bottleneck),
    [closed, result, stats, process]
  );
  const week = useMemo(
    () => recentCompliance(closed, { days: 7, asOf: new Date() }),
    [closed]
  );
  /* On trial beside it — see SHOW_LAST_TEN in flags.js. */
  const lastTen = useMemo(
    () => (SHOW_LAST_TEN
      ? recentCompliance(closed, { last: 10, open: (all || []).filter(isOpen) })
      : null),
    [closed, all]
  );

  const last = market.classified[market.classified.length - 1];
  /* The same arithmetic as the market ticker across the top (indexSnapshot),
     so the two lines can never show the Nifty 500 two ways — and with the
     20-day beside the 50 and 200, as the ticker has it. */
  const snap = market.classified.length ? indexSnapshot(market.classified) : null;
  const pos20 = snap?.vs20 ?? null;
  const pos50 = snap?.vs50 ?? null;
  const pos200 = snap?.vs200 ?? null;

  if (!closed.length) {
    return (
      <div className="sec card empty">
        <div className="eyebrow">Your process</div>
        <p>This reads your closed trades for behavioural patterns — stop discipline, sizing,
          entries, exits, and how well your activity tracks the market. Log a few closed
          trades and come back.</p>
      </div>
    );
  }

  return (
    <div className="sec">
      {thesis && (
        <header className="rv-thesis">
          <p className="rv-thesis-eyebrow">
            {thesis.trades} closed trades · {thesis.expectancy > 0 ? "+" : ""}
            {thesis.expectancy}R average · {thesis.winRate}% of them won
          </p>
          <h2 className="rv-thesis-h" data-tone={thesis.tone}>
            {thesis.edge}.{" "}
            {thesis.subject
              ? <>The thing in the way is <em>{thesis.subject}</em>.</>
              : <>Nothing here is working against you.</>}
          </h2>
          {/* No stat tiles beside it. Closed trades, average R and win rate
              were the Dashboard summary word for word; the verdict is what
              this space is for. */}
          {thesis.thin && (
            <p className="rv-thesis-note">
              Read this lightly — under thirty closed trades, none of it separates
              a method from a run of luck.
            </p>
          )}
        </header>
      )}
      <div className="rv-strip">
        {market.loading ? (
          <span className="rv-dim">Loading market regime…</span>
        ) : last ? (
          <>
            <span className="rv-dot" style={{ background: REGIME_COLOR[last.regime] }} />
            <b>{REGIME_LABEL[last.regime]}</b>
            <span className="rv-dim">{REGIME_LABEL_FOR[indexName] || indexName} · {level(last.close)}</span>
            {pos20 != null && <span className="rv-dim">{signedPct(pos20, 2)} vs 20DMA</span>}
            {pos50 != null && <span className="rv-dim">{signedPct(pos50, 2)} vs 50DMA</span>}
            {pos200 != null && <span className="rv-dim">{signedPct(pos200, 2)} vs 200DMA</span>}
          </>
        ) : (
          <span className="rv-dim">
            Market regime unavailable{market.error ? ` — ${market.error}` : ""}. Findings below still work.
          </span>
        )}
      </div>

      <MeasureOffer trades={all || closed} onMeasured={onMeasured} />

      <ProcessMap data={process} week={week} lastTen={lastTen} closed={closed} />

      {(gaps.length > 0 || moodGap) && (
        <div className="rv-gaps">
          <div className="eyebrow" style={{ marginBottom: 6 }}>Worth filling in</div>
          {gaps.length > 0 && <p className="rv-gaps-lead">
            These are read off the chart, so they can be added any time — but until they
            are, the cut on the performance sheet that uses them is mostly one
            &ldquo;Not recorded&rdquo; row.
            {gaps.some((g) => g.backlogOnly) && (
              <> Anything marked <b>backlog</b> you are already recording; what is left
                of it is history, and it shrinks as you fill it in.</>
            )}
          </p>}
          {gaps.map((g) => (
            <div key={g.key} className="rv-gap">
              <span>
                <b>{g.missing}</b> of {g.total} closed trades have no {g.label} recorded
                {/* The recent count is what tells a routine apart from a
                    backlog. Without it "290 of 290" and "200 of 290, none of
                    them recent" read as the same sentence. */}
                {g.backlogOnly ? (
                  <span className="rv-gap-ok">
                    {" "}· backlog — all of your last {g.recentTotal} have it
                  </span>
                ) : g.recentMissing != null && !g.habit ? (
                  <span className="rv-dim">
                    {" "}· {g.recentMissing} of your last {g.recentTotal}
                  </span>
                ) : null}
                <span className="rv-dim"> · weakens {g.cut}</span>
              </span>
              <Link className="rv-gap-go" href={`/trades?missing=${g.key}`}>
                Show them →
              </Link>
            </div>
          ))}
          {moodGap && (
            <div className="rv-gap" title={moodGap.detail}>
              <span>
                <b>{moodGap.evidence?.tradesTagged ?? 0}</b> trade
                {moodGap.evidence?.tradesTagged === 1 ? " has" : "s have"} a mood recorded
                <span className="rv-dim">
                  {" "}· no two moods yet have the {moodGap.evidence?.minimumTradesToCount} trades
                  each it takes to compare them
                </span>
                <span className="rv-dim"> · weakens Mood vs results</span>
              </span>
              <Link className="rv-gap-go" href="/diary">Open the diary →</Link>
            </div>
          )}
        </div>
      )}

      {result.provisional && (
        <div className="warn" style={{ marginBottom: 18 }}>
          Only {result.sample} closed trades in this sample — treat everything below as an early
          signal, not a conclusion, until you're past about 30.
        </div>
      )}

      {result.findings.length === 0 ? (
        <div className="card empty">
          <div className="eyebrow">Not enough data yet</div>
          <p>Each check here needs a minimum sample before it will speak — most start around
            8–15 closed trades in the relevant category. Keep logging and they'll fill in.</p>
        </div>
      ) : (
        SEVERITY_ORDER.map((sevKey) =>
          groups[sevKey].length ? (
            <div key={sevKey} className="rv-group">
              <button type="button" className="rv-group-toggle" aria-expanded={groupOpen(sevKey)}
                      onClick={() => setOpened((o) => ({ ...o, [sevKey]: !groupOpen(sevKey) }))}
                      style={{ color: SEVERITY[sevKey].color }}>
                <ChevronDown size={13} style={{ transform: groupOpen(sevKey) ? "none" : "rotate(-90deg)" }} />
                <span className="eyebrow" style={{ color: "inherit" }}>
                  {groupOpen(sevKey)
                    ? `${SEVERITY[sevKey].label} · ${groups[sevKey].length}`
                    : `${groups[sevKey].length} ${FOLDED_LABEL[sevKey]}`}
                </span>
              </button>
              {groupOpen(sevKey) && groups[sevKey].map((f) => <FindingCard key={f.id} f={f} />)}
            </div>
          ) : null
        )
      )}

      <style jsx global>{`
        /* ---- the process map ---------------------------------------- */
        .rv-proc { margin-bottom: 20px; }
        .rv-proc-h {
          font-family: var(--display, inherit);
          font-size: 21px; line-height: 1.32; font-weight: 700;
          margin: 2px 0 8px; color: var(--ink);
          max-width: var(--note-w); text-wrap: balance;
        }
        .rv-proc-h em { font-style: normal; color: var(--brass); }
        .rv-proc-lead {
          font-size: 12px; line-height: 1.65; color: var(--ink3);
          margin: 0 0 14px; max-width: var(--note-w);
        }

        /* The week sits above the table because it is the part somebody
           opens this screen on a Sunday to read. */
        .rv-proc-week {
          border: 1px solid var(--rule); border-left: 3px solid var(--brass);
          background: var(--card); border-radius: 3px;
          padding: 11px 14px; margin-bottom: 14px;
        }
        .rv-proc-week[data-quiet] { border-left-color: var(--ink3); }
        .rv-proc-week-h {
          font-size: 10.5px; font-weight: 700; letter-spacing: .07em;
          text-transform: uppercase; color: var(--ink2); margin-bottom: 6px;
        }
        .rv-proc-week-p {
          font-size: 12.5px; line-height: 1.6; color: var(--ink2);
          margin: 0; max-width: var(--note-w);
        }
        /* Wraps into columns on a wide screen rather than running one short
           list down the left — see the house rule on filling the width. */
        /*
          THREE FIXED COLUMNS, so the two strips line up and can be read down
          rather than across. With auto-fit they did not: the second strip had
          five items to the first one's three, the stop list wrapped, and the
          same fact sat at a different x in each — which is the one thing a
          pair of strips exists to allow you to compare.

          What closed, how the stops held, how much was risked. Anything else
          is a footnote to the first column and is placed there.
        */
        .rv-proc-week-l {
          list-style: none; margin: 0; padding: 0;
          display: grid; gap: 4px 26px; align-items: start;
          grid-template-columns: minmax(230px, 1.2fr) minmax(210px, 1.3fr) minmax(150px, 0.9fr);
          font-size: 12.5px; line-height: 1.55; color: var(--ink);
        }
        .rv-proc-week-l .rv-sub { grid-column: 1; font-size: 11.5px; }
        @media (max-width: 760px) {
          .rv-proc-week-l { grid-template-columns: 1fr; }
          .rv-proc-week-l .rv-sub { grid-column: auto; }
        }
        /* One mark per trade. Filled won, hollow lost — legible without
           colour, which a red/green pair alone is not. */
        .rv-marks { display: flex; gap: 3px; margin-top: 5px; }
        .rv-marks i {
          width: 7px; height: 7px; border-radius: 50%;
          border: 1px solid var(--short); background: transparent;
        }
        .rv-marks i[data-w="1"] { border-color: var(--long); background: var(--long); }

        .rv-proc-scroll { overflow-x: auto; }
        .rv-proc-t {
          width: 100%; border-collapse: collapse;
          font-size: 12.5px; font-variant-numeric: tabular-nums;
        }
        .rv-proc-t th, .rv-proc-t td {
          text-align: left; padding: 9px 12px 9px 0;
          border-bottom: 1px solid var(--rule); vertical-align: baseline;
        }
        .rv-proc-t thead th {
          font-size: 10px; font-weight: 700; letter-spacing: .07em;
          text-transform: uppercase; color: var(--ink3);
          border-bottom: 1px solid var(--ink3); padding-bottom: 6px;
        }
        /* The label column takes only what it needs, or automatic layout
           hands it the surplus and strands the bars far from their names. */
        /* Both label columns take only what they need. Left to automatic
           layout the state column claimed 198px for a one-word chip and the
           surplus never reached the notes, which are the part that wants it. */
        .rv-proc-t tbody th { width: 1px; white-space: nowrap; font-weight: 400; }
        .rv-proc-t th:nth-child(2), .rv-proc-t td:nth-child(2) {
          width: 1px; white-space: nowrap;
        }
        .rv-proc-t tbody tr[data-state="unmeasured"] th,
        .rv-proc-t tbody tr[data-state="unmeasured"] td { opacity: .62; }
        .rv-proc-step {
          display: inline-block; width: 17px; color: var(--ink3);
          font-size: 11px;
        }
        .rv-proc-name { font-weight: 700; color: var(--ink); }
        .rv-proc-blurb {
          display: block; margin-left: 17px;
          font-size: 11px; color: var(--ink3);
        }
        .rv-proc-chip {
          font-size: 10.5px; font-weight: 700; letter-spacing: .05em;
          text-transform: uppercase; white-space: nowrap;
        }
        .rv-proc-cost {
          display: flex; align-items: center; gap: 9px; justify-content: flex-end;
        }
        /* The bar grows leftward from the numbers so every row's figures line
           up on one edge and only the bar length varies. */
        .rv-proc-bar {
          flex: 1 1 auto; min-width: 60px; max-width: 300px;
          height: 8px; background: var(--rule); border-radius: 2px;
          display: flex; justify-content: flex-end; overflow: hidden;
        }
        /* A floor of 3px, because one stage can be an order of magnitude worse
           than the next and a sub-pixel sliver reads as zero rather than as
           small. The number beside it carries the real value. */
        .rv-proc-bar i {
          display: block; height: 100%; border-radius: 2px; min-width: 3px;
        }
        .rv-proc-cost b { min-width: 62px; text-align: right; }
        .rv-proc-cost .rv-dim { min-width: 62px; text-align: right; }
        .rv-proc-none { color: var(--ink3); font-size: 11.5px; }
        .rv-proc-life {
          display: block; text-align: right; margin-top: 2px;
          font-size: 10.5px; color: var(--ink3);
        }
        .rv-proc-th-sub {
          display: block; margin-top: 2px; font-weight: 400;
          letter-spacing: 0; text-transform: none; font-size: 10px;
        }
        .rv-proc-note { color: var(--ink2); line-height: 1.5; }
        .rv-proc-thin { color: var(--ink3); font-size: 11px; }
        .rv-proc-foot {
          font-size: 11.5px; line-height: 1.65; color: var(--ink3);
          margin: 10px 0 0; max-width: var(--note-w);
        }
        @media (max-width: 720px) {
          .rv-proc-t thead { display: none; }
          .rv-proc-t tbody th, .rv-proc-t tbody td {
            display: block; width: auto; white-space: normal; border-bottom: 0;
            padding: 2px 0;
          }
          .rv-proc-t tbody tr {
            display: block; padding: 10px 0;
            border-bottom: 1px solid var(--rule);
          }
          .rv-proc-cost { justify-content: flex-start; }
          .rv-proc-t td.num { text-align: left; }
        }

        .rv-gaps {
          border: 1px solid var(--rule); background: var(--card);
          border-radius: 3px; padding: 13px 15px; margin-bottom: 18px;
        }
        /* ---- the offer to read price history ------------------------ */
        .rv-measure {
          border: 1px solid var(--rule); border-left: 3px solid var(--brass);
          background: var(--card); border-radius: 3px;
          padding: 13px 15px; margin-bottom: 18px;
        }
        .rv-measure-p {
          font-size: 12.5px; line-height: 1.65; color: var(--ink2);
          margin: 0; max-width: var(--note-w);
        }
        .rv-measure-row {
          display: flex; align-items: center; gap: 12px;
          flex-wrap: wrap; margin-top: 11px;
        }
        .rv-measure-row .rv-dim { font-size: 11.5px; max-width: 62ch; line-height: 1.5; }

        .rv-gap-ok { color: var(--long); }
        .rv-gaps-lead {
          font-size: 11.5px; color: var(--ink3); line-height: 1.6;
          margin: 0 0 9px; max-width: 620px; text-wrap: pretty;
        }
        .rv-gap {
          display: flex; align-items: baseline; justify-content: space-between;
          gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: var(--ink2);
          padding: 5px 0; border-top: 1px solid var(--rule);
        }
        /* The sentence takes the slack and wraps within itself. Without this
           the longest row pushed "Show them" onto its own line, where it
           left-aligned under the text and stopped reading as that row's
           control — the backlog clause was enough to trip it. */
        /* Basis 240px, not auto. With an auto basis the base size is the
           sentence's max-content width, and flex-wrap breaks the line from
           that hypothetical size BEFORE any shrinking happens — so the link
           wrapped while the span still had slack. A small basis lets both sit
           on one line and the sentence wrap inside itself; it only breaks
           below roughly 330px, where wrapping is right. */
        .rv-gap > span:first-child { flex: 1 1 240px; min-width: 0; }
        .rv-gap:first-of-type { border-top: 0; }
        .rv-gap b { font-weight: 500; color: var(--ink); }
        .rv-gap-go {
          font-size: 11.5px; color: var(--brass); text-decoration: none;
          white-space: nowrap;
        }
        .rv-gap-go:hover { color: var(--ink); }
        .rv-strip {
          display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
          padding: 10px 14px; border: 1px solid var(--rule); border-radius: 3px;
          background: var(--card); margin-bottom: 18px; font-size: 12.5px;
        }
        .rv-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
        .rv-dim { color: var(--ink3); }

        .rv-group { margin-bottom: 22px; }
        /* The group's heading is its switch. Folded, it reads as a count —
           "4 to watch" — in the group's own colour. */
        .rv-group-toggle {
          display: flex; align-items: center; gap: 6px; background: none; border: 0;
          padding: 0; margin-bottom: 9px; cursor: pointer; font: inherit;
        }
        .rv-group-toggle:hover .eyebrow { text-decoration: underline; text-underline-offset: 3px; }

        .rv-card {
          border: 1px solid var(--rule); border-left: 3px solid var(--rule);
          background: var(--card); border-radius: 2px;
          padding: 13px 16px 14px; margin-bottom: 10px;
        }
        .rv-card-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
        .rv-tag {
          border: 1px solid currentColor; border-radius: 999px; padding: 2px 8px;
          font-size: 9.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
          flex: none;
        }
        .rv-title { font-size: 14.5px; font-weight: 600; }
        /* The one that was already unbounded, now saying so on purpose and at
           the same measure as the other two. */
        .rv-detail {
          font-size: 13px; line-height: 1.65; color: var(--ink2);
          margin: 9px 0 0; max-width: var(--note-w); text-wrap: pretty;
        }

        /*
          The lede sits above the numbers and explains what is about to be
          counted, in words that assume nothing. It is the sentence that makes
          the difference between a screen you read and a screen you skim past
          because it opened with "−1.15R".
        */
        /*
          --note-w, the house measure, on all three blocks.
          At 68ch the lede stopped half way across while the detail paragraph
          below it — never capped — ran to the edge; two paragraphs of the same
          prose ending in different places is what read as broken.
          Removing the cap altogether was tried next and is worse: on a 1400px
          card that is a 197-character line, which is the readability problem
          the cap exists for. 132ch is long, ragged and correct.
          The three still differ by a few dozen pixels because ch is relative
          to font size — they agree on the measure that matters, which is
          characters, not pixels.
        */
        .rv-lede {
          font-size: 13.5px; line-height: 1.6; color: var(--ink2);
          margin: 9px 0 0; max-width: var(--note-w); text-wrap: pretty;
        }

        /* Full width of the card, height from its own viewBox — these are
           drawn to be read at a glance, so they get the room. */
        /*
          The thesis, set as a page opens rather than as another card. It sits
          outside the severity groups on purpose — it is about the record, not
          about one check, and putting it in a bordered box would file it as
          the twelfth finding.
        */
        /*
          ONE COLUMN. A stat block used to sit beside the headline — closed
          trades, average R, win rate — and it was the Dashboard summary word
          for word, so it went; on a wide screen the headline takes the whole
          row instead (max-width: none below), which keeps the right half from
          standing empty.
        */
        .rv-thesis {
          margin: 0 0 18px;
          display: grid; gap: 10px 40px; align-items: end;
        }
        @media (min-width: 900px) {
          .rv-thesis-eyebrow { display: none; }
        }
        .rv-thesis-eyebrow {
          font-size: 10.5px; letter-spacing: 0.12em; text-transform: uppercase;
          color: var(--ink3); margin: 0 0 10px;
          font-variant-numeric: tabular-nums;
        }
        /*
          The line is capped by its COLUMN, not by a max-width inside it.
          A 22ch cap in an 800px column is where the gap came from — the text
          stopped less than half way and the rest of the column stood empty.
          The grid decides the measure; the type grows to fill it.
        */
        .rv-thesis-h {
          font-family: 'Archivo', sans-serif; font-stretch: 125%; font-weight: 600;
          font-size: clamp(21px, 2.7vw, 34px); line-height: 1.12;
          letter-spacing: -0.022em; margin: 0; max-width: 26ch;
          text-wrap: balance; color: var(--ink);
        }
        @media (min-width: 900px) {
          .rv-thesis-h { max-width: none; font-size: clamp(26px, 3vw, 42px); }
        }
        /* Only the SUBJECT is coloured — the clause naming what is wrong. The
           edge verdict stays in ink so the sentence does not read as two
           competing alarms. */
        .rv-thesis-h em { font-style: normal; color: var(--brass); }
        .rv-thesis-h[data-tone="bad"] em { color: var(--short); }
        .rv-thesis-note {
          font-size: 12.5px; color: var(--ink3); margin: 0; max-width: 60ch;
        }
        .rv-chart { display: block; width: 100%; height: auto; margin: 14px 0 0; }
        /* Quieter than the captions and on its own line above them — a scale
           is there to be consulted, not read. */
        .rv-chart-tick {
          font-size: 9.5px; fill: var(--ink3);
          font-variant-numeric: tabular-nums;
        }
        .rv-chart-lbl {
          font-size: 10.5px; fill: var(--ink3);
          letter-spacing: 0.02em;
        }
        .rv-chart-val {
          font-size: 11.5px; fill: var(--ink); font-weight: 600;
          font-variant-numeric: tabular-nums;
        }

        /* The chart's caption. One line, wrapping, rather than a row of tiles:
           these numbers now label something visible instead of standing in
           for it. */
        /* Centred: it is the chart's caption, and left-aligned under a
           full-width drawing it read as the start of the paragraph below
           rather than as a label for the picture above. */
        .rv-cap {
          display: flex; flex-wrap: wrap; justify-content: center;
          gap: 4px 18px;
          margin: 10px 0 0; font-size: 11px; color: var(--ink3);
          letter-spacing: 0.03em;
        }
        .rv-cap b {
          font-size: 13px; font-variant-numeric: tabular-nums;
          letter-spacing: -0.01em;
        }
        /* The one the card is recommending. Enough to win the row, with the
           line box pinned to the height the 13px figures already set — 16px
           digits carry no descenders, and without the pin this line measured
           24px against its neighbours' 20px. */
        .rv-cap b.rv-fig-lead {
          font-size: 16px; font-weight: 600; line-height: 20px;
        }

        /*
          Tinted, not just ruled. The severity colour is already on the card's
          left edge; repeating it here is what ties the conclusion to the
          judgement rather than leaving it as one more paragraph.
        */
        .rv-verdict {
          margin: 14px 0 0; padding: 11px 13px;
          background: var(--paper); border-left: 3px solid var(--rule);
          font-size: 13.5px; line-height: 1.6; color: var(--ink);
          max-width: var(--note-w); text-wrap: pretty;
        }
        .rv-verdict-cap {
          display: block; font-size: 10px; letter-spacing: 0.09em;
          text-transform: uppercase; color: var(--ink3);
          margin-bottom: 4px; font-weight: 600;
        }

        .rv-evidence { margin-top: 10px; }
        .rv-evidence summary {
          cursor: pointer; font-size: 10.5px; font-weight: 600; letter-spacing: 0.09em;
          text-transform: uppercase; color: var(--ink3);
        }
        .rv-evidence summary:hover { color: var(--ink2); }
        .rv-ev { margin-top: 9px; }
        .rv-ev-block { margin-top: 12px; }
        .rv-ev-block:first-child { margin-top: 0; }
        .rv-ev-cap {
          font-family: 'Archivo', sans-serif; font-size: 9px; font-weight: 600;
          letter-spacing: 0.11em; text-transform: uppercase; color: var(--ink3);
          margin-bottom: 5px;
        }

        /* Facts read as pairs, so they wrap into as many columns as fit rather
           than being pinned to a count that is wrong on some screen. */
        /* Separators drawn by the cells, not by a ruled background showing
           through the gaps. Eight facts across seven columns leaves one alone
           on the last row, and a ruled background turns that leftover into a
           grey slab. A 1px spread over a 1px gap means neighbours share one
           line, so any number of cells wraps cleanly. Same trick as the
           headline numbers, for the same reason. */
        .rv-ev-facts {
          display: grid; gap: 1px; margin: 0;
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          background: var(--card); border: 1px solid var(--rule); border-radius: 2px;
          overflow: hidden;
        }
        .rv-ev-facts > div {
          background: var(--card); padding: 7px 10px; min-width: 0;
          box-shadow: 0 0 0 1px var(--rule);
        }
        /* Labels wrap; values do not. A name is still a name over two lines,
           where "Everything else median he…" is not — and shortening the keys
           to fit a column width would be letting the CSS name the data. */
        .rv-ev-facts dt {
          font-size: 10px; color: var(--ink3); letter-spacing: 0.04em;
          line-height: 1.35; text-wrap: pretty;
        }
        .rv-ev-facts dd {
          margin: 2px 0 0; font-size: 13px; color: var(--ink);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }

        /* Its own scroller: a wide matrix must not widen the card and push the
           whole review sideways. */
        .rv-ev-scroll { overflow-x: auto; border: 1px solid var(--rule); border-radius: 2px; }
        /* Sized to its contents, not stretched to the card. Three columns
           pulled to full width put the symbol at one edge and the date at the
           other with a corridor between them; the scroller handles a matrix
           that genuinely is wide. */
        .rv-ev-table { width: auto; border-collapse: collapse; font-size: 11.5px; }
        .rv-ev-table th, .rv-ev-table td {
          padding: 6px 10px; text-align: left; white-space: nowrap;
          border-bottom: 1px solid var(--rule);
        }
        .rv-ev-table thead th {
          font-family: 'Archivo', sans-serif; font-size: 9px; font-weight: 600;
          letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink3);
          background: var(--paper);
        }
        .rv-ev-table tbody tr:last-child th,
        .rv-ev-table tbody tr:last-child td { border-bottom: 0; }
        .rv-ev-table tbody th { font-weight: 500; color: var(--ink2); }
        .rv-ev-table .num { text-align: right; font-variant-numeric: tabular-nums; }
        .rv-ev-table tbody td { color: var(--ink); font-family: var(--mono, monospace); }

        .rv-ev-list { font-size: 11.5px; color: var(--ink2); }
        .rv-ev-raw {
          background: var(--paper); border: 1px solid var(--rule); border-radius: 2px;
          padding: 10px 12px; margin: 0; font-size: 11px; line-height: 1.6;
          overflow-x: auto; color: var(--ink2);
        }

      `}</style>
    </div>
  );
}
