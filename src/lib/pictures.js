/**
 * The arithmetic behind the picture views on Holdings and Trades. Pure: rows
 * in, marks out, nothing fetched and nothing saved.
 *
 * NOTHING GOES MISSING SILENTLY. Every function that leaves a row out says
 * how many and why, and the reasons are exclusive, so what is drawn plus what
 * is left out is always the number of rows that came in.
 */
import { hasRealStop } from "./stops";
import { pastStop } from "./holdings";
import { tickerFor } from "./bars";

const num = (v) => { const x = Number(v); return v != null && v !== "" && Number.isFinite(x) ? x : NaN; };
const sum = (xs, f) => xs.reduce((a, x) => a + (Number.isFinite(f(x)) ? f(x) : 0), 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dirOf = (t) => (t.side === "short" ? -1 : 1);
const iso = (d) => String(d || "").slice(0, 10);

/* ==================================================================== *
 *  Scales and labels, shared
 * ==================================================================== */

/**
 * The span an axis should cover, with zero always on it.
 *
 * One trade up 400% would press every other one into the corner, so where the
 * furthest value is far beyond where 95% of them live, the axis stops at the
 * 95% and the rest are parked at its edge. Where nothing is far out the axis
 * simply reaches the furthest, and nothing is parked at all.
 */
export function axisRange(values, { min = 0, max = 0 } = {}) {
  const v = values.filter(Number.isFinite).sort((x, y) => x - y);
  const n = v.length;
  /* A handful has no percentiles worth the name, and a few dozen only gives
     up its furthest when that one is far off on its own. */
  const far = n < 8 ? Infinity : n <= 40 ? 2.5 : 1.2;
  const near = n ? { hi: Math.max(0, v[Math.floor((n - 1) * 0.975)]), lo: Math.min(0, v[Math.ceil((n - 1) * 0.025)]) } : { hi: 0, lo: 0 };
  /* Judged against whichever side reaches further: one winner up 30% is not
     far out on a book whose losers are down 70%. */
  const span = Math.max(near.hi, -near.lo);
  const end = (edge, keep) => (keep !== 0 && Math.abs(edge) > far * span ? keep : edge);
  const hi = n ? end(Math.max(0, v[n - 1]), near.hi) : 0;
  const lo = n ? end(Math.min(0, v[0]), near.lo) : 0;
  return { lo: Math.min(lo, min), hi: Math.max(hi, max) };
}

/** Round values across a span, zero among them. */
export function ticks(lo, hi, count = 5) {
  const raw = (hi - lo) / Math.max(1, count);
  if (!(raw > 0)) return [0];
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw - 1e-12);
  const out = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) {
    out.push(i === 0 ? 0 : +(i * step).toFixed(6));
  }
  return out;
}

/* Archivo at 13px, 600. A little generous, so two names never quite touch. */
const CHAR = 8.5, LINE = 16;

/**
 * Where each name goes so that no two overlap.
 *
 * `points` are `{ id, x, y, r, text, must }`, most important first. Each name
 * tries beside its mark, then above and below, then a step further out; the
 * first place clear of every name already placed, of the other marks and of
 * the edges wins. One that fits nowhere is not drawn, unless it `must` be,
 * because a missing name is still in the hover and an overprinted one reads
 * as neither.
 *
 * @returns Map id → { x, y, anchor }
 */
export function placeLabels(points, { width, height, left = 0, top = 0, blocked = [] }) {
  const placed = [...blocked];
  const out = new Map();
  const hit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const order = [...points.filter((p) => p.must), ...points.filter((p) => !p.must)];
  for (const p of order) {
    const w = String(p.text).length * CHAR;
    const g = p.r + 6;
    const spots = [
      ["start", g, 0], ["end", -g, 0], ["start", g * 0.7, -p.r - 6], ["start", g * 0.7, p.r + 8],
      ["end", -g * 0.7, -p.r - 6], ["end", -g * 0.7, p.r + 8],
      ["middle", 0, -p.r - 11], ["middle", 0, p.r + 13],
      ["start", g, -20], ["start", g, 20], ["end", -g, -20], ["end", -g, 20],
    ].map(([anchor, dx, dy]) => {
      const x = p.x + dx, cy = p.y + dy;
      const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
      return { anchor, x, y: cy + 4, box: { x0, x1: x0 + w, y0: cy - LINE / 2, y1: cy + LINE / 2 } };
    });
    const inside = ({ box }) => box.x0 >= left && box.x1 <= width && box.y0 >= top && box.y1 <= height;
    const clear = ({ box }) => !placed.some((b) => hit(box, b))
      && !points.some((o) => o !== p && hit(box, { x0: o.x - o.r, x1: o.x + o.r, y0: o.y - o.r, y1: o.y + o.r }));
    const spot = spots.find((s) => inside(s) && clear(s)) || (p.must ? spots.find(inside) || spots[0] : null);
    if (!spot) continue;
    placed.push(spot.box);
    out.set(p.id, { x: spot.x, y: spot.y, anchor: spot.anchor });
  }
  return out;
}

/* ==================================================================== *
 *  Holdings
 * ==================================================================== */

/**
 * One mark per stock, from the rows the table draws. Quantities, cost and
 * unrealised add up the way the table's grouped row adds them.
 *
 * A stock bought once carries its row's own "Now at" and "Change %", untouched.
 * One bought several times has an R per buy and none of its own — the table
 * shows a dash there — so its place is the average of those figures, weighted
 * by the risk each buy carries, and `lots` says it is one. Where any buy has
 * no stop there is nothing to average and it has no R.
 */
export function holdingMarks(rows = []) {
  const by = new Map();
  for (const r of rows) {
    const key = String(r.symbol || "").toUpperCase();
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(r);
  }
  return [...by.values()].map((lots) => {
    const invested = sum(lots, (r) => num(r.buyValue));
    const everyStop = lots.every((r) => !r.unknownRisk);
    const risk = (r) => num(r.riskPerShare) * num(r.qtyOpen);
    const weigh = (f, w) => {
      if (lots.length === 1) return num(f(lots[0]));
      const total = sum(lots, w);
      return total > 0 && lots.every((r) => Number.isFinite(num(f(r))))
        ? lots.reduce((a, r) => a + num(f(r)) * w(r), 0) / total : NaN;
    };
    const past = pastStop(lots);
    const days = lots.map((r) => num(r.days)).filter(Number.isFinite);
    return {
      symbol: lots[0].symbol,
      lots: lots.length,
      invested,
      worth: sum(lots, (r) => num(r.liveExposure)),
      unrealised: sum(lots, (r) => num(r.unrealisedPnl)),
      hasPrice: lots.every((r) => Number.isFinite(num(r.mark))),
      changePct: weigh((r) => r.changePct, (r) => num(r.buyValue)),
      everyStop,
      assumed: lots.some((r) => !r.unknownRisk && r.stop_source === "assumed"),
      atR: everyStop ? weigh((r) => r.atR, risk) : NaN,
      /* How far the stop is from entry, in the direction of the trade: −7 is
         a stop 7% below a long's entry, +3 one already moved into profit. */
      stopPct: everyStop
        ? weigh((r) => ((num(r.stop) - num(r.entry_price)) / num(r.entry_price)) * 100 * dirOf(r),
                (r) => num(r.buyValue))
        : NaN,
      planned: everyStop ? sum(lots, (r) => (r.riskFree ? 0 : Math.abs(num(r.openRiskAmt)))) : NaN,
      beyond: past.amount,
      /* The oldest buy, as the table's grouped row reads it. */
      days: days.length ? Math.max(...days) : NaN,
    };
  });
}

/** "1 past the end of the scale: ABC +412.0%." Empty when none is. */
export function parkedLine(names) {
  if (!names.length) return "";
  const first = names.slice(0, 6).join(", "), more = names.length - 6;
  return ` ${names.length} past the end of the scale: ${first}${more > 0 ? ` and ${more} more` : ""}.`;
}

/** Which marks a view can draw, and why it cannot draw the rest. */
export function holdingsShown(marks = [], view) {
  const why = { price: 0, stop: 0, date: 0 };
  const shown = marks.filter((m) => {
    const miss = !m.hasPrice ? "price"
      : view !== "hanging" && !Number.isFinite(m.atR) ? "stop"
      : view === "depths" && !Number.isFinite(m.days) ? "date" : null;
    if (miss) why[miss]++;
    return !miss;
  });
  return { shown, why, total: marks.length };
}

const list = (parts) => parts.filter(Boolean).join(", ");

export function holdingsLine({ shown, why, total }) {
  if (shown.length === total) return `All ${total} shown.`;
  return `${shown.length} of ${total} shown. Left out: ${list([
    why.price && `${why.price} with no price`,
    why.stop && `${why.stop} without a stop on every buy`,
    why.date && `${why.date} with no real entry date`,
  ])}.`;
}

/**
 * What selling these would do, at the last price fetched.
 *
 * `now` is today's row of deploymentSeries — what is in the market at cost
 * and what the book is worth. After the sale the cost of what was sold leaves
 * the market, and the profit or loss lands in the capital, which is how that
 * walk would read it tomorrow. Null where no account size is set.
 */
export function ifSold(picked = [], now = null) {
  const cost = sum(picked, (m) => m.invested);
  const pnl = sum(picked, (m) => m.unrealised);
  const capital = num(now?.capital), deployed = num(now?.deployed);
  const share = (d, c) => (c > 0 ? Math.max(0, (d / c) * 100) : NaN);
  const has = capital > 0 && Number.isFinite(deployed);
  return {
    n: picked.length,
    cash: sum(picked, (m) => m.worth),
    pnl,
    before: has ? share(deployed, capital) : null,
    after: has ? share(deployed - cost, capital + pnl) : null,
  };
}

/* ==================================================================== *
 *  Trades
 * ==================================================================== */

/**
 * A percentage from entry as R, where the stop is the trader's own. The same
 * distance mfe_r is measured over.
 */
const rPerPct = (t) => {
  const entry = num(t.entry_price), stop = num(t.stop_loss ?? t.stop);
  const per = Math.abs(entry - stop);
  return per > 0 && entry > 0 ? entry / per / 100 : NaN;
};

/** The exit on the axis's own unit: the average of every sell, by quantity. */
export function exitOf(t, unit = "pct") {
  const entry = num(t.entry_price);
  const legs = (t.exits || []).filter((e) => num(e.quantity) > 0 && num(e.price) > 0);
  const q = sum(legs, (e) => num(e.quantity));
  const avg = q > 0 ? sum(legs, (e) => num(e.quantity) * num(e.price)) / q : num(t.exit_price);
  const pct = entry > 0 ? ((avg - entry) / entry) * 100 * dirOf(t) : NaN;
  return unit === "r" ? pct * rPerPct(t) : pct;
}

/**
 * Why a row cannot be drawn, or null when it can. One reason each, in this
 * order, so the counts add up to the rows.
 */
export function tradeGap(t, unit = "pct", { needsReading = true } = {}) {
  if (t.status !== "closed") return "open";
  if (!(num(t.entry_price) > 0) || !Number.isFinite(exitOf(t))) return "price";
  if (t.entry_date_source === "assumed" || !t.entry_date || !t.exit_date) return "date";
  if (iso(t.entry_date) >= iso(t.exit_date)) return "sameDay";
  if (unit === "r" && !(hasRealStop(t) && Number.isFinite(rPerPct(t)))) return "stop";
  if (!needsReading) return tickerFor(t.symbol, t.exchange) ? null : "history";
  const done = unit === "r" ? t.path_to : t.pct_to;
  if (!done) return tickerFor(t.symbol, t.exchange) ? "unmeasured" : "history";
  const [best, worst] = unit === "r" ? [t.mfe_r, t.mae_r] : [t.best_pct, t.worst_pct];
  return Number.isFinite(num(best)) && Number.isFinite(num(worst)) ? null : "mismatch";
}

/**
 * One point per measured trade. Best is never below the exit and worst never
 * above it: the reading is of closes, and a sale made during the day can beat
 * the close of every day.
 */
export function tradePoints(rows = [], unit = "pct") {
  const why = {};
  const points = [];
  for (const t of rows) {
    const gap = tradeGap(t, unit);
    if (gap) { why[gap] = (why[gap] || 0) + 1; continue; }
    const exit = exitOf(t, unit);
    const best = Math.max(num(unit === "r" ? t.mfe_r : t.best_pct), exit);
    const worst = Math.min(num(unit === "r" ? t.mae_r : t.worst_pct), exit);
    points.push({ id: t.id, symbol: t.symbol, exit, best, worst, gave: best - exit,
                  days: num(t.heldDays), pnl: num(t.pnl), out: iso(t.exit_date), t });
  }
  return { points, why, total: rows.length };
}

/** Whether any row could be drawn in R at all — the unit control hides when not. */
export const hasR = (rows = []) => rows.some((t) => !tradeGap(t, "r"));

/** The sentence under a Trades picture. Every row is in it once. */
export function tradesLine({ shown, why, total, older = 0 }) {
  const n = (v) => Number(v).toLocaleString("en-IN");
  const say = [
    why.unmeasured && `${n(why.unmeasured)} not measured yet`,
    why.sameDay && `${n(why.sameDay)} bought and sold the same day`,
    why.open && `${n(why.open)} still open`,
    why.stop && `${n(why.stop)} with no stop of your own, so no R`,
    why.date && `${n(why.date)} with no real entry date`,
    why.price && `${n(why.price)} with no entry or exit price`,
    why.history && `${n(why.history)} with no price history to look up`,
    why.mismatch && `${n(why.mismatch)} whose price history does not match the prices paid, usually after a split`,
    why.waiting && `${n(why.waiting)} whose prices did not arrive`,
    older && `${n(older)} older`,
  ].filter(Boolean);
  return [`${n(shown)} of ${n(total)} shown.`, ...say.map((s) => `${s}.`)].join(" ");
}

export const newestFirst = (a, b) =>
  (a.out === b.out ? String(a.symbol).localeCompare(String(b.symbol)) : a.out < b.out ? 1 : -1);
export const gaveBackMost = (a, b) => b.gave - a.gave;

/* ---- flight paths --------------------------------------------------- */

export const FLIGHTS = 20;

/** The latest closed trades to draw, and what was passed over to get them. */
export function latestFlights(rows = [], unit = "pct", limit = FLIGHTS) {
  const closed = rows.filter((t) => t.status === "closed" && (unit !== "r" || !["stop", "price"].includes(tradeGap(t, "r"))))
    .sort((a, b) => (iso(a.exit_date || a.entry_date) < iso(b.exit_date || b.entry_date) ? 1 : -1));
  const latest = closed.slice(0, limit);
  const why = {};
  const count = (k) => { why[k] = (why[k] || 0) + 1; };
  const draw = [];
  for (const t of latest) {
    const gap = tradeGap(t, unit, { needsReading: false });
    if (gap) count(gap); else draw.push(t);
  }
  for (const t of rows) {
    if (t.status !== "closed") count("open");
    else if (unit === "r" && ["stop", "price"].includes(tradeGap(t, "r"))) count(tradeGap(t, "r"));
  }
  return { draw, why, older: closed.length - latest.length, total: rows.length };
}

/**
 * A trade as a line: `[session, value]` from entry at zero, one point a
 * close, ending at the exit.
 *
 * The close of the exit day is not on it. The shares were gone by then, so it
 * is neither a price the trade ended at nor one a target could have sold at.
 *
 * @param closes  from pctCloses, in % from entry
 */
export function flightOf(t, closes, unit = "pct") {
  const k = unit === "r" ? rPerPct(t) : 1;
  const exit = exitOf(t, unit);
  if (!closes?.length || !Number.isFinite(k) || !Number.isFinite(exit)) return null;
  const held = closes.filter((c) => c.d < iso(t.exit_date));
  const last = held.length + 1;
  return {
    id: t.id, symbol: t.symbol, exit, sessions: last,
    pts: [[0, 0], ...held.map((c, i) => [i + 1, c.pct * k]), [last, exit]],
  };
}

/** Sold at the first close at or past `target`, filled at the target; its own
 *  exit when it never closed there. `at` is the index of the last point used. */
export function atTarget(flight, target) {
  const lastClose = flight.pts.length - 2;
  if (target != null) {
    for (let i = 1; i <= lastClose; i++) {
      if (flight.pts[i][1] >= target - 1e-9) return { value: target, at: i, hit: true };
    }
  }
  return { value: flight.exit, at: flight.pts.length - 1, hit: false };
}

/** % is averaged across trades, R is totalled: a sum of percentages over
 *  positions of different sizes is a figure of nothing. */
export function targetResult(flights, target, unit = "pct") {
  const total = flights.reduce((a, f) => a + atTarget(f, target).value, 0);
  return unit === "r" ? total : flights.length ? total / flights.length : NaN;
}

/** The slider's ends and step, from the highest close on screen. The top end
 *  is past every close, so it means no target. */
export function targetRange(flights) {
  const best = Math.max(0, ...flights.flatMap((f) => f.pts.slice(1, -1).map((p) => p[1])));
  if (!(best > 0)) return null;
  const raw = best / 40;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = +([1, 2, 2.5, 5, 10].find((m) => m * p >= raw) * p).toPrecision(6);
  const steps = Math.floor(best / step) + 1;
  return { min: step, max: +(steps * step).toPrecision(8), step };
}

/** A figure in the unit of the axis, the same everywhere it is printed. */
export function inUnit(v, unit = "pct", dp) {
  if (!Number.isFinite(v)) return "—";
  const d = dp ?? (unit === "r" ? 2 : 1);
  const s = Math.abs(v).toFixed(d);
  const sign = Number(s) === 0 ? "" : v < 0 ? "−" : "+";
  return `${sign}${s}${unit === "r" ? "R" : "%"}`;
}

export { clamp };
