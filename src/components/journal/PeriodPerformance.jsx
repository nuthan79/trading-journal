"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { periodHref, PERIOD_GRAINS, PERIOD_BASES } from "@/lib/periodFilter";
import { byPeriod } from "@/lib/calc";
import { money, rfmt, pct, signedPct } from "@/lib/format";
import Money from "@/components/Money";

/**
 * Performance by period — month, financial-year quarter, financial year.
 *
 * Quarters follow the Indian financial year (Apr–Mar), so FY26 Q1 is
 * Apr–Jun 2025. That's the boundary your tax reconciliation uses, which makes
 * it the useful one even though calendar quarters are the habit elsewhere.
 *
 * Each row carries both views: R for judging the system, rupees for judging
 * the account. Return % is measured against the capital in play during that
 * period rather than today's balance, so an early period isn't flattered by
 * money you added later.
 */

/** Every rupee of it — for the hovers, where the point is the exact figure. */
const full = (v) => money(v, { compact: false });

/* What a period's P&L is net of. MTF costs are named beside charges and added
   back into the "before" figure — leaving them out would make that figure
   quietly net of interest while calling itself the result before costs. */
const costNote = (charges, margin, pnl, counted = true) => {
  const c = Number(charges) || 0, m = Number(margin) || 0;
  if (!(c > 0) && !(m > 0)) return undefined;
  /* Shown as an expense only: MTF was never taken out, so it is not added
     back into "before them" — only named, beside it. */
  if (m > 0 && !counted) {
    return `After ${full(c)} charges${isFinite(pnl) ? ` — ${full(pnl + c)} before them` : ""}`
      + ` · ${full(m)} MTF, not deducted`;
  }
  /* Two costs, two words: charges, and MTF — which is interest together with
     the pledge and unpledge charges, never split out. */
  const what = [c > 0 && `${full(c)} charges`, m > 0 && `${full(m)} MTF`].filter(Boolean).join(" and ");
  return `After ${what}${isFinite(pnl) ? ` — ${full(pnl + c + m)} before them` : ""}`;
};

/* "Yearly", which is true in both markets and reads as the third of three:
   Monthly, Quarterly, Yearly. "Financial year" named something a US book's
   year is not, and spelling the difference out in the tab made the reader
   decide which kind of year they were looking at before reading a figure.
   The rows themselves still say — FY26 in India, 2026 in a US book. */
const grains = () => [
  { id: "month", label: "Monthly" },
  { id: "quarter", label: "Quarterly" },
  { id: "year", label: "Yearly" },
];

export default function PeriodPerformance({ closed, openingCapital, flows = [], all = [] }) {
  // Opens on financial years: a monthly table of a long record is dozens of
  // rows deep, and the first thing anyone wants from it is the shape of a
  // year. Months are one click away when the question gets narrower.
  /* Unless Trades' Back sent you here: then the grain and basis you left on.
     Reading location in an initializer is safe — the layout renders nothing
     until the session resolves, so this never runs on the server. */
  const [grain, setGrain] = useState(() => {
    const g = new URLSearchParams(window.location.search).get("grain");
    return PERIOD_GRAINS.includes(g) ? g : "year";
  });
  const [basis, setBasis] = useState(() => {
    const b = new URLSearchParams(window.location.search).get("basis");
    return PERIOD_BASES.includes(b) ? b : "exit";
  });
  const byEntry = basis === "entry";

  const rows = useMemo(
    () => byPeriod(closed, grain, { openingCapital, flows, basis, universe: all }),
    [closed, grain, openingCapital, flows, basis, all]
  );

  /**
   * Newest period first — for DISPLAY only.
   *
   * The table had been running oldest-first, so the month you actually care
   * about was at the bottom of nineteen rows and the screen opened on
   * February of last year. Reversed, it opens on the most recent month at
   * every grain.
   *
   * `rows` itself stays chronological and is what every calculation reads.
   * That matters more than it looks: `byPeriod` compounds the capital base
   * forward through the periods, so each row's return percentage depends on
   * where the account stood when that period began. Reversing the array it
   * computes from would silently rewrite the denominators. Sorting a copy at
   * the point of rendering keeps the arithmetic and the presentation
   * independent, which is the only version of this that cannot go wrong.
   *
   * Safe because nothing in the row markup looks at its neighbours or its
   * index — each row is self-contained — and the totals below are all
   * reduces and maxima, which do not care about order.
   */
  const shown = useMemo(() => [...rows].reverse(), [rows]);

  // Entries made in the period but not yet closed. They carry no R, so an
  // entry-basis row is only ever a partial verdict until they finish.
  const pending = useMemo(
    () => rows.reduce((a, r) => a + Math.max(0, (r.started ?? 0) - (r.settled ?? 0)), 0),
    [rows]
  );

  /**
   * What an average period came to.
   *
   * The table already carries this and makes the reader do the division, which
   * is the sort of arithmetic people carry around in their heads wrongly.
   *
   * Divided by the periods LISTED, not by calendar months elapsed, because
   * `byPeriod` only builds a bucket where trades exist — a month you sat out
   * has no row. Those two are the same number for anyone who traded every
   * month and different for everyone else, so the divisor is printed beside
   * the figures rather than left to be assumed.
   */
  const grainWord = grain === "month" ? "month"
    : grain === "quarter" ? "quarter" : "financial year";

  const totals = useMemo(() => {
    if (!rows.length) return null;
    // Guarded: a period whose trades all lack a stop has no totalR, and one
    // undefined turns the whole sum into NaN — so the footer read "—" while
    // the tile above it reported a real figure from the trades that do have one.
    const num = (v) => (isFinite(v) ? v : 0);
    return {
      trades: rows.reduce((a, r) => a + r.trades, 0),
      pnl: rows.reduce((a, r) => a + num(r.pnl), 0),
      totalR: rows.reduce((a, r) => a + num(r.totalR), 0),
      charges: rows.reduce((a, r) => a + num(r.charges), 0),
      margin: rows.reduce((a, r) => a + num(r.margin), 0),
      marginCounted: !rows.some((r) => num(r.margin) > 0 && r.marginCounted === false),
      interest: rows.reduce((a, r) => a + num(r.interest), 0),
      green: rows.filter((r) => r.pnl > 0).length,
    };
  }, [rows]);

  if (!closed.length) {
    return (
      <div className="pp-empty">
        <div className="eyebrow">Performance by period</div>
        <p>Close a few trades and the monthly, quarterly and yearly breakdowns appear here.</p>
      </div>
    );
  }

  // Math.max poisons to NaN if any input is, which would size every bar at
  // NaN% the moment one period has no stop recorded.
  const maxAbsR = Math.max(...rows.map((r) => Math.abs(r.totalR)).filter(isFinite), 1);

  return (
    <section>
      <div className="pp-head">
        <div>
          <div className="eyebrow">Performance by period</div>
          {/*
            * ONE LINE. This was three sentences — what a financial year is, a
            * tip about hovering, how split sells are counted — before the
            * table began, and the buttons beside it already say which basis
            * and which periods. What stays is the one thing the buttons cannot
            * say: why a position can appear in two rows. Q1's months stay for
            * quarters, because an Indian financial quarter is not a calendar one.
            */}
          <div className="pp-sub">
            {grain === "quarter" && "Q1 is April to June. "}
            {byEntry
              ? "Counted by when each trade was entered."
              : "Counted when the money was realised — a position sold across two periods appears in both."}
          </div>
        </div>
        <div className="pp-controls">
          <div className="seg">
            <button data-on={basis === "exit" ? 1 : 0} onClick={() => setBasis("exit")}>By exit</button>
            <button data-on={byEntry ? 1 : 0} onClick={() => setBasis("entry")}>By entry</button>
          </div>
          <div className="seg">
            {grains().map((g) => (
              <button key={g.id} data-on={grain === g.id ? 1 : 0} onClick={() => setGrain(g.id)}>
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {byEntry && (
        <div className="pp-note">
          Return, drawdown and the capital walk are blank here — they describe money
          arriving, and this view is grouped by when trades were started.
          {pending > 0 && (
            <> {pending} {pending === 1 ? "entry is" : "entries are"} still open, so the
            most recent periods only reflect the trades that have finished — which
            skews toward whichever you exit fastest.</>
          )}
        </div>
      )}

      <div className="card scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Period</th>
              <th className="num">{byEntry ? "Closed" : "Trades"}</th>
              <th className="num">Net P&amp;L</th>
              <th className="num">Return</th>
              <th className="num">Total R</th>
              <th className="num">Expectancy</th>
              <th className="num">Win rate</th>
              <th className="num">Avg value</th>
              <th className="num">Avg risk</th>
              <th className="num">Max DD</th>
              <th style={{ width: "13%" }}></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key}>
                {/* The trades behind the row, as Analysis rows do. By exit
                    that is every position with a sell in the period. */}
                <td>
                  <Link className="pp-go" href={periodHref({ key: r.key, grain, basis })}
                        title={byEntry
                          ? `See the ${r.started ?? r.trades} trade${(r.started ?? r.trades) === 1 ? "" : "s"} entered in ${r.key}`
                          : `See the ${r.trades} position${r.trades === 1 ? "" : "s"} that sold in ${r.key}`}>
                    {r.key}
                  </Link>
                </td>
                <td className="num"
                    title={byEntry && r.started > r.settled
                      ? `${r.started - r.settled} entered this period and still open`
                      : undefined}>
                  {byEntry ? <>{r.settled}<span className="pp-dim"> / {r.started}</span></> : r.trades}
                </td>
                {/**
                  * WHAT THE PERIOD COST, ON HOVER RATHER THAN IN A COLUMN.
                  *
                  * "How much did I pay in charges this year" had no answer
                  * anywhere: the Dashboard has one all-time figure and the
                  * detail panel has one per trade, with nothing in between.
                  *
                  * It is a tooltip because this table already carries eleven
                  * columns and a twelfth was the wrong price for a number
                  * somebody asks for at year end rather than weekly. The
                  * wording is the Dashboard's own — "after ₹X of charges" —
                  * so the same fact reads the same way in both places.
                  *
                  * Split by SELL, like the money beside it, so a position sold
                  * across a boundary has its charges in both periods and the
                  * two agree.
                  *
                  * Written out in full, unlike the cell it hangs off. The
                  * table's "₹1.0k" is the right compression for scanning a
                  * column; it is the wrong answer to "what did I pay", which
                  * is the only question anyone opens this tooltip to ask.
                  */}
                <td className={`num ${r.pnl >= 0 ? "pos" : "neg"}`} style={{ fontWeight: 500 }}>
                  <Money v={r.pnl} note={costNote(r.charges, r.margin, r.pnl, r.marginCounted !== false)} />
                </td>
                <td className={`num ${r.returnPct >= 0 ? "pos" : "neg"}`}>
                  {r.returnPct == null ? <span className="pp-dim">—</span> : signedPct(r.returnPct)}
                </td>
                <td className={`num ${r.totalR >= 0 ? "pos" : "neg"}`}>{rfmt(r.totalR, 1)}</td>
                <td className={`num ${r.expectancy >= 0 ? "pos" : "neg"}`}>{rfmt(r.expectancy)}</td>
                <td className="num">{pct(r.winRate, 0)}</td>
                <td className="num"><Money v={r.avgValue} /></td>
                <td className="num">
                  <Money v={r.avgRisk} note={r.avgRiskPct != null
                    ? `${pct(r.avgRiskPct, 2)} of capital` : undefined} />
                </td>
                <td className="num">
                  {r.maxDD == null ? <span className="pp-dim">—</span> : `${r.maxDD.toFixed(1)}R`}
                </td>
                <td>
                  <div className="pp-bar" data-side={r.totalR >= 0 ? "pos" : "neg"}>
                    <div style={{
                      width: isFinite(r.totalR)
                        ? `${(Math.abs(r.totalR) / maxAbsR) * 100}%`
                        : 0,
                    }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {totals && (
            <tfoot>
              <tr>
                <td><b>All</b></td>
                <td className="num">{totals.trades}</td>
                <td className={`num ${totals.pnl >= 0 ? "pos" : "neg"}`} style={{ fontWeight: 500 }}>
                  <Money v={totals.pnl} note={costNote(totals.charges, totals.margin, totals.pnl, totals.marginCounted)} />
                </td>
                <td className="num pp-dim">—</td>
                <td className={`num ${totals.totalR >= 0 ? "pos" : "neg"}`}>
                  {rfmt(totals.totalR, 1)}
                </td>
                {/* Header has 11 columns: 5 filled above + these 5 + the bar
                    column below. Getting this sum wrong shifts the whole
                    footer row out of line with the body. */}
                {/* Empty on purpose: "2 of 3 periods green" repeated what the
                    coloured rows above already show. */}
                <td colSpan={5}></td>
                <td></td>
              </tr>
              {rows.length > 1 && (
                <tr className="pp-avg">
                  <td title={`Averaged over the ${rows.length} ${grainWord === "financial year" ? "financial years" : grainWord + "s"} with a sale — one you sat out has no row, so it isn't counted`}>
                    <b>Per {grainWord}</b> <span className="pp-dim">({rows.length})</span>
                  </td>
                  <td className="num pp-dim">{(totals.trades / rows.length).toFixed(1)}</td>
                  <td className={`num ${totals.pnl >= 0 ? "pos" : "neg"}`}>
                    <Money v={totals.pnl / rows.length} />
                  </td>
                  <td className="num pp-dim">—</td>
                  <td className={`num ${totals.totalR >= 0 ? "pos" : "neg"}`}>
                    {rfmt(totals.totalR / rows.length)}
                  </td>
                  {/* The divisor, said out loud. A period you didn't trade has
                      no row here, so this is per period traded — which is the
                      same as per calendar month only if you never sat one out. */}
                  {/* Empty on purpose: the row's own label already says per what. */}
                  <td colSpan={5}></td>
                  <td></td>
                </tr>
              )}
            </tfoot>
          )}
        </table>
      </div>

      {/* global: the anchor is rendered by next/link, which a scoped block
          does not reach. Prefixed so it stays on this table. */}
      <style jsx global>{`
        .pp-go {
          color: inherit; text-decoration: none; font-weight: 600;
          border-bottom: 1px dotted var(--ink3);
        }
        .pp-go:hover { color: var(--brass); border-bottom-color: var(--brass); }
      `}</style>
      <style jsx>{`
        .pp-head {
          display: flex; align-items: flex-end; justify-content: space-between;
          gap: 14px; flex-wrap: wrap; margin-bottom: 10px;
        }
        .pp-sub { font-size: 12px; color: var(--ink2); margin-top: 3px; max-width: 620px; }
        .pp-dim { color: var(--ink3); font-size: 11px; }
        /* Lighter than the total above it: a derived figure, not a sum. */
        .pp-avg td { border-top: 1px solid var(--rule); }
        .pp-avg b { font-weight: 500; color: var(--ink2); }
        .pp-controls { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .pp-note {
          font-size: 11.5px; color: var(--ink3); line-height: 1.6;
          border-left: 2px solid var(--brass); padding: 2px 0 2px 10px;
          margin-bottom: 10px; max-width: 700px; text-wrap: pretty;
        }
        .pp-bar { display: flex; height: 7px; }
        .pp-bar[data-side="neg"] { justify-content: flex-end; }
        .pp-bar > div { border-radius: 1px; opacity: 0.75; }
        .pp-bar[data-side="pos"] > div { background: var(--long); }
        .pp-bar[data-side="neg"] > div { background: var(--short); }
        .pp-empty {
          border: 1px solid var(--rule); background: var(--card);
          border-radius: 3px; padding: 34px 20px; text-align: center;
        }
        .pp-empty p { font-size: 13px; color: var(--ink3); max-width: 340px; margin: 8px auto 0; }
        tfoot td { border-top: 1px solid var(--ink3); border-bottom: 0; }
      `}</style>
    </section>
  );
}
