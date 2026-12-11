/**
 * Where the index stood against its own 20-day average when you bought —
 * the "Index vs its 20 SMA at entry" dimension on Edge and its finding on
 * Process. Shaped like lib/breadth.js: fetched once, the promise cached, a
 * hook that hands back a synchronous lookup the screens lay over each trade.
 *
 * THE CLOSE BEFORE THE ENTRY, NEVER THAT DAY'S. On the morning you decided to
 * buy, that day's close had not happened; reading it is lookahead, and
 * lookahead flatters exactly the split this measures. breadthCalc settled the
 * same question for breadth (`breadthBefore`), and this follows it — down to
 * the week-long staleness limit. No session before the entry in the series
 * means null, and the trade falls to Not recorded; the entry day's own close
 * is never a substitute.
 *
 * India only: the series is the Nifty Smallcap 250, the size most of an
 * Indian swing book trades. Russell 2000 is the obvious US counterpart when
 * someone wants it — INDEX_TICKERS.RUSSELL2000 is already there.
 */

import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "./db";
import { activeRegion } from "./regions";
import { sma } from "./market";

export const hasIndexTrend = (region = activeRegion()) => region === "IN";

/* The INDEX_TICKERS key /api/market asks for — NIFTYSMLCAP250.NS. */
export const TREND_INDEX = "NIFTYSML250";
export const TREND_PERIOD = 20;

/**
 * `[{ date, pct }]`, oldest first: each session's close as a percentage above
 * (+) or below (−) its own 20-day simple average, one decimal. Sessions before
 * the average exists are left out rather than given a zero.
 */
export function distanceSeries(history = []) {
  const rows = (history || []).filter((d) => d?.date && isFinite(d.close));
  const closes = rows.map((d) => d.close);
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const avg = sma(closes, TREND_PERIOD, i);
    if (avg == null || !avg) continue;
    out.push({ date: rows[i].date, pct: Math.round(((closes[i] - avg) / avg) * 1000) / 10 });
  }
  return out;
}

/* Calendar days between two stored dates, parsed by hand — `new Date(str)`
   reads a bare date as UTC midnight. */
const dayNumber = (s) => {
  const [y, m, d] = String(s).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

/**
 * The distance a trader could have known when buying on `date`: the last
 * session STRICTLY BEFORE it. Null before the series starts, or when the
 * nearest earlier session is more than a week back (the series stopped, and
 * an old reading would be filed under this trade without anything saying so).
 */
export function distanceBefore(series, date) {
  if (!Array.isArray(series) || !series.length || !date) return null;
  const d = String(date).slice(0, 10);
  let lo = 0, hi = series.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date < d) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (found < 0) return null;
  if (dayNumber(d) - dayNumber(series[found].date) > 7) return null;
  return series[found].pct;
}

let cached = null;      // the series, or a promise for it while in flight

/**
 * Fetched at most once per page load. A failure is not cached as empty.
 *
 * `10y`, NEVER `max`. Yahoo answers range=max with MONTHLY bars (measured:
 * 262 candles back to 2005, every gap a month), so a "20-day" average became
 * a twenty-month one and the index read 50% above it. Ten years is the
 * longest range that still comes back daily.
 */
export const TREND_RANGE = "10y";
export function loadIndexTrend() {
  if (cached) return Promise.resolve(cached);
  cached = apiFetch(`/api/market?index=${TREND_INDEX}&range=${TREND_RANGE}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const s = distanceSeries(d?.history || []);
      if (s.length) { cached = s; return s; }
      cached = null;
      return null;
    })
    .catch(() => { cached = null; return null; });
  return cached;
}

const ready = () => (cached && !(cached instanceof Promise) ? cached : null);

/**
 * `{ series, distanceAt(date) }`. `distanceAt` answers null until the series
 * arrives, or always in a book this does not apply to — callers take a null
 * at any moment, and the trade reads as Not recorded meanwhile.
 */
export function useIndexTrend(enabled = true) {
  const on = enabled && hasIndexTrend();
  const [series, setSeries] = useState(ready);

  useEffect(() => {
    if (!on || series) return;
    let alive = true;
    loadIndexTrend().then((s) => { if (alive && s) setSeries(s); });
    return () => { alive = false; };
  }, [on, series]);

  return useMemo(() => {
    const s = on ? series : null;
    return { series: s, distanceAt: (date) => (s ? distanceBefore(s, date) : null) };
  }, [on, series]);
}
