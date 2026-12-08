import { monthLabel, quarterLabel, fyLabel } from "./calc";
import { bankedEvents } from "./positions";

/**
 * A row of "Performance by period", as a list of trades.
 *
 * The table and the list must agree on who is in a row, so this asks the
 * question exactly the way byPeriod answered it — same label functions, same
 * banked events — rather than a second, plausible version of it:
 *
 *   BY ENTRY   a trade is in the period it was entered. The row's "6 / 9"
 *              is 9 entered, 6 of which have sold something; the list shows
 *              all 9, and the Closed tab narrows it.
 *
 *   BY EXIT    a position is in every period one of its SELLS landed in, so a
 *              position sold across a month end is in both months — which is
 *              how the table counts it. An open position that has sold
 *              nothing is in none.
 *
 * The key travels as the row's own label ("Nov 26", "FY26 Q3", "FY26") and is
 * compared, never parsed, so the list can only show the row that sent you.
 */
const LABEL = { month: monthLabel, quarter: quarterLabel, year: fyLabel };
export const PERIOD_GRAINS = Object.keys(LABEL);
export const PERIOD_BASES = ["entry", "exit"];

export function periodFilterFrom(params) {
  const key = params?.get?.("period");
  const grain = params?.get?.("grain");
  const basis = params?.get?.("basis");
  if (!key || !LABEL[grain] || !PERIOD_BASES.includes(basis)) return null;
  return { key, grain, basis };
}

export function inPeriod(t, { key, grain, basis } = {}) {
  const label = LABEL[grain];
  if (!label || !key) return true;
  if (basis === "entry") return Boolean(t?.entry_date) && label(t.entry_date) === key;
  return bankedEvents(t).some((e) => e.date && label(e.date) === key);
}

/** Where a row links to. */
export const periodHref = ({ key, grain, basis }) =>
  `/trades?period=${encodeURIComponent(key)}&grain=${grain}&basis=${basis}`;

/** Where Back goes: the table, on the grain and basis you left it on. */
export const periodBackHref = ({ grain, basis }) => `/performance?grain=${grain}&basis=${basis}`;

/** What Trades says it is showing. */
export const describePeriodFilter = ({ key, basis }) =>
  ({ verb: basis === "entry" ? "Entered in" : "Sold in", value: key });
