/**
 * Your trades as moments on the index — the logic behind "Trades on index"
 * in Capital deployment. Pure, so the probes can call it.
 *
 * Four kinds of moment:
 *
 *   first    a buy that opened a position in a symbol you did not hold
 *   pyramid  a buy while another position in that symbol was still open
 *   partial  a sell that left shares behind
 *   full     the sell that took the position to zero
 *
 * PYRAMID IS INFERRED, NOT STORED. A trade here has one entry and its sells
 * live in trade_exits; there is no add-on model. So a buy counts as a pyramid
 * when another trade on the same symbol was entered EARLIER and had not been
 * fully sold by the day of this one. The second half is the part a naive
 * "has this symbol appeared before" test gets wrong: a name bought, sold out
 * and bought again months later is two first entries, not an add.
 *
 * It can still be wrong, and the chart says so: trades carry no account, so
 * a second open position in one symbol may be another account rather than
 * an add (CLAUDE.md — two accounts at one broker are one family).
 */
import { realisationEvents } from "./positions";

const EPS = 1e-6;
const day = (s) => (s ? String(s).slice(0, 10) : "");
const num = (v) => (v == null || v === "" ? NaN : Number(v));
const sym = (t) => String(t?.symbol || "").trim().toUpperCase();

/** A trade's sells, oldest first, each with its index in `t.exits`. */
function sells(t) {
  return (t?.exits || [])
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => day(e.exit_date))
    .sort((a, b) => (day(a.e.exit_date) < day(b.e.exit_date) ? -1
      : day(a.e.exit_date) > day(b.e.exit_date) ? 1 : a.i - b.i));
}

/**
 * The day a position was fully sold, or null while shares are still held.
 *
 * Counted from the sells themselves: the sell that takes what was sold up to
 * the original quantity. A closed trade whose sells never quite add up (a
 * legacy row) is taken as closed on its last sell, because the database's
 * status is the authority on whether anything is still held.
 */
export function fullExitDate(t) {
  const qty = num(t?.quantity);
  let out = 0;
  const ss = sells(t);
  for (const { e } of ss) {
    out += num(e.quantity) || 0;
    if (isFinite(qty) && qty > 0 && out >= qty - EPS) return day(e.exit_date);
  }
  if (t?.status === "closed" && ss.length) return day(ss.at(-1).e.exit_date);
  if (t?.status === "closed" && day(t?.exit_date)) return day(t.exit_date);
  return null;
}

/**
 * Whether a trade's entry was an add to a position already open in the same
 * symbol: another trade entered strictly earlier and not fully sold by this
 * one's entry day. Sold out ON that day counts as out — the money was back
 * before the new buy is assumed to have happened.
 */
export function isPyramid(t, trades = []) {
  const s = sym(t), d = day(t?.entry_date);
  if (!s || !d) return false;
  return trades.some((o) => {
    if (o === t || sym(o) !== s) return false;
    const od = day(o.entry_date);
    if (!od || od >= d) return false;
    const gone = fullExitDate(o);
    return gone == null || gone > d;
  });
}

/**
 * Every moment, oldest first:
 *   { date, kind, symbol, qty, price, pnl, trade }
 * `pnl` is the realised figure of that one sell — its own charge, from the
 * same split the period tables use — and NaN on a buy, or where the sells
 * cannot be split honestly (realisationEvents' all-or-nothing rule).
 */
export function tradeEvents(trades = []) {
  const list = trades.filter((t) => sym(t) && day(t.entry_date));
  const out = [];
  for (const t of list) {
    out.push({
      date: day(t.entry_date),
      kind: isPyramid(t, list) ? "pyramid" : "first",
      symbol: sym(t), qty: num(t.quantity), price: num(t.entry_price),
      pnl: NaN, trade: t,
    });

    const evs = realisationEvents(t);
    const qty = num(t.quantity);
    let sold = 0;
    const ss = sells(t);
    ss.forEach(({ e, i }, k) => {
      sold += num(e.quantity) || 0;
      const last = k === ss.length - 1;
      const full = (isFinite(qty) && qty > 0 && sold >= qty - EPS)
        || (last && t.status === "closed");
      out.push({
        date: day(e.exit_date),
        kind: full ? "full" : "partial",
        symbol: sym(t), qty: num(e.quantity), price: num(e.price),
        pnl: evs[i] ? evs[i].pnl : NaN, trade: t,
      });
    });
  }
  /* Buys before sells on a shared day: a position cannot be sold before it
     is bought, and the hover reads in that order. */
  const rank = { first: 0, pyramid: 1, partial: 2, full: 3 };
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1
    : rank[a.kind] - rank[b.kind]));
}

/** G or L for a sell: its realised figure, or the price against entry when
    the sells could not be split. */
export function gainOrLoss(ev) {
  if (isFinite(ev?.pnl)) return ev.pnl >= 0 ? "G" : "L";
  const entry = num(ev?.trade?.entry_price);
  const dir = ev?.trade?.side === "short" ? -1 : 1;
  return (ev.price - entry) * dir >= 0 ? "G" : "L";
}

/** Simple moving average over closes; null until there are `n` of them. */
export function smaSeries(closes, n) {
  let s = 0;
  return closes.map((c, i) => {
    s += c;
    if (i >= n) s -= closes[i - n];
    return i >= n - 1 ? s / n : null;
  });
}

/** Exponential moving average, seeded with the SMA of the first `n`. */
export function emaSeries(closes, n) {
  const k = 2 / (n + 1);
  let prev = null;
  return closes.map((c, i) => {
    if (i < n - 1) return null;
    if (i === n - 1) {
      let s = 0;
      for (let j = 0; j < n; j++) s += closes[j];
      prev = s / n;
      return prev;
    }
    prev = c * k + prev * (1 - k);
    return prev;
  });
}

/** The last index date on or before `d` — a trade on a day the index did not
    trade is drawn on the session before it. Null before the series starts. */
export function snapToSession(dates, d) {
  let lo = 0, hi = dates.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= d) { best = dates[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

export const CHART_RANGES = [
  { id: "3m", label: "3M", months: 3 },
  { id: "6m", label: "6M", months: 6 },
  { id: "1y", label: "1Y", months: 12 },
  { id: "all", label: "All", months: null },
];

/** The first day a range shows, counted back from the last session. Done on
    the string, never through `new Date(str)` — see CLAUDE.md on dates. */
export function rangeStart(lastDay, id, firstTradeDay = "") {
  const r = CHART_RANGES.find((x) => x.id === id);
  if (!r || r.months == null) return firstTradeDay || "";
  const [y, m, d] = String(lastDay).slice(0, 10).split("-").map(Number);
  if (!y) return "";
  let mm = m - r.months, yy = y;
  while (mm < 1) { mm += 12; yy -= 1; }
  return `${yy}-${String(mm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/* The panel's benchmark ids, spelled the way /api/market asks for them. */
export const MARKET_KEY = {
  nifty500: "NIFTY500", nifty50: "NIFTY50", midcap150: "NIFTYMID150",
  smallcap250: "NIFTYSML250", sp500: "SP500", nasdaq100: "NASDAQ100",
  russell2000: "RUSSELL2000",
};
