/**
 * The dashboard's derived blocks.
 *
 * All deterministic. The summary sentence in particular is a template, not a
 * model call — it says the same thing every time for the same data, which is
 * what you want from a figure you're going to quote to someone.
 */

import { stats, chronological, equityCurve, greenCount } from "./calc";

const isNum = (v) => typeof v === "number" && isFinite(v);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
export const MONTH_LABELS = MONTHS;

/** Trades land in the month they were closed, not the month they were opened. */
const closedOn = (t) => t.exit_date || t.entry_date;

/* ==================================================================== */
/*  Monthly returns grid                                                */
/* ==================================================================== */

/**
 * Year × month matrix of R, with per-year totals.
 *
 * Every month between the first and last trade gets a cell, including the
 * empty ones — a blank January is information too, and hiding it would make
 * an inactive stretch look like it never happened.
 *
 * A TRADE LANDS IN THE MONTH IT WAS FULLY CLOSED, whole — the way a trader
 * counts it, and the same as What works → Month closed.
 *
 * For a day this walked each sell instead, so a position sold down over three
 * months appeared in all three, matching the period table on Performance. The
 * user read the two side by side and chose this: a trade is one decision with
 * one result, and it finishes in the month of its last sell. The period table
 * still counts money when it was realised, which is right for a statement and
 * is why the two can differ on a month — the caption says so.
 *
 * Closed only: a part-sold position has no result yet.
 */
export function monthlyGrid(closed) {
  /* key "2026-4" -> { r, trades, wins } */
  const cells = new Map();
  const seen = [];

  for (const t of closed || []) {
    const on = closedOn(t);
    if (!isNum(t.r) || !on) continue;
    /* Parsed by hand: `new Date("2026-05-01")` is UTC midnight and names
       April west of Greenwich. */
    const [y, m] = on.slice(0, 7).split("-").map(Number);
    if (!y || !m) continue;
    const key = `${y}-${m - 1}`;
    const c = cells.get(key) || { r: 0, trades: 0, wins: 0 };
    c.r += t.r;
    c.trades += 1;
    if (t.r > 0) c.wins += 1;
    cells.set(key, c);
    seen.push(y);
  }
  if (!seen.length) return null;

  const minYear = Math.min(...seen);
  const maxYear = Math.max(...seen);

  const years = [];
  for (let y = minYear; y <= maxYear; y++) {
    const months = MONTHS.map((_, m) => {
      const c = cells.get(`${y}-${m}`);
      return c
        ? {
            month: m, year: y,
            r: c.r, trades: c.trades,
            winRate: (c.wins / c.trades) * 100,
            hasData: true,
          }
        : { month: m, year: y, r: null, trades: 0, winRate: null, hasData: false };
    });
    const filled = months.filter((x) => x.hasData);
    years.push({
      year: y,
      months,
      total: filled.reduce((a, x) => a + x.r, 0),
      trades: filled.reduce((a, x) => a + x.trades, 0),
    });
  }

  const filledCells = years.flatMap((y) => y.months).filter((c) => c.hasData);
  const best = filledCells.reduce((a, b) => (b.r > a.r ? b : a), filledCells[0]);
  const worst = filledCells.reduce((a, b) => (b.r < a.r ? b : a), filledCells[0]);
  const maxAbs = Math.max(...filledCells.map((c) => Math.abs(c.r)), 1);

  return { years, best, worst, maxAbs, monthLabels: MONTHS };
}

/** Cell colour, scaled by how big the month was relative to the biggest one. */
export function cellStyle(cell, maxAbs) {
  if (!cell?.hasData) return { background: "#E4E9EC", color: "#9AA8A4" };

  const t = Math.min(1, Math.abs(cell.r) / maxAbs);
  // Ease the ramp so ordinary months stay distinguishable instead of all
  // washing out at the pale end of the scale
  const k = Math.pow(t, 0.6);

  const from = cell.r >= 0 ? [232, 240, 236] : [247, 228, 224];
  const to   = cell.r >= 0 ? [ 47, 122,  92] : [181,  74,  50];
  const mix = from.map((f, i) => Math.round(f + (to[i] - f) * k));

  return {
    background: `rgb(${mix.join(",")})`,
    color: k > 0.55 ? "#FFFFFF" : cell.r >= 0 ? "#33564A" : "#7A3527",
  };
}

/* ==================================================================== */
/*  Profit concentration                                                */
/* ==================================================================== */

/**
 * How much of the profit came from how few trades.
 *
 * The question underneath: is this a system, or was it three lucky trades?
 * Stripping the top 5% and re-running expectancy is the cleanest test — if
 * what remains is still positive, the edge is broad.
 */
export function profitConcentration(closed) {
  const rs = closed.map((t) => t.r).filter(isNum);
  if (rs.length < 10) return null;

  const desc = [...rs].sort((a, b) => b - a);
  const grossProfit = desc.filter((r) => r > 0).reduce((a, b) => a + b, 0);

  const top10n = Math.max(1, Math.ceil(rs.length * 0.10));
  const top10Sum = desc.slice(0, top10n).filter((r) => r > 0).reduce((a, b) => a + b, 0);

  const top5n = Math.max(1, Math.ceil(rs.length * 0.05));
  const withoutTop5 = desc.slice(top5n);

  return {
    trades: rs.length,
    topDecileShare: grossProfit > 0 ? (top10Sum / grossProfit) * 100 : NaN,
    topDecileCount: top10n,
    expectancy: mean(rs),
    expectancyLessTop5: mean(withoutTop5),
    excludedCount: top5n,
    best: desc[0],
    median: median(rs),
    /** Does it still pay once the outliers are removed? */
    broadEdge: mean(withoutTop5) > 0,
  };
}

/* ==================================================================== */
/*  Best and worst                                                      */
/* ==================================================================== */

export function bestWorst(closed, limit = 8) {
  const rows = closed.filter((t) => isNum(t.r));
  const byR = [...rows].sort((a, b) => b.r - a.r);

  const pick = (t) => ({
    id: t.id,
    symbol: t.symbol,
    exchange: t.exchange,
    exitDate: t.exit_date || t.entry_date,
    heldDays: t.heldDays,
    r: t.r,
    pnl: t.pnl,
    pattern: t.pattern,
    // Written at entry, before the outcome was known. Reading it back on your
    // largest winner and largest loser is the most useful minute of any review.
    thesis: t.thesis || null,
    thesisWrittenAt: t.thesis_written_at || null,
  });

  return {
    best: byR.slice(0, limit).filter((t) => t.r > 0).map(pick),
    // Worst by rupees lost rather than by R — a −1R loss on a large position
    // hurt the account more than a −2R loss on a small one
    worst: [...rows]
      .filter((t) => isNum(t.pnl) && t.pnl < 0)
      .sort((a, b) => a.pnl - b.pnl)
      .slice(0, limit)
      .map(pick),
  };
}

/* ==================================================================== */
/*  Summary sentence                                                    */
/* ==================================================================== */

/**
 * The one-paragraph read, as structured parts rather than a finished string,
 * so the component can highlight individual figures without parsing prose
 * back apart.
 */
export function summaryParts(closed, { openingCapital = 0, flows = [], banking = null } = {}) {
  // Gated on having closed something, not on being able to compute R for it.
  // The paragraph has a money-only form for when stops are still missing;
  // returning null there hid the record of 20 real trades behind "close your
  // first trade and the record starts here".
  if (!closed?.length) return null;
  const s = stats(closed);

  const rows = chronological(closed);
  const from = rows[0].entry_date;
  const to = rows[rows.length - 1].exit_date || rows[rows.length - 1].entry_date;

  const monthsSpan = Math.max(
    1,
    Math.round((new Date(to) - new Date(from)) / (30.44 * 86400000))
  );

  const eq = equityCurve(closed, { openingCapital, flows });
  /*
   * THE MONEY IS EVERY SELL, the same figure as the Net P&L tile. `closed`
   * leaves out what was banked from positions still partly held, so on a book
   * with a part-sold position the paragraph printed one rupee total and the
   * tile below it another. `banking` is that fuller list — the one headline()
   * already reads — and the money comes from it, the drawdown as a share of
   * capital included. The drawdown in R and the verdict figures stay on
   * finished positions, as everywhere else.
   */
  const money = banking?.length
    ? equityCurve(banking, { openingCapital, flows })
    : eq;
  const months = greenCount(closed, "month", { openingCapital, flows });
  const quarters = greenCount(closed, "quarter", { openingCapital, flows });

  const decided = closed.filter((t) => isNum(t.pnl));
  const won = decided.filter((t) => t.pnl > 0).length;

  return {
    from, to,
    trades: closed.length,
    // How much of the record R can actually speak for.
    withR: s.n || 0,
    needStop: closed.length - (s.n || 0),
    hasR: (s.n || 0) > 0,
    /**
     * Whether the sample is big enough for expectancy to be a claim.
     *
     * A journal with one closed trade reported "Expectancy +16.72R per trade
     * at a 100.0% win rate" in exactly the typeface it uses for a book of 139,
     * which is the first figure a new user ever sees and the one most likely
     * to decide whether they believe the rest. The number is arithmetically
     * right and means nothing, and nothing on the line said so.
     *
     * The thresholds are not confidence intervals. Under ten, a single trade
     * moves expectancy by more than most systems' entire edge. Under thirty,
     * the figure is worth watching but not worth acting on — which is also
     * where `analysis.js` already draws `provisional`, so the two screens
     * agree rather than each inventing a bar.
     */
    rConfidence: (s.n || 0) < 10 ? "thin" : (s.n || 0) < 30 ? "early" : "settled",
    netPnl: money.netPnl,
    winRateByCount: decided.length ? (won / decided.length) * 100 : NaN,
    monthsSpan,
    expectancy: s.expectancy,
    winRate: s.winRate,
    totalR: s.totalR,
    maxDD: s.maxDD,
    /* Of capital, so of the money curve, as the Max DD (%) tile is. */
    maxDDPct: money.maxDDPct,
    worstStreak: s.worstL,
    greenMonths: months.green,
    totalMonths: months.total,
    greenQuarters: quarters.green,
    totalQuarters: quarters.total,
  };
}
