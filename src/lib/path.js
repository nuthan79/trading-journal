/**
 * What a trade reached, measured from daily bars.
 *
 * WHY THIS EXISTS. Until now the journal knew three prices per trade — entry,
 * the last one fetched, and exit — and nothing about the road between them.
 * That is enough to say what a trade returned and nothing at all about what it
 * offered, so the most useful question a swing journal can ask ("how much of
 * what your trades gave you did you actually take?") had no data behind it.
 *
 * The 1.5R flag on Holdings shows the shape of the gap: it reads `mark`, the
 * last price fetched, so a stock that ran to 2R on a Tuesday nobody opened the
 * app is a thing that never happened. Nothing was recorded, so nothing can be
 * reviewed.
 *
 * MEASURED ON THE DAILY CLOSE, NOT THE INTRADAY HIGH. A stock that touched 3R
 * at 11am and closed at 1.2R did not hand the trader a 3R decision — nobody
 * watching end-of-day ever saw that price, and a screen that says "you gave up
 * 3R" over it is describing an opportunity that was not on offer. The close is
 * what a swing trader acts on that evening, so the close is what every trigger
 * here uses.
 *
 * The intraday high and low are kept anyway, reported separately, because
 * "how far did this go against me before it worked" is a question about the
 * whole day rather than about a decision.
 *
 * NOTHING HERE ACCUSES ANYBODY. Every output is a fact about a price series:
 * what it reached, when, and where the trade finished relative to that. The
 * one judgement in the file — `brokeAcked` — fires only where the trader
 * themselves recorded that they had moved a stop, and even then it checks for
 * a gap first, because a position that opens below its stop was never given
 * the chance to honour it.
 */

import { hasRealStop } from "./stops";

const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const iso = (d) => String(d || "").slice(0, 10);

/** Up past this in R and the stop can go to breakeven — the same line
 *  Holdings draws its flag on. Kept in step deliberately: two definitions of
 *  "risk free" is how a badge and a finding come to disagree on screen. */
export const FREE_AT_R = 1.5;

/**
 * Should this open position be prompted to move its stop to breakeven?
 *
 * Here rather than inside a `useMemo` in Holdings, because the rule has four
 * conditions and a silent failure: it read the LIVE mark, so the reminder
 * vanished the moment a position slipped back under 1.5R — unacknowledged,
 * unrecorded, and with nothing left to say it had ever been earned. Nothing
 * could test that, because there was nothing importable to test.
 *
 * Returns null when there is nothing to prompt, or the numbers the flag needs.
 *
 * EARNED ONCE, NOT CONTINUOUSLY. `became_free_on` is the durable half —
 * measurement covers open positions, running them to today and refreshing
 * weekly, so the first close at or past 1.5R is already on the trade. The live
 * check stays for a position that crossed TODAY, before that week's
 * measurement has run. Neither is complete alone.
 *
 * AND STILL ABOVE ENTRY. Below it a breakeven stop would fire the moment it
 * was placed, so prompting would be advising the impossible — that case is
 * the "gave it back" badge, which says the opposite thing: too late, not act
 * now.
 */
export function breakevenPrompt(t) {
  if (!t || t.breakeven_ack_at) return null;

  const entry = Number(t.entry_price);
  const stop = Number(t.stop);
  if (!Number.isFinite(entry) || !Number.isFinite(stop)) return null;

  const perShare = Math.abs(entry - stop);
  if (!(perShare > 0)) return null;

  const dir = t.side === "short" ? -1 : 1;
  const mark = Number(t.mark);
  const gainR = Number.isFinite(mark) ? ((mark - entry) * dir) / perShare : NaN;

  /* What comes off the dial once this position can no longer lose. A trade
     with nothing left to release has nothing to prompt about. */
  const releasesR = Math.max(0, Number.isFinite(t.netRiskR) ? t.netRiskR : 0);
  if (!(releasesR > 0)) return null;

  /*
    FOUR WAYS TO KNOW IT WAS EARNED, AND EACH COVERS THE OTHERS' GAP.

    peak_mark is the best price the app has watched this position reach (048),
    kept across refreshes and including the session high, so a spike that
    faded before anyone looked still counts. It is a price, so it is measured
    against whatever stop the trade holds NOW.

    mfe_r and became_free_on come from bars via the measure pass. They reach
    back before peak_mark existed and before the app was ever open — and they
    are optional, weekly, and null on a journal that has never measured, which
    is why they cannot be the only source.

    The live mark catches the position crossing while you are looking at it.
  */
  const peakMark = Number(t.peak_mark);
  const peakR = Number.isFinite(peakMark) && peakMark > 0
    ? ((peakMark - entry) * dir) / perShare
    : NaN;
  const mfeR = Number(t.mfe_r);

  const everFree = peakR >= FREE_AT_R
    || mfeR >= FREE_AT_R
    || !!t.became_free_on
    || gainR >= FREE_AT_R;
  const stillActionable = Number.isFinite(gainR) && gainR > 0;
  if (!everFree || !stillActionable) return null;

  return {
    entry, gainR, releasesR,
    freeOn: t.became_free_on || null,
    /* The best it reached, in R, when anything knows — so the flag can say
       how far it ran rather than only that it did. */
    peakR: Number.isFinite(peakR) || Number.isFinite(mfeR)
      ? Math.max(...[peakR, mfeR, gainR].filter(Number.isFinite))
      : gainR,
    /* Reached it earlier and has since faded. The flag looks the same; the
       wording must not, or it claims the trade is up past 1.5R while the R
       column two cells away says otherwise. */
    faded: gainR < FREE_AT_R,
  };
}

/** A move this big, this fast, is a different animal from a grind — the
 *  breakout that works immediately. Minervini's shape, and the reason the
 *  window is in TRADING days rather than calendar ones: five sessions is a
 *  week of market, whatever the holidays did. */
export const POWER_R = 3;
export const POWER_DAYS = 5;

/* The breakout that never went anywhere. Fifteen sessions in, a position
   that has closed neither at +1R nor at −1R has not been given a verdict
   by the market — it is capital on hold. The mirror of POWER above: that
   one is the move that worked at once, this is the one that did nothing.
   Sessions, not calendar days, for the reason POWER_DAYS gives. */
export const STALL_SESSIONS = 15;
export const STALL_BAND_R = 1;

/**
 * The three answers the stall check can give, kept as three. A position
 * eight sessions old has not been judged — calling it "not stalled" would
 * clear it, calling it "stalled" would accuse it, and a boolean has to do
 * one or the other.
 *
 *   pending  fewer than STALL_SESSIONS seen and nothing outside ±1R yet
 *   stalled  STALL_SESSIONS seen, every close inside ±1R — the flag
 *   stirred  some close in the first STALL_SESSIONS reached +1R or −1R
 *
 * BOTH BOUNDS, ON PURPOSE. A position that closed at or below −1R and is
 * still held has a different and worse problem — the stop was passed and
 * nothing was done — which stop discipline reports. Dropping the lower
 * bound would file that under this milder flag and hide it there.
 */
export const STALL_STATES = ["pending", "stalled", "stirred"];

/**
 * @param t      a trade with entry_price, stop_loss (or stop), side, dates
 * @param bars   [{ d, o, h, l, c }] ascending, any range; filtered here
 * @returns null when the trade cannot be measured, else the path summary
 */
export function tradePath(t, bars) {
  const entry = num(t?.entry_price);
  const stop = num(t?.stop_loss ?? t?.stop);
  if (!entry || !stop || !Array.isArray(bars) || !bars.length) return null;

  const dir = t.side === "short" ? -1 : 1;
  const perShare = Math.abs(entry - stop);
  if (!(perShare > 0)) return null;

  /**
   * No usable 1R, no path worth measuring — see stops.js for the one rule
   * every R figure in the app shares. An assumed stop is a number the
   * importer invented, and a trade with no stop on record has no denominator
   * at all; measuring either would put a figure on the page that the rest of
   * the app has already excluded.
   */
  if (!hasRealStop(t)) return null;

  const from = iso(t.entry_date);
  /* An open position runs to the last bar there is. */
  const to = iso(t.exit_date) || "9999-12-31";
  if (!from) return null;

  /* Entry day excluded: the bar for the day you bought contains the move
     before you were in it, and a gap-up open on the entry date would score as
     favourable excursion on a position that did not exist yet. */
  const window = bars
    .filter((b) => b && b.d > from && b.d <= to && num(b.c) != null)
    .sort((a, b) => (a.d < b.d ? -1 : 1));
  if (!window.length) return null;

  const rOf = (price) => ((num(price) - entry) * dir) / perShare;

  let mfeR = -Infinity, mfeDate = null, mfeIdx = -1;
  let maeR = Infinity, maeDate = null;
  window.forEach((b, i) => {
    const r = rOf(b.c);
    if (r > mfeR) { mfeR = r; mfeDate = b.d; mfeIdx = i; }
    if (r < maeR) { maeR = r; maeDate = b.d; }
  });
  if (!Number.isFinite(mfeR)) return null;

  /* The whole day, for the "how far against me before it worked" question the
     close cannot answer. Absent on a source that returns closes only. */
  const highs = window.map((b) => num(b.h)).filter((v) => v != null);
  const lows = window.map((b) => num(b.l)).filter((v) => v != null);
  const mfeIntradayR = highs.length ? Math.max(...highs.map(rOf)) : null;
  const maeIntradayR = lows.length ? Math.min(...lows.map(rOf)) : null;

  /**
   * Trading days, counted as BARS, not as dates apart.
   *
   * The bar series is the exchange's own record of which days it was open, so
   * counting entries in it skips weekends and every holiday without this file
   * needing to know one. `mfeIdx + 1` because the window starts the session
   * after entry: the first bar is day one.
   */
  const daysToMfe = mfeIdx >= 0 ? mfeIdx + 1 : null;

  /* The first close at or past 1.5R — when the trade became risk-free, not
     whether it ever was. A date is what makes the rest of this answerable. */
  const freeBar = window.find((b) => rOf(b.c) >= FREE_AT_R);
  /* Power is about the first N sessions only. A trade that reaches 3R in its
     fourth month is a good trade and a different phenomenon. */
  const powerBar = window
    .slice(0, POWER_DAYS)
    .find((b) => rOf(b.c) >= POWER_R);
  /* The mirror of power, over the first STALL_SESSIONS. CLOSES, never the
     session's high or low: an intraday spike you could not have sold into
     is not a move you had (giveback.js makes the same case), so a position
     that only touched +1R during a day has still gone nowhere. */
  const stallWindow = window.slice(0, STALL_SESSIONS);
  const stirred = stallWindow.some((b) =>
    rOf(b.c) >= STALL_BAND_R || rOf(b.c) <= -STALL_BAND_R);
  const stallComplete = stallWindow.length >= STALL_SESSIONS;

  const finalR = num(t.r) != null ? num(t.r)
    : num(t.exit_price) != null ? rOf(t.exit_price)
    : null;

  /**
   * A GAP IS NOT INDISCIPLINE, AND TELLING THEM APART IS THE WHOLE POINT OF
   * HAVING BARS.
   *
   * A position that opens below breakeven was never offered the chance to exit
   * there — the price simply was not available. One that drifted down through
   * it during the session was. Without this distinction any check on "you
   * closed below breakeven" accuses a trader of hesitating over a gap-down
   * they could do nothing about, which is exactly the caveat the stop
   * discipline card already carries in prose.
   *
   * A GAP IS A DISCONTINUITY FROM THE PREVIOUS CLOSE, not a price below entry.
   * The first version of this compared the session's open against entry, which
   * calls every downtrend a gap: once a trade is under water its opens are
   * under water too, and the check would have cleared every trader of
   * everything, silently.
   *
   * The real question is whether the market ever printed breakeven. It did if
   * the previous session closed at or above it and this one opened below —
   * price jumped the level rather than trading through it. If the session
   * OPENED above breakeven and closed below, breakeven traded during the day
   * and was there to be taken.
   */
  let gappedThroughBreakeven = null;
  if (freeBar) {
    const startAt = window.findIndex((b) => b.d > freeBar.d);
    if (startAt > 0) {
      const i = window.findIndex((b, k) => k >= startAt && rOf(b.c) < 0);
      if (i > 0) {
        const o = num(window[i].o);
        const prevC = num(window[i - 1].c);
        /* No open, or no prior bar, means no answer — and no answer must not
           read as "did not gap", since that is the direction that accuses
           somebody of something the data cannot show. */
        gappedThroughBreakeven = o == null || prevC == null
          ? null
          : rOf(prevC) >= 0 && rOf(o) < 0;
      }
    }
  }

  return {
    bars: window.length,
    from: window[0].d,
    to: window[window.length - 1].d,

    mfeR: +mfeR.toFixed(2),
    mfeDate,
    daysToMfe,
    maeR: +maeR.toFixed(2),
    maeDate,
    mfeIntradayR: mfeIntradayR == null ? null : +mfeIntradayR.toFixed(2),
    maeIntradayR: maeIntradayR == null ? null : +maeIntradayR.toFixed(2),

    becameFreeOn: freeBar ? freeBar.d : null,
    everFree: !!freeBar,
    isPower: !!powerBar,
    powerOn: powerBar ? powerBar.d : null,

    stallSessions: stallWindow.length,
    stallComplete,
    stallStirred: stirred,
    stall: stirred ? "stirred" : stallComplete ? "stalled" : "pending",

    finalR: finalR == null ? null : +finalR.toFixed(2),
    gappedThroughBreakeven,
  };
}

/**
 * What to multiply the bars by so they speak in the trade's own prices.
 *
 * The history is adjusted to TODAY: a 10:1 split divides every close before
 * it by ten. The journal restates a position that was open through a split,
 * and rightly leaves alone one that had already closed, because both its legs
 * agree with each other. Against adjusted bars that trade reads as bought at
 * 1,000 and falling to 98 the next morning, a 90% loss nobody had. Dividends
 * do the same thing more quietly: several years of them put the old closes
 * well under what was paid.
 *
 * The trade says which it is. The price paid has to sit inside the day it was
 * paid on, and so does the last sell. Where both are out by the same factor,
 * that factor is the scale. Where they disagree badly, or only one can be
 * checked and it is out, there is no honest answer and this returns null.
 */
const NEAR = 0.02;     // a fill just outside a rounded bar is still that bar
const DRIFT = 0.08;    // a dividend paid while it was held
export function priceScale(t, bars) {
  const anchor = (price, date) => {
    const p = num(price), d = iso(date);
    const b = p > 0 && d ? bars.find((x) => x?.d === d) : null;
    const h = num(b?.h), l = num(b?.l);
    return h > 0 && l > 0 ? { lo: p / h, hi: p / l } : null;
  };
  const found = [anchor(t?.entry_price, t?.entry_date), anchor(t?.exit_price, t?.exit_date)]
    .filter(Boolean);
  const fits = (a, slack) => a.lo <= 1 + slack && a.hi >= 1 - slack;

  if (!found.length || found.every((a) => fits(a, NEAR))) return 1;
  if (found.some((a) => fits(a, NEAR)) && found.every((a) => fits(a, DRIFT))) return 1;
  if (found.length < 2) return null;

  const lo = Math.max(...found.map((a) => a.lo));
  const hi = Math.min(...found.map((a) => a.hi));
  /* Overlapping, the shared part is the answer. Close but apart, a dividend
     was paid in between, and halfway is the honest middle. */
  return lo <= hi * (1 + DRIFT) ? (lo + hi) / 2 : null;
}

/**
 * The closes while a trade was held, as % from entry: `[{ d, pct }]`.
 *
 * NO STOP IN HERE, AND NONE MAY BE ADDED. That is the point of it: a
 * percentage needs only what was paid, so it is honest on the trades
 * `tradePath` rightly refuses. The same window as that function — entry day
 * out, exit day in — so the two can never disagree about which days count.
 *
 * Null where there is nothing to read; `[]` where there were closes and they
 * could not be lined up with the trade's prices.
 */
export function pctCloses(t, bars) {
  const entry = num(t?.entry_price);
  const from = iso(t?.entry_date);
  const to = iso(t?.exit_date) || "9999-12-31";
  if (!(entry > 0) || !from || !Array.isArray(bars) || !bars.length) return null;

  const window = bars
    .filter((b) => b && b.d > from && b.d <= to && num(b.c) != null)
    .sort((a, b) => (a.d < b.d ? -1 : 1));
  if (!window.length) return null;

  const k = priceScale(t, bars);
  if (k == null) return [];
  const dir = t.side === "short" ? -1 : 1;
  return window.map((b) => ({ d: b.d, pct: ((num(b.c) * k - entry) / entry) * 100 * dir }));
}

/**
 * Best and worst daily close while held, in % from entry.
 *
 * @returns null when there is nothing to read; otherwise `{ bestPct,
 *          worstPct, to }`, with both figures null where the history could
 *          not be lined up — read, and nothing to say, which is not the same
 *          as not read.
 */
export function pricePath(t, bars) {
  const closes = pctCloses(t, bars);
  if (!closes) return null;
  if (!closes.length) {
    const to = iso(t.exit_date) || "9999-12-31";
    const last = bars.filter((b) => b && b.d <= to).map((b) => b.d).sort().pop();
    return { bestPct: null, worstPct: null, to: last };
  }
  const v = closes.map((c) => c.pct);
  return {
    bestPct: +Math.max(...v).toFixed(2),
    worstPct: +Math.min(...v).toFixed(2),
    to: closes[closes.length - 1].d,
  };
}

/**
 * The two named outcomes, and the one self-declared inconsistency.
 *
 * Kept apart from `tradePath` because that function reports a price series and
 * these interpret it against what the trader did. Both are deliberately
 * neutral — `roundTripped` says a trade gave back what it had, which is a fact
 * about the trade; only `brokeAcked` is about the person, and it requires them
 * to have said, in their own click, that the stop was moved.
 */
export function pathOutcomes(t, path) {
  if (!path || path.finalR == null) return null;

  /* Reached the point where the stop could go to breakeven, and finished at or
     below entry anyway. No claim about why. */
  const roundTripped = path.everFree && path.finalR <= 0;

  /* Same shape on the fastest movers, where it costs the most: in a breakout
     book the trades that run 3R in a week are the ones paying for the losers. */
  const powerGivenBack = path.isPower && path.finalR <= 1;

  /**
   * The only judgement in this file.
   *
   * `breakeven_ack_at` is the trader clicking "I have moved this stop to
   * breakeven at my broker" — migration 017, and it touches nothing else. So a
   * position that was acked and then closed below entry ANYWAY, on a session
   * that did not gap through it, is the journal reporting a difference between
   * what they said they had done and where the trade ended. That is worth
   * naming, and it is theirs, not ours: the app never asserts the stop should
   * have been moved, only that they said it was.
   */
  const brokeAcked = !!t?.breakeven_ack_at &&
    path.finalR < 0 &&
    path.gappedThroughBreakeven === false;

  return {
    roundTripped,
    powerGivenBack,
    brokeAcked,
    /* What was taken of what was offered. Null unless the trade actually went
       somewhere: capture out of a non-positive MFE is a ratio of two numbers
       that do not mean what the phrase implies. */
    capture: path.mfeR > 0.1 ? +(path.finalR / path.mfeR).toFixed(2) : null,
  };
}

/**
 * MFE and MAE for a table cell: the best and worst R a position reached while
 * it was held, plus why there is no figure when there is none.
 *
 * READ, NEVER COMPUTED HERE. The measure pass already walks the bars and
 * stores `mfe_r` / `mae_r`; a table that re-derived them would need every
 * trade's price history on every render, and would sooner or later disagree
 * with the breakeven flag that reads the same columns.
 *
 * ON CLOSING PRICES, which is what is stored. An intraday spike you could not
 * have sold into is not a gain you had, and a wick through the stop that
 * closed back above it did not stop you out. The header says so.
 *
 * THREE REASONS FOR A DASH, AND THEY ARE NOT THE SAME DASH. No real stop means
 * there is no 1R to count in, and never will be until one is recorded. Not
 * measured means the figure is one button away. Both used to be indistinct
 * blanks, and a blank next to a filled cell reads as zero.
 *
 * A trade measured while open and closed since is SHOWN, not hidden: the part
 * of the trade that happened by then did happen. `stale` lets the cell say
 * where the reading stops.
 */
export function excursion(t) {
  const none = (state, why) => ({ mfe: NaN, mae: NaN, state, why, through: null, stale: false });
  if (!t) return none("none", "");
  if (!hasRealStop(t)) {
    return none("no-stop", "No real stop on record, so there is no 1R to measure in");
  }
  if (!t.path_to) {
    return none("unmeasured", t.status === "closed"
      ? "Not measured yet — Analysis has a button that measures closed trades"
      : "Not measured yet — refreshing Holdings measures open positions");
  }
  const mfe = t.mfe_r == null ? NaN : Number(t.mfe_r);
  const mae = t.mae_r == null ? NaN : Number(t.mae_r);
  if (!Number.isFinite(mfe) && !Number.isFinite(mae)) {
    return none("no-bars", "No price history came back for the dates this was held");
  }
  const through = String(t.path_to).slice(0, 10);
  const exit = t.status === "closed" ? String(t.exit_date || "").slice(0, 10) : "";
  /* Three days of slack, the same tolerance needsMeasuring allows for a final
     session that left no bar. */
  const stale = !!exit && through < exit
    && (new Date(exit) - new Date(through)) / 86400000 > 3;
  return { mfe, mae, state: "measured", why: "", through, stale };
}
