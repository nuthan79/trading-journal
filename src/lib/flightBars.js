/**
 * Daily bars for the paths, kept for the page load.
 *
 * Asked of /api/bars, which answers from its own store where it can. Kept in
 * memory only: a tab, a search or a trip to another picture must not ask
 * again, and the figures are the market's, not anybody's, so nothing here has
 * an account in it.
 *
 * THE SOURCE BLOCKS WHOEVER ASKS TOO FAST, so everything here goes through one
 * door: one call at a time, a count of calls in the last minute kept under the
 * route's own limit of thirty, and the first refusal stops both kinds of
 * asking until somebody presses Try again or a minute has gone.
 */
import { apiFetch } from "./db";
import { barsKeyFor, BARS_PER_REQUEST } from "./bars";
import { noteUnread } from "./unread";

const kept = new Map();      // listing → { from, to, bars }
const empty = new Map();     // listing → { from, to }, asked for and nothing came
const iso = (d) => String(d || "").slice(0, 10);

const MINUTE = 60_000;
/* Calls a minute: for what is on screen, and for filling in the rest. */
export const PACE = { window: 24, quiet: 12 };

/** What still has to be asked for: one window a listing, however many trades. */
export function windowsFor(trades, have = kept, none = empty) {
  const by = new Map();
  for (const t of trades) {
    const key = barsKeyFor(t.symbol, t.exchange);
    const from = iso(t.entry_date), to = iso(t.exit_date);
    const w = by.get(key);
    if (!w) by.set(key, { key, symbol: t.symbol, exchange: t.exchange, from, to, trades: [t] });
    else { if (from < w.from) w.from = from; if (to > w.to) w.to = to; w.trades.push(t); }
  }
  const covers = (h, w) => h && h.from <= w.from && h.to >= w.to;
  return [...by.values()].filter((w) => !covers(have.get(w.key), w) && !covers(none.get(w.key), w));
}

export const barsOf = (t) => kept.get(barsKeyFor(t.symbol, t.exchange))?.bars || null;

/** How long until another call fits under `limit` a minute. */
export function waitFor(calls, now, limit) {
  const recent = calls.filter((c) => now - c < MINUTE);
  return recent.length < limit ? 0 : MINUTE - (now - recent[recent.length - limit]);
}

let calls = [], line = Promise.resolve(), refusal = null, urgent = 0;
const inTurn = (f) => { const p = line.then(f, f); line = p.catch(() => {}); return p; };

/** Forget a refusal and what came back empty, so the next load asks again. */
export function askAgain() { refusal = null; empty.clear(); }

async function ask(batch, now) {
  const refuse = (why) => { refusal = { why, at: now() }; return why; };
  calls = [...calls.filter((c) => now() - c < MINUTE), now()];
  try {
    const res = await apiFetch("/api/bars", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ want: batch.map(({ symbol, exchange, from, to }) => ({ symbol, exchange, from, to })) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.error) return refuse(body?.error || `The price history service answered ${res.status}.`);
    const said = new Map((body.skipped || []).map((s) => [s?.key, s?.why || ""]));
    const failed = [];
    for (const w of batch) {
      const bars = body.bars?.[w.key];
      if (bars?.length) { kept.set(w.key, { from: w.from, to: w.to, bars }); continue; }
      const why = said.get(w.key) || "no bars";
      if (/429/.test(why)) continue;
      empty.set(w.key, { from: w.from, to: w.to });
      for (const t of w.trades) failed.push({ t, why });
    }
    if (failed.length) noteUnread({ failed });
    if ([...said.values()].some((why) => /429/.test(why))) {
      return refuse("The price source is asking us to wait. Give it a few minutes and try again.");
    }
    return null;
  } catch (e) {
    return refuse(e?.message || "Price history is unavailable just now.");
  }
}

/**
 * @param quiet    the filling-in: slower, and behind anything on screen
 * @param alive    asked before every call; false abandons the rest
 * @param onBatch  something new arrived
 * @returns null when everything arrived that could, else why it stopped
 */
export async function loadFlightBars(trades, { quiet = false, alive = () => true, onBatch,
  now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const want = windowsFor(trades);
  if (!want.length) return null;
  if (!quiet) urgent++;
  try {
    for (let i = 0; i < want.length; i += BARS_PER_REQUEST) {
      for (;;) {
        if (!alive()) return null;
        if (refusal && now() - refusal.at < MINUTE) return refusal.why;
        const ms = quiet && urgent > 0 ? 200 : waitFor(calls, now(), quiet ? PACE.quiet : PACE.window);
        if (!ms) break;
        await sleep(ms);
      }
      const stopped = await inTurn(() => (alive() ? ask(want.slice(i, i + BARS_PER_REQUEST), now) : null));
      onBatch?.();
      if (stopped) return stopped;
    }
    return null;
  } finally {
    if (!quiet) urgent--;
  }
}
