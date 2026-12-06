import { tradingViewTicker } from "./quotes";

/**
 * The rows on screen as a TradingView watchlist.
 *
 * Rows are trades or holdings, not symbols: three entries on one stock are
 * three rows and one line of the list. First seen wins, so the list follows
 * the screen's own order. A row with no symbol is dropped rather than
 * written as "NSE:".
 *
 * Comma-separated, the way the Footprints app copies — the two are meant to
 * paste the same.
 */
export function watchlistTickers(rows = []) {
  const seen = new Set();
  const out = [];
  for (const r of rows || []) {
    const t = tradingViewTicker(r?.symbol, r?.exchange);
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}

export const watchlistFrom = (rows) => watchlistTickers(rows).join(", ");
