/**
 * Daily bars for the twenty flight paths, kept for the page load.
 *
 * Asked of /api/bars, which answers from its own store where it can. Kept in
 * memory only: a tab, a search or a trip to another picture must not ask
 * again, and the figures are the market's, not anybody's, so nothing here has
 * an account in it. A listing that failed is not kept, so coming back tries
 * it again.
 */
import { apiFetch } from "./db";
import { barsKeyFor, BARS_PER_REQUEST } from "./bars";

const kept = new Map();      // listing → { from, to, bars }
const iso = (d) => String(d || "").slice(0, 10);

/** What still has to be asked for: one window a listing, however many trades. */
export function windowsFor(trades, have = kept) {
  const by = new Map();
  for (const t of trades) {
    const key = barsKeyFor(t.symbol, t.exchange);
    const from = iso(t.entry_date), to = iso(t.exit_date);
    const w = by.get(key);
    if (!w) by.set(key, { key, symbol: t.symbol, exchange: t.exchange, from, to });
    else { if (from < w.from) w.from = from; if (to > w.to) w.to = to; }
  }
  return [...by.values()].filter((w) => {
    const h = have.get(w.key);
    return !(h && h.from <= w.from && h.to >= w.to);
  });
}

export const barsOf = (t) => kept.get(barsKeyFor(t.symbol, t.exchange))?.bars || null;

/** @returns null when everything arrived that could, else why it stopped. */
export async function loadFlightBars(trades) {
  const want = windowsFor(trades);
  for (let i = 0; i < want.length; i += BARS_PER_REQUEST) {
    const batch = want.slice(i, i + BARS_PER_REQUEST);
    try {
      const res = await apiFetch("/api/bars", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ want: batch.map(({ symbol, exchange, from, to }) => ({ symbol, exchange, from, to })) }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || body.error) return body?.error || `The price history service answered ${res.status}.`;
      for (const w of batch) {
        const bars = body.bars?.[w.key];
        if (bars?.length) kept.set(w.key, { from: w.from, to: w.to, bars });
      }
      const refused = (body.skipped || []).filter((s) => /429/.test(s?.why || "")).length;
      if (refused >= batch.length) return "The price source is asking us to wait. Give it a few minutes and try again.";
    } catch (e) {
      return e?.message || "Price history is unavailable just now.";
    }
  }
  return null;
}
