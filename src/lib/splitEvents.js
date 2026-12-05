/**
 * The splits a trade was restated for, as lines in its own timeline.
 *
 * lib/splits.js decides WHETHER a position is restated and by how much; this
 * only reads back what was recorded when it was (migration 058) so the detail
 * panel can say why an entry price the user remembers as ₹2,400 now reads
 * ₹240. Nothing here recomputes a figure from a ratio:
 *
 *   - BEFORE is the stored was_* on the split row — what the trade said the
 *     moment before the adjustment.
 *   - AFTER is the next adjustment's stored before, or the row as it stands
 *     now if this was the last one.
 *
 * ONE ADJUSTMENT, SEVERAL SPLITS. A position held through a 2:1 and a 5:1 is
 * restated once, by ten, and both rows carry the same before-figures. They
 * are grouped by the moment they were written, and the figures go on the last
 * line of the group, so a 2:1 is never shown turning 100 shares into 1,000.
 *
 * RESTATED BEFORE THE RECORD EXISTED. split_adjusted_to is set, there are no
 * rows, and the before-figures are gone. That gets one line from the date
 * alone and NO figures: a plausible number rebuilt from the ratio would be
 * presented as recorded fact, and it is not one.
 *
 * Pure, so the probes can call it.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const day = (d) => String(d || "").slice(0, 10);
const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** "14 Aug 2026", read by hand — never `new Date(str)`, which is UTC midnight. */
export function longDay(iso) {
  const [y, m, d] = day(iso).split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : "—";
}

/** 10 → "10:1", 1.5 → "3:2", 0.1 → "1:10" — as the exchange would say it. */
export function ratioLabel(ratio) {
  const r = Number(ratio);
  if (!(r > 0)) return "—";
  for (let d = 1; d <= 20; d++) {
    const n = r * d;
    if (Math.abs(n - Math.round(n)) < 1e-6) return `${Math.round(n)}:${d}`;
  }
  return `${Number(r.toFixed(4))}:1`;
}

const pair = (was, now) => {
  const a = num(was), b = num(now);
  return a == null || b == null ? null : [a, b];
};

/**
 * [{ kind: "split", date, ratio, label, together, figures }
 *  | { kind: "restated", date }], oldest first.
 *
 * `figures` is { quantity: [was, now], entry: [was, now], stop: [was, now] | null }
 * on the last split of each adjustment and null on the others.
 */
export function splitTimeline(trade) {
  const events = (trade?.splitEvents || []).filter((e) => e && e.split_date);
  if (!events.length) {
    return trade?.split_adjusted_to
      ? [{ kind: "restated", date: day(trade.split_adjusted_to) }]
      : [];
  }

  /* Adjustments in the order they were made. One insert writes one created_at. */
  const groups = [];
  const byKey = new Map();
  for (const e of events) {
    const key = e.created_at || `${e.was_quantity}|${e.was_entry_price}|${e.was_stop_loss}`;
    if (!byKey.has(key)) { byKey.set(key, []); groups.push({ key, rows: byKey.get(key) }); }
    byKey.get(key).push(e);
  }
  groups.sort((a, b) => String(a.key).localeCompare(String(b.key)));

  const out = [];
  groups.forEach((g, i) => {
    const rows = [...g.rows].sort((a, b) => day(a.split_date).localeCompare(day(b.split_date)));
    const was = rows[0];
    const next = groups[i + 1]?.rows[0];
    const after = next
      ? { quantity: next.was_quantity, entry_price: next.was_entry_price, stop_loss: next.was_stop_loss }
      : { quantity: trade.quantity, entry_price: trade.entry_price, stop_loss: trade.stop_loss };
    const figures = {
      quantity: pair(was.was_quantity, after.quantity),
      entry: pair(was.was_entry_price, after.entry_price),
      stop: pair(was.was_stop_loss, after.stop_loss),
    };
    rows.forEach((r, j) => out.push({
      kind: "split",
      date: day(r.split_date),
      ratio: Number(r.ratio),
      label: ratioLabel(r.ratio),
      together: rows.length,
      figures: j === rows.length - 1 ? figures : null,
    }));
  });

  return out.sort((a, b) => a.date.localeCompare(b.date));
}
