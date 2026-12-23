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
      return { anchor, x, y: cy + 4, box: { x0: x0 - 3, x1: x0 + w + 3, y0: cy - LINE / 2, y1: cy + LINE / 2 } };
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
 * The best a buy has reached, in the R "Now at" is in.
 *
 * Three things know a high and each covers another's gap: `peak_mark` is the
 * best price the app has watched, session highs included; `mfe_r` came from
 * daily bars and reaches back before that; and the price now may be the best
 * yet. mfe_r is turned back into the price it stands for first, so every one
 * of them is measured over this row's one risk per share.
 *
 * `known` is false when only the price now is. That is not a high, it is an
 * absence of one, and no screen may call it "at its high".
 *
 * NEVER BELOW ENTRY. It was bought at entry, so its high was at least that. A
 * best on record at or under it only means the watching began after the fall,
 * and the real high is not known: `why` is "below".
 *
 * peak_mark is not read once a split has restated the trade: the restatement
 * does not touch it, so it may be a price in the old shares.
 */
export function highOf(r) {
  const now = num(r.atR), per = num(r.riskPerShare), entry = num(r.entry_price), dir = dirOf(r);
  if (!Number.isFinite(now) || !(per > 0) || !(entry > 0)) return { r: NaN, known: false, why: "none" };
  const peak = r.split_adjusted_to ? NaN : num(r.peak_mark);
  const best = num(r.mfe_r) * Math.abs(entry - num(r.stop_loss ?? r.stop));   // from entry, per share
  const seen = [peak > 0 ? ((peak - entry) * dir) / per : NaN, best / per].filter(Number.isFinite);
  const high = Math.max(now, ...seen);
  const why = !seen.length ? "none" : high > 1e-9 ? "" : "below";
  return { r: high, known: !why, why };
}

/** Closer to the high than this is at it. */
const AT_HIGH = 0.1;

/**
 * How far a holding is below its high, and what to call that: "gave" while it
 * is still in profit, "fell" once below entry. `share` is of the best gain,
 * and only while some of it is left: a loss has given back all of it.
 */
export function fallBack(m) {
  if (!m.highKnown || !Number.isFinite(m.highR) || !Number.isFinite(m.atR)) return { state: "none", by: NaN, share: NaN };
  const by = Math.max(0, m.highR - m.atR);
  if (by < AT_HIGH) return { state: "top", by, share: NaN };
  return m.atR < 0 ? { state: "fell", by, share: NaN } : { state: "gave", by, share: (by / m.highR) * 100 };
}

export const fallText = ({ state, by }) => ({
  top: "at its high", gave: `gave back ${by.toFixed(1)}R`, fell: `fell ${by.toFixed(1)}R` })[state] || "";

/** Lanes' scale: the left end fixed, the right one reaching the highest high
 *  up to a limit, past which a mark is set at the edge with its figure. */
export const LANE_LO = -6, LANE_MOST = 8;
export function laneTop(marks = []) {
  const best = Math.max(...marks.map((m) => Math.max(m.atR, m.highKnown ? m.highR : m.atR)), 0);
  return clamp(best, 3, LANE_MOST);
}

/** Where the dot is, `t` of the way through its journey: entry, high, now. */
export function journeyAt(high, now, t) {
  const up = Math.min(1, t / 0.45), down = Math.max(0, (t - 0.45) / 0.55);
  return down > 0 ? high + (now - high) * down : high * up;
}

/** The first place at or right of `x` where something `w` wide touches none
 *  of these upright lines. */
export function clearOf(x, w, lines, gap = 6) {
  let at = x;
  for (const l of [...lines].sort((a, b) => a - b)) if (at - gap < l && at + w + gap > l) at = l + gap;
  return at;
}

/** The high in words, for a detail bar and a screen reader. */
export const highText = (m, f) => (m.highKnown ? `high ${f(m.highR)}`
  : m.highWhy === "below" ? "no high above entry on record" : "no high recorded yet");

const LANE_CH = 7.4;
const oneDp = (v) => inUnit(v, "r", 1);
/**
 * Lanes at a width: where each mark stands and where its label goes.
 *
 * ROOM IS MADE FOR THE LABELS rather than found for them. The right of the
 * scale stops short of the card by the widest one, and each starts right of
 * everything on its own row: the line, the dot, the ring, and whichever of
 * Stop, Entry and Protect it would have crossed. On a phone the words go under
 * the name, and only a figure past the end of the scale stands here.
 */
export function laneLayout(marks, W, freeAt) {
  const small = W < 620, hi = laneTop(marks);
  const lanes = marks.map((m) => {
    const back = fallBack(m), high = m.highKnown ? m.highR : m.atR;
    return { m, back, high, text: fallText(back), offLeft: m.atR < LANE_LO, offRight: high > hi };
  });
  const longest = (f) => Math.max(0, ...lanes.map(f));
  const name = small ? 96 : clamp(longest((l) => l.m.symbol.length) * 8.6 + 14, 90, 150);
  const lead = lanes.some((l) => l.offLeft) ? 58 : 12;
  for (const l of lanes) {
    const figure = l.offRight ? oneDp(l.high) : "";
    l.side = small ? figure : [figure, l.text].filter(Boolean).join(" · ");
    l.w = l.side.length * LANE_CH;
  }
  const room = Math.max(14, longest((l) => l.w) + 24);
  const per = (W - name - lead - room) / (hi - LANE_LO);
  const x = (r) => name + lead + (clamp(r, LANE_LO, hi) - LANE_LO) * per;
  const lines = [-1, 0, freeAt].map(x);
  for (const l of lanes) {
    const far = Math.max(x(0), x(l.m.atR) + 7, x(l.high) + (l.back.state === "top" ? 12 : 6));
    l.at = clearOf(far + 6, l.w, lines);
  }
  return { small, x, per, lanes, name };
}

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
    const highs = new Map(lots.map((r) => [r, highOf(r)]));
    const highKnown = everyStop && lots.every((r) => highs.get(r).known);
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
      /* Weighted as atR is, so the two always compare. One buy with no high
         on record leaves the stock without one. */
      highR: highKnown ? weigh((r) => highs.get(r).r, risk) : NaN,
      highKnown,
      /* Why not, where it is not: a buy whose best on record is below its own
         entry says more than one with nothing recorded. */
      highWhy: highKnown ? "" : lots.some((r) => highs.get(r).why === "below") ? "below" : "none",
      /* How far the stop is from entry, in the direction of the trade: −7 is
         a stop 7% below a long's entry, +3 one already moved into profit. */
      stopPct: everyStop
        ? weigh((r) => ((num(r.stop) - num(r.entry_price)) / num(r.entry_price)) * 100 * dirOf(r),
                (r) => num(r.buyValue))
        : NaN,
      planned: everyStop ? sum(lots, (r) => (r.riskFree ? 0 : Math.abs(num(r.openRiskAmt)))) : NaN,
      beyond: past.amount,
      /* Inside `unrealised` when it is counted at all, and in neither of the
         two above, which are price alone. */
      mtf: sum(lots, (r) => (r.marginInPnl === false || !Number.isFinite(num(r.unrealisedPnl)) ? 0 : num(r.openInterest))),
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
  const why = { price: 0, stop: 0 };
  const shown = marks.filter((m) => {
    const miss = !m.hasPrice ? "price"
      : view !== "hanging" && !Number.isFinite(m.atR) ? "stop" : null;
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
  const points = [], missed = [];
  for (const t of rows) {
    const gap = tradeGap(t, unit);
    if (gap) { why[gap] = (why[gap] || 0) + 1; missed.push({ t, gap }); continue; }
    const exit = exitOf(t, unit);
    const best = Math.max(num(unit === "r" ? t.mfe_r : t.best_pct), exit);
    const worst = Math.min(num(unit === "r" ? t.mae_r : t.worst_pct), exit);
    points.push({ id: t.id, symbol: t.symbol, exit, best, worst, gave: best - exit,
                  days: num(t.heldDays), pnl: num(t.pnl), out: iso(t.exit_date), t });
  }
  return { points, why, missed, total: rows.length };
}

const MISMATCH = "its price history does not match the prices paid, usually after a split";

/**
 * The trades that were looked up and could not be read, by reason, taken out
 * of the counts they would otherwise hide in: "not measured yet" is a trade
 * nobody has asked about, and these have been.
 *
 * @param failedWhy  (t) → the remembered reason, or null
 */
export function setAsideUnread(counts, failedWhy = () => null) {
  const why = { ...counts.why }, by = new Map(), failed = [];
  for (const { t, gap } of counts.missed || []) {
    const said = gap === "mismatch" ? MISMATCH : ["unmeasured", "waiting"].includes(gap) ? failedWhy(t) : null;
    if (!said) continue;
    why[gap] -= 1;
    if (gap !== "mismatch") failed.push(t);
    if (!by.has(said)) by.set(said, []);
    by.get(said).push(t.symbol);
  }
  return { ...counts, why, failed, unread: [...by].map(([reason, symbols]) => ({ reason, symbols })) };
}

export function unreadLine(groups = []) {
  const n = groups.reduce((a, g) => a + g.symbols.length, 0);
  if (!n) return "";
  return `${n.toLocaleString("en-IN")} could not be read: ${groups.map(({ reason, symbols }) => {
    const names = [...new Set(symbols)];
    return `${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""} (${reason})`;
  }).join("; ")}.`;
}

/** The sentence under a Trades picture. Every row is in it once. */
export function tradesLine({ shown, why, total, unread = [], front = "" }) {
  const n = (v) => Number(v).toLocaleString("en-IN");
  const say = [
    why.unmeasured && `${n(why.unmeasured)} not measured yet`,
    why.low && `${n(why.low)} never got ${front} in front`,
    why.sameDay && `${n(why.sameDay)} bought and sold the same day`,
    why.open && `${n(why.open)} still open`,
    why.stop && `${n(why.stop)} with no stop of your own, so no R`,
    why.noReal && `${n(why.noReal)} ${why.noReal === 1 ? "has" : "have"} no real stop, so no R`,
    why.date && `${n(why.date)} with no real entry date`,
    why.price && `${n(why.price)} with no entry or exit price`,
    why.history && `${n(why.history)} with no price history to look up`,
    why.mismatch && `${n(why.mismatch)} whose price history does not match the prices paid, usually after a split`,
    why.coming && `${n(why.coming)} still loading`,
    why.waiting && `${n(why.waiting)} whose prices did not arrive`,
    why.far && `${n(why.far)} further back than the latest ${QUIET}`,
    why.losers && `${n(why.losers)} loser${why.losers === 1 ? "" : "s"} not picked`,
    why.winners && `${n(why.winners)} winner${why.winners === 1 ? "" : "s"} not picked`,
    why.outside && `${n(why.outside)} outside the window`,
    why.group && `${n(why.group)} in the other groups`,
    why.stretch && `${n(why.stretch)} older or newer than these`,
  ].filter(Boolean);
  return [`${n(shown)} of ${n(total)} shown.`, ...say.map((s) => `${s}.`), unreadLine(unread)].filter(Boolean).join(" ");
}

export const newestFirst = (a, b) =>
  (a.out === b.out ? String(a.symbol).localeCompare(String(b.symbol)) : a.out < b.out ? 1 : -1);
export const gaveBackMost = (a, b) => b.gave - a.gave;

/* ---- exits ---------------------------------------------------------- */

/**
 * What Exits measures in. `floor` is the least a trade must have been up to
 * have anything to keep: a share of a move of nothing is noise. A group takes
 * its lower edge and leaves its upper one to the next.
 */
export const EXITS = {
  r: { floor: 0.5, front: "half an R", one: 1,
       groups: [["All", 0, Infinity], ["Went up a little, under 2R", 0, 2], ["Went up well, 2R to 5R", 2, 5], ["Big moves, over 5R", 5, Infinity]] },
  pct: { floor: 5, front: "5%", one: 7,
         groups: [["All", 0, Infinity], ["Went up a little, under 15%", 0, 15], ["Went up well, 15% to 40%", 15, 40], ["Big moves, over 40%", 40, Infinity]] },
};
export const DOTS = 150;

/* 2R worked out from prices comes to 1.9999999999: it is 2R. */
const tidy = (v) => Math.round(v * 1e6) / 1e6;
const inGroup = (p, unit, group) => {
  const [, lo, hi] = EXITS[unit].groups[group] || EXITS[unit].groups[0];
  return tidy(p.best) >= lo && tidy(p.best) < hi;
};

export const KEPT = [
  { id: "loss", text: "Ended in loss" },
  { id: "some", text: "Gave most of it back" },
  { id: "most", text: "Kept most of it" },
];
/** Which of the three a trade is: a loss, under half kept, half or more. */
export const keptClass = (p) => (tidy(p.exit) < 0 ? 0 : tidy(p.exit / p.best) < 0.5 ? 1 : 2);

/** Losses worst first, then by share kept, lowest first. */
export const exitOrder = (a, b) => keptClass(a) - keptClass(b)
  || (keptClass(a) === 0 ? a.exit - b.exit : a.exit / a.best - b.exit / b.best)
  || (a.key < b.key ? -1 : 1);

/**
 * R where at least half of the measured trades have a stop of the trader's
 * own, % where they do not. With nothing measured yet, every closed trade is
 * asked instead, so Measure them reads what will be drawn.
 */
export function exitsUnit(rows = []) {
  const measured = rows.filter((t) => !tradeGap(t, "pct") || !tradeGap(t, "r"));
  const of = measured.length ? measured : rows.filter((t) => t.status === "closed");
  const real = of.filter((t) => hasRealStop(t) && Number.isFinite(rPerPct(t))).length;
  return of.length && real * 2 >= of.length ? "r" : "pct";
}

/** By exit date, and by id within a day, so a stretch of trades can be named
 *  by its two ends and mean the same trades tomorrow. */
const exitKey = (t) => `${iso(t.exit_date)}~${t.id}`;

/** Every trade that can be a dot, first to latest, and why the rest cannot. */
export function exitsBook(rows = [], unit = exitsUnit(rows)) {
  const all = tradePoints(rows, unit);
  const list = all.points.filter((p) => tidy(p.best) >= EXITS[unit].floor)
    .map((p) => ({ ...p, key: exitKey(p.t) })).sort((a, b) => (a.key < b.key ? -1 : 1));
  const { stop, ...why } = all.why;
  if (stop) why.noReal = stop;
  if (all.points.length > list.length) why.low = all.points.length - list.length;
  return { unit, list, why, missed: all.missed, total: rows.length, front: EXITS[unit].front };
}

/** What a set of trades kept between them, 0 to 1, or null when nothing. */
export function keptOverall(points = []) {
  const best = sum(points, (p) => p.best), exit = sum(points, (p) => p.exit);
  return best > 0 && exit / best >= 0.005 ? exit / best : null;
}

/**
 * The dots on screen: one stretch of at most 150 trades, `older` stretches
 * back from the latest, and one group of it. Every figure is of these dots.
 */
export function exitsShown(book, older = 0, group = 0) {
  const { list, unit } = book, n = list.length;
  const back = clamp(older, 0, Math.max(0, Math.ceil(n / DOTS) - 1));
  const to = n - back * DOTS, from = Math.max(0, to - DOTS);
  const page = list.slice(from, to);
  const groups = EXITS[unit].groups.map(([name], i) => ({ i, name, n: page.filter((p) => inGroup(p, unit, i)).length }));
  const g = groups[group]?.n ? group : 0;
  const dots = page.filter((p) => inGroup(p, unit, g)).sort(exitOrder);
  const why = { ...book.why };
  if (n > page.length) why.stretch = n - page.length;
  if (page.length > dots.length) why.group = page.length - dots.length;
  return {
    from, to, n, older: back, group: g, groups, page, dots,
    hasOlder: from > 0, hasNewer: to < n,
    kept: keptOverall(dots),
    counts: { ...book, why, shown: dots.length },
  };
}

/** Two trades that gave back the same are a tie, and
 *  a tie is settled by the trade, so the order never jumps between renders. */
const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
/** The dots on screen as three lists, one a colour. What was lost is read by
 *  how much was given back, what was kept by how much there was of it. */
export const keptLists = (dots = []) => KEPT.map((_, c) => dots.filter((p) => keptClass(p) === c)
  .sort((a, b) => (c === 2 ? tidy(b.exit) - tidy(a.exit) : tidy(b.best - b.exit) - tidy(a.best - a.exit)) || byKey(a, b)));

/** A figure with no plus: in these lists every best is a gain. */
export const plain = (v, unit) => inUnit(v, unit, 1).replace("+", "");
/** Best, then sold. */
export const bestToSold = (p, unit) => `${plain(p.best, unit)} → ${plain(p.exit, unit)}`;

/**
 * Where `n` dots sit on a half circle whose outside edge is 1 across, read
 * left to right: `x` from the middle, `y` up from the base. Seats are shared
 * among the rows by their length, so they are as far apart in each.
 *
 * SORTED BY ANGLE, which is what keeps the colours in three clean slices: the
 * next trade in order takes the next seat along, whichever row it is on.
 *
 * For 15 trades or more. Fewer would stand far apart round an empty half
 * circle, and have a short arc of their own.
 */
export function seatsFor(n) {
  if (!(n > 0)) return { seats: [], dot: 0, inner: 1 };
  const rows = n > 110 ? 6 : n > 60 ? 5 : n > 28 ? 4 : 2;
  const outer = n > 60 ? 1 : n > 28 ? 0.88 : 0.8, gap = rows > 5 ? 0.095 : rows > 4 ? 0.108 : 0.13;
  const radii = Array.from({ length: rows }, (_, k) => outer - k * gap), around = sum(radii, (r) => r);
  const share = radii.map((r) => (n * r) / around), count = share.map(Math.floor);
  const short = share.map((v, k) => [v - count[k], k]).sort((a, b) => b[0] - a[0]);
  for (let left = n - sum(count, (c) => c), k = 0; left > 0; left--, k++) count[short[k][1]]++;
  const seats = radii.flatMap((r, k) => Array.from({ length: count[k] }, (_, i) => {
    const t = count[k] < 2 ? 0.5 : i / (count[k] - 1);
    return { t, r, x: -r * Math.cos(Math.PI * t), y: r * Math.sin(Math.PI * t) };
  })).sort((a, b) => a.t - b.t || (a.t < 0.5 ? b.r - a.r : a.r - b.r));
  const apart = Math.min(...radii.map((r, k) => (count[k] > 1 ? 2 * r * Math.sin(Math.PI / (count[k] - 1) / 2) : Infinity)));
  const dot = Math.min(n > 28 ? 0.048 : 0.056, gap * 0.46, apart * 0.46);
  return { seats, dot, inner: radii[rows - 1] - dot };
}

/** The largest type the words in the middle can take and stay `gap` clear of
 *  the innermost dots, whose near edge is `inner` pixels out. */
export function middleSize(text, inner, { most = 46, under = 36, gap = 14 } = {}) {
  for (let size = most; size > 16; size--) {
    if (Math.hypot((String(text).length * size * 0.56) / 2, under + size * 0.74) + gap <= inner) return size;
  }
  return 16;
}

/** The most trades that get the short arc. */
export const FEW = 14;

/**
 * The short arc: dots 48 apart between centres, above the number, in one row
 * up to 8 and two beyond.
 *
 * The arc comes down until its lowest dot stands just over the number, so one
 * trade is one dot over it and not one high above an empty space. On a phone
 * the whole arc is drawn smaller, spacing and dots together, so what is clear
 * at full width is clear there too.
 */
function shortArc(n, W, nothing) {
  const radii = n > 8 ? [176, 130] : [152], outer = n > 8 ? Math.round((n * 176) / 306) : n;
  const count = n > 8 ? [outer, n - outer] : [n];
  const raw = radii.flatMap((r, k) => Array.from({ length: count[k] }, (_, i) => {
    const t = count[k] < 2 ? 0 : i / (count[k] - 1) - 0.5, a = t * (count[k] - 1) * 2 * Math.asin(24 / r);
    return { t, r, x: r * Math.sin(a), y: r * Math.cos(a) };
  })).sort((a, b) => a.t - b.t || (a.t < 0 ? b.r - a.r : a.r - b.r));
  const RING = 4, wide = Math.max(...raw.map((s) => Math.abs(s.x))) + 17;
  const k = Math.min(1, (W / 2 - RING) / wide), r = 17 * k;
  const size = nothing ? 32 : 40, up = 26, over = up + size * 0.74 + 18;
  const drop = Math.max(0, Math.min(...raw.map((s) => s.y * k)) - r - over);
  const cy = Math.ceil(Math.max(...raw.map((s) => s.y * k)) - drop + r + RING);
  return { at: raw.map((s) => ({ x: W / 2 + s.x * k, y: cy - (s.y * k - drop) })), r, cx: W / 2, cy, H: cy + 6,
           big: { y: cy - up, size }, small: { y: cy - 4, size: 16 } };
}

/** Everything Exits draws at a width, in pixels: the seat of each dot, their
 *  size, the height, and the two lines of type in the middle. */
export function exitsLayout(n, W, middle = "Nothing") {
  if (n <= FEW) return n > 0 && W > 0 ? shortArc(n, W, middle === "Nothing") : null;
  const { seats, dot, inner } = seatsFor(n);
  const R = Math.min(330, W / 2 / 1.05), cx = W / 2, cy = Math.round(R * 1.055) + 4, tiny = R < 220;
  return {
    at: seats.map((s) => ({ x: cx + s.x * R, y: cy - s.y * R })), r: Math.max(3, dot * R), cx, cy, H: Math.round(cy + R * 0.055 + 4),
    big: { y: cy - (tiny ? 26 : 36), size: middleSize(middle, inner * R, tiny ? { most: 34, under: 26, gap: 10 } : undefined) },
    small: { y: cy - (tiny ? 7 : 8), size: tiny ? 13 : 16 },
  };
}

/** What became of a trade's best point, in words. */
export function exitText(p, unit = "pct") {
  const dp = 1, f = (v) => inUnit(v, unit, dp), bare = (v) => f(v).replace(/^[+−]/, "");
  if (tidy(p.exit) < 0) return `was up ${f(p.best)}, ended in loss`;
  if (Number((p.best - p.exit).toFixed(dp)) === 0) return "sold at its best";
  return `gave back ${bare(p.best - p.exit)} of ${bare(p.best)}`;
}

/**
 * The picked trade on a line `W` wide: entry, best and exit, and a label for
 * each. A label stands under its mark, moves in from the card's edge, and
 * drops a line where another is already there.
 */
export function exitStrip(p, unit, W, { pad = 12, char = 7.8 } = {}) {
  const { one } = EXITS[unit], f = (v) => inUnit(v, unit, 1);
  const lo = Math.min(-1.3 * one, p.exit - 0.4 * one), hi = Math.max(2 * one, p.best * 1.04);
  const x = (v) => pad + 12 + ((v - lo) / (hi - lo)) * (W - pad * 2 - 24);
  const bought = x(0), sold = x(p.exit), high = x(p.best);
  const top = Number((p.best - p.exit).toFixed(1)) === 0;
  const labels = [];
  for (const [id, at, text] of [["sold", sold, `sold ${f(p.exit)}`], ...(top ? [] : [["high", high, `high ${f(p.best)}`]]), ["bought", bought, "bought"]]) {
    const w = text.length * char, x0 = clamp(at - w / 2, 0, Math.max(0, W - w));
    let row = 0;
    while (labels.some((l) => l.row === row && x0 < l.x1 + 10 && x0 + w + 10 > l.x0)) row++;
    labels.push({ id, text, x: x0 + w / 2, x0, x1: x0 + w, row });
  }
  return { bought, sold, high, top, labels, left: x(lo), right: x(hi) };
}

/* ---- flight paths --------------------------------------------------- */

export const WINDOWS = [10, 20, 40];
/** How far back the quiet loading reaches. */
export const QUIET = 200;
/** Fewer than this and a typical line would be a few trades' accident. */
export const TYPICAL = 10;

const byExit = (a, b) => {
  const x = iso(a.exit_date || a.entry_date), y = iso(b.exit_date || b.entry_date);
  return x === y ? 0 : x < y ? -1 : 1;
};

/**
 * Every closed trade in the rows with a result in this unit, first to latest,
 * and the rows that have none. `gap` is why its path cannot be drawn: a trade
 * bought and sold in a day has a result and no path.
 */
export function historyOf(rows = [], unit = "pct") {
  const why = {}, list = [];
  for (const t of rows) {
    const gap = tradeGap(t, unit, { needsReading: false });
    /* Asked before the date reasons, which only stop a path. */
    const none = gap === "open" || gap === "price" ? gap
      : unit === "r" && !(hasRealStop(t) && Number.isFinite(rPerPct(t))) ? "stop" : null;
    if (none) why[none] = (why[none] || 0) + 1;
    else list.push({ t, id: t.id, v: exitOf(t, unit), gap });
  }
  return { list: list.sort((a, b) => byExit(a.t, b.t)), why, total: rows.length };
}

/** A window of `size` on `n` trades: never off either end, and all of them
 *  when there are fewer. `at` null is the latest. */
export function windowAt(n, size, at = null) {
  const w = Math.min(size, n), last = n - w;
  const from = at == null ? last : clamp(Math.round(at), 0, last);
  return { from, to: from + w, last };
}

export const isKind = (v, kind) => kind === "all" || (kind === "win") === (v > 0);

const wasRead = (t) => !!(t.pct_to || t.path_to);

/**
 * The trades the quiet loading may ask for: among the latest 200 closed, the
 * ones already measured. Their prices are in the shared store, so asking costs
 * the price source nothing; the rest wait for Measure them.
 */
export const quietList = (list = [], limit = QUIET) =>
  list.slice(-limit).reverse().filter((e) => !e.gap && wasRead(e.t) && !e.t.demo).map((e) => e.t);

/**
 * The middle trade at every session, which one runaway cannot move. A trade
 * that has closed goes on counting at what it closed at: dropping it would
 * leave the line to whichever trades lasted.
 */
export function typicalLine(flights = [], sessions = 22) {
  if (flights.length < TYPICAL) return null;
  return Array.from({ length: sessions + 1 }, (_, s) => {
    const v = flights.map((f) => f.pts[Math.min(s, f.pts.length - 1)][1]).sort((a, b) => a - b), m = v.length >> 1;
    return [s, v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2];
  });
}

/** What the sentence says of a set of results: % averaged, R totalled. */
export function tallyOf(entries, unit = "pct") {
  const all = sum(entries, (e) => e.v), won = entries.filter((e) => e.v > 0).length;
  return { n: entries.length, won, lost: entries.length - won, sum: unit === "r" ? all : entries.length ? all / entries.length : NaN };
}

/**
 * Every row placed once: drawn, or the reason it is not.
 *
 * @param flights  Map id → flight, "mismatch", or absent where nothing came
 * @param coming   prices are still on their way
 */
export function pathCounts(history, win, kind, flights, coming = false) {
  const why = { ...history.why }, missed = [], shown = [];
  const off = (k, e) => { why[k] = (why[k] || 0) + 1; if (e) missed.push({ t: e.t, gap: k }); };
  const near200 = history.list.length - QUIET;
  history.list.forEach((e, i) => {
    if (i < win.from || i >= win.to) return off("outside");
    if (!isKind(e.v, kind)) return off(kind === "win" ? "losers" : "winners");
    if (e.gap) return off(e.gap);
    const f = flights.get(e.id);
    if (f === "mismatch") return off("mismatch", e);
    if (f) return shown.push(e);
    if (win.to - win.from > WINDOWS[2]) {
      if (!wasRead(e.t)) return off("unmeasured", e);
      if (i < near200) return off("far");
    }
    return coming ? off("coming") : off("waiting", e);
  });
  return { drawn: shown, shown: shown.length, why, missed, total: history.total };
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

/** The slider's ends and step, from the best close of each trade. Scaled like
 *  the picture, so one trade up 500% does not leave the rest a single notch.
 *  The top end means no target. */
export function targetRange(flights) {
  const best = axisRange(flights.map((f) => Math.max(0, ...f.pts.slice(1, -1).map((p) => p[1])))).hi;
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
