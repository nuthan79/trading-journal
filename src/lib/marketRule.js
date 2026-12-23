/**
 * The market rule on the Dashboard: how hard to trade, from where the
 * Smallcap 250 stands against its 20-day average.
 *
 * ONE PERSON'S RULE. It shows only for a user who switched it on, with the
 * line they set, and only ever beside the number it was read from.
 */
import { hasIndexTrend, TREND_INDEX } from "./indexTrend";

export const RULE_LINE = 2, GAUGE_END = 3, LINE_LIMIT = 20;

/** The setting, or its defaults on a profile from before migration 062. */
export function rulePrefs(profile) {
  const raw = profile?.market_rule_line;
  const line = Number(raw);
  return { on: profile?.market_rule === true, line: raw != null && Number.isFinite(line) ? line : RULE_LINE };
}

/** What was typed as a line, or null when it is not one. */
export function lineFrom(text) {
  const v = Number(text);
  return String(text).trim() !== "" && Number.isFinite(v) && Math.abs(v) <= LINE_LIMIT ? v : null;
}

/** Only what changed, so Setup still saves where 062 has not been run. */
export function rulePatch(profile, { on, line }) {
  const was = rulePrefs(profile);
  const next = lineFrom(line) ?? was.line;
  return { ...(on !== was.on ? { market_rule: on } : {}), ...(next !== was.line ? { market_rule_line: next } : {}) };
}

/**
 * The reading, or null when nothing may be shown.
 *
 * Judged on the figure as printed, to two places: 1.996 reads "+2.00%" on the
 * ticker, and a call that disagreed with the number beside it would look wrong
 * and be impossible to check.
 */
export function marketRule({ profile, book, items }) {
  const { on, line } = rulePrefs(profile);
  if (!on || !hasIndexTrend(book)) return null;
  const x = (items || []).find((i) => i?.key === TREND_INDEX && !i.error);
  if (x?.vs20 == null || !Number.isFinite(Number(x.vs20))) return null;
  const vs = Number(Number(x.vs20).toFixed(2)) || 0;
  return { vs, line, name: x.name, press: vs >= line, gap: Math.abs(line - vs),
           needle: Math.max(-GAUGE_END, Math.min(GAUGE_END, vs)) };
}
