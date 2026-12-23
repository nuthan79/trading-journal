import { atOnce } from "./atOnce";

/**
 * What one quote writes to one position — null when it carried no price.
 *
 * Every key is always present except peak_mark, because the ones that are
 * null are being CLEARED, not skipped.
 */
export function markPatch(t, hit) {
  if (!hit?.price) return null;

  /**
   * prev_close rides along with last_price, and is written even when the
   * quote came back without one.
   *
   * Keeping an older close when a fetch omits it would look like the kind
   * thing to do, but it would pair a close from one day with a price from
   * another, and today's change would be computed across the gap. That is
   * a wrong number rather than a missing one, and it would appear in
   * rupees beside correct figures with nothing marking it as doubtful.
   */
  /*
    THE HIGH WATER MARK, KEPT RATHER THAN OVERWRITTEN.

    day_high is today's and is replaced tomorrow; this is the best the
    position has ever been seen at. The breakeven flag needs it: asked of
    the live mark alone, the prompt vanished the moment a trade that had run
    past 1.5R slipped back — see 048.

    The session extreme is included, not just the last price, so a spike
    that faded before anyone refreshed still counts. And it takes the
    trade's own side: highest for a long, lowest for a short.
  */
  const dir = t.side === "short" ? -1 : 1;
  const extreme = dir > 0 ? hit.dayHigh : hit.dayLow;
  const seen = [hit.price, extreme]
    .map(Number)
    .filter((v) => Number.isFinite(v) && v > 0);
  const prevPeak = Number(t.peak_mark);
  if (Number.isFinite(prevPeak) && prevPeak > 0) seen.push(prevPeak);
  const peak = seen.length ? (dir > 0 ? Math.max(...seen) : Math.min(...seen)) : null;

  return {
    last_price: hit.price,
    last_price_at: hit.at,
    prev_close: hit.prevClose ?? null,
    // Same rule again: written together with the price they are measured
    // against, nulled rather than kept, so a mark is never placed inside
    // some other day's range.
    day_high: hit.dayHigh ?? null,
    day_low: hit.dayLow ?? null,
    /* Never nulled once set — a peak that could be erased by one quote
       without a session high is not a peak. */
    ...(peak != null ? { peak_mark: peak } : {}),
  };
}

/** The database has no save_marks yet — migration 060 has not run. */
export const functionMissing = (error) =>
  error?.code === "PGRST202" || error?.code === "42883"
  || /could not find the function/i.test(error?.message || "");

/**
 * Saves a refresh's marks: together in one request where the database has
 * save_marks, one row at a time where it does not.
 *
 * `together(marks)` and `alone(mark)` are the two writes, handed in by db.js,
 * which is the only file that talks to Supabase.
 *
 * A MISSING FUNCTION IS REMEMBERED, so a database without 060 is asked once
 * per page load and not on every refresh. ANY OTHER REFUSAL IS NOT: one
 * statement fails whole, so a single bad row would lose every mark with it.
 * Saving that refresh row by row keeps the rest, as it always has.
 */
export function markSaver({ together, alone, warn = () => {} }) {
  let hasFunction = true;
  return async (marks) => {
    if (!marks.length) return [];
    if (hasFunction) {
      try {
        const { data, error } = await together(marks);
        if (!error) {
          const saved = data || [];
          if (saved.length < marks.length) warn("save_marks", `${saved.length} of ${marks.length} saved`);
          return saved;
        }
        if (functionMissing(error)) hasFunction = false;
        else warn("save_marks", error.message);
      } catch (err) {
        warn("save_marks", err?.message);
      }
    }
    return atOnce(marks, alone, { onError: (err, m) => warn(m.id, err?.message) });
  };
}
