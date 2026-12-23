/**
 * Trades whose price history was asked for and could not be read, remembered
 * in this browser.
 *
 * Without it the pictures offered "Measure them" for the same dead symbols on
 * every visit, and named the reason only until the page was reloaded. Kept
 * here rather than on the trade because it is a fact about the price source,
 * and one that changes: `sig` is what was asked for, so correcting a symbol or
 * a date makes the trade new again.
 */
import { scopedKey } from "./browserStore";

const KEY = "ledgerr:unread";
const day = (d) => String(d || "").slice(0, 10);
const sig = (t) => [t.symbol, t.exchange, day(t.entry_date), day(t.exit_date)].join("|");

function read() {
  try { return JSON.parse(localStorage.getItem(scopedKey(KEY))) || {}; } catch { return {}; }
}

/** What stopped it, in words somebody can act on. */
export function plainWhy(why) {
  const s = String(why || "");
  if (/404/.test(s)) return "the price source has nothing under this name";
  if (!s || /no bars/i.test(s)) return "no prices came back for the days it was held";
  if (/no ticker/i.test(s)) return "no symbol to look it up by";
  return `the price source answered: ${s}`;
}

/** After a pass: what failed is noted, what was read is forgotten. */
export function noteUnread({ failed = [], read: done = [] } = {}) {
  const m = read();
  for (const t of done) delete m[t.id];
  for (const { t, why } of failed) m[t.id] = { sig: sig(t), why };
  try { localStorage.setItem(scopedKey(KEY), JSON.stringify(m)); } catch { /* said until the page goes */ }
}

/** The reason this trade could not be read, or null. */
export function unreadReader() {
  const m = read();
  return (t) => { const f = m[t.id]; return f && f.sig === sig(t) ? plainWhy(f.why) : null; };
}
