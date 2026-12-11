"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { indicesFor } from "@/lib/quotes";
import { activeRegion } from "@/lib/regions";
import { deploymentSeries, DEPLOY_BANDS } from "@/lib/deployment";
import { money, pct, signedPct, dmy } from "@/lib/format";
import Money from "@/components/Money";
import { annualisedReturn, returnQuality, indexReturn } from "@/lib/calc";
import { apiFetch } from "@/lib/db";
import IndexTradesChart from "./IndexTradesChart";

/**
 * Capital deployment — how much of the account was in the market, and when.
 *
 * The journal answers whether each decision was good. This answers whether the
 * money was working, which is a different question with a different failure
 * mode: a run of clean 2R winners taken with a tenth of the account is a good
 * system barely used.
 *
 * WHAT THIS SCREEN DELIBERATELY DOES NOT DO
 *
 * It does not tell you to deploy more. The arithmetic that says otherwise —
 * headline return divided by average deployment, presented as the "real" edge
 * — is a division rather than a discovery, and it double counts: capital
 * rotates, so money that funded three sequential trades sits in the
 * denominator once and earns three times. It also assumes the trade you did
 * not take would have paid like the average of the ones you did, which is
 * exactly what a system that stands aside in bad conditions is denying.
 *
 * Cash is a position. So the screen measures the cash calls and leaves the
 * grading to whoever made them. It is why the monthly bars are shaded in one
 * hue rather than red-through-green — see SHADES below.
 */

const CAP_MONEY = "cd";                       // unique prefix — see the styled-jsx note in CLAUDE.md

/**
 * The index point on or before `day`, by binary search over an ascending list.
 *
 * An exact-date lookup finds nothing on a weekend or a market holiday, and the
 * deployment series runs on calendar days — so about a third of the time the
 * readout silently lost its index reading. Carrying the last close forward is
 * also the truthful answer: on a Sunday the market stands where it closed on
 * Friday.
 */
function lastAtOrBefore(points, day) {
  if (!day || !points?.length) return null;
  let lo = 0, hi = points.length - 1, found = null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (points[m].d <= day) { found = points[m]; lo = m + 1; }
    else hi = m - 1;
  }
  return found;
}

/**
 * Windows for the monthly bars, counted in months back from the latest one.
 *
 * A record of any length ends up here — six years is seventy-eight bars, which
 * is a picket fence rather than a chart. Counted from the last month WITH DATA
 * rather than from today, so a journal that stops being updated still opens on
 * something rather than on an empty window.
 */
const MONTH_RANGES = [
  { id: "3m", label: "3M", months: 3 },
  { id: "6m", label: "6M", months: 6 },
  { id: "9m", label: "9M", months: 9 },
  { id: "1y", label: "1Y", months: 12 },
  { id: "2y", label: "2Y", months: 24 },
  { id: "all", label: "All" },
  { id: "custom", label: "Custom" },
];

/**
 * Custom bounds are month keys — "2025-09" — picked from the months that
 * actually exist in the record.
 *
 * Two earlier attempts were worse. `<input type="month">` is the obvious
 * control and Safari does not implement it, silently degrading to a plain
 * text box with no picker and no validation. `<input type="date">` works
 * everywhere but asks for a day the chart cannot use: nobody choosing a span
 * of monthly bars wants to decide between the 30th and the 31st, and picking
 * one felt like precision the answer does not have.
 *
 * Dropdowns of real months solve both. They render natively everywhere, they
 * read the way the axis reads, and an out-of-range or empty window is not
 * reachable — you can only choose months the record contains.
 */
function monthsInRange(months, rangeId, custom) {
  if (!months?.length) return [];
  if (rangeId === "custom") {
    const from = custom.from || "0000-01";
    const to = custom.to || "9999-12";
    return months.filter((m) => m.key >= from && m.key <= to);
  }
  const spec = MONTH_RANGES.find((r) => r.id === rangeId);
  if (!spec?.months) return months;
  return months.slice(-spec.months);
}

const monthName = (key) =>
  new Date(`${key}-01`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });

/**
 * Bar shading, pale to deep by how full the book was that month.
 *
 * ONE HUE, not red-through-green. A red-to-green ramp is the obvious way to
 * draw this and it would say something this screen refuses to say — that a
 * lightly deployed month is a bad month. Cash is a position; a quiet February
 * spent standing aside is not a failure, and colouring it like one puts back
 * the judgement that was deliberately taken out. One hue carries the same
 * magnitude with no verdict attached.
 *
 * Stops are var(--long) lightened toward the card, so the ramp belongs to the
 * same palette as every other mark here.
 *
 * One stop per band. A shorter ramp squeezed two bands onto one shade at each
 * end, so 10–25% and 25–40% came out identical and the bars lost exactly the
 * distinction they are drawn to show.
 */
const SHADES = [
  "#DCEAE6", "#BAD7D0", "#98C5BA", "#75B2A5", "#539F8F", "#318D79", "#0F7A63",
];

const shadeFor = (pctOfCapital) => {
  const i = DEPLOY_BANDS.findIndex((b) => pctOfCapital < b.max);
  return SHADES[i < 0 ? SHADES.length - 1 : Math.min(i, SHADES.length - 1)];
};

/**
 * The fewest decimals that print this tick exactly.
 *
 * A fixed decimal count cannot be right for a whole axis: at one place ₹1.25
 * Cr prints as "₹1.3 Cr", a label ₹5L above its own gridline, and at two every
 * lakh tick grows a pointless "₹25.00 L". Asking each tick what it needs gives
 * ₹25 L, ₹50 L, ₹75 L, ₹1 Cr, ₹1.25 Cr — every one of them exact.
 */
function axisMoney(v) {
  if (v === 0) return "0";
  const unit = Math.abs(v) >= 1e7 ? 1e7 : 1e5;
  for (let d = 0; d <= 2; d++) {
    if (Math.abs(Number((v / unit).toFixed(d)) * unit - v) < unit * 1e-6) {
      return money(v, { decimals: d });
    }
  }
  return money(v, { decimals: 2 });
}

/**
 * Gridline values that land on round numbers and always CLEAR the maximum.
 *
 * Two things this has to get right, both of which it got wrong first time.
 *
 * Round: dividing the maximum into equal fifths gives ticks like ₹1.68 Cr,
 * and `inr()` renders that at zero decimals as "₹2 Cr" — a label a third above
 * the line it sits on. Stepping by 1 / 2 / 2.5 / 5 × a power of ten means
 * every label is exact at the precision it prints.
 *
 * Clear: the last tick has to be at or above `max`, because the caller scales
 * the panel to it. Stopping at the last tick BELOW the maximum let the series
 * climb past the top of the plot — the capital line was drawing itself up into
 * the legend, and the monthly position axis stopped short of its own line.
 *
 * `integer` drops the 2.5 step, since half a position is not a thing.
 */
function niceTicks(max, { target = 4, integer = false } = {}) {
  if (!(max > 0)) return [0];
  const mag = Math.pow(10, Math.floor(Math.log10(max / target)));
  const steps = (integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]).map((m) => m * mag);

  // The step whose tick count lands nearest `target`. Taking the first step
  // at or above max/target instead is what left ~40% of the panel empty on a
  // chart whose maximum sat just over a round number.
  let step = steps[steps.length - 1];
  let best = Infinity;
  for (const s of steps) {
    if (integer && s < 1) continue;
    const n = Math.ceil(max / s);
    if (n < 2) continue;
    const score = Math.abs(n - target);
    if (score < best) { best = score; step = s; }
  }

  const out = [];
  for (let v = 0; ; v += step) {
    out.push(v);
    if (v >= max - step * 1e-9) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/*  Index history — fetched lazily, and entirely optional              */
/* ------------------------------------------------------------------ */

/**
 * The benchmarks of the book being read — Nifty in India, the S&P and its
 * neighbours in a US one. Offering Nifty 500 beside a book of US trades is
 * a comparison against an index those trades have nothing to do with.
 *
 * Taken from `indicesFor` in quotes.js rather than listed again here, which
 * is how the two got out of step: this file said it "mirrors INDICES" and
 * then stopped doing so the day a second market existed.
 */
const indexChoices = (regionId) =>
  [...indicesFor(regionId).map((i) => ({ id: i.id, label: i.label })),
   { id: "none", label: "None" }];

function useIndexHistory(index, from, to) {
  const [state, setState] = useState({ points: [], loading: false, error: null });

  useEffect(() => {
    if (index === "none" || !from || !to) {
      setState({ points: [], loading: false, error: null });
      return;
    }
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));

    // apiFetch, not fetch. The Supabase session lives in localStorage rather
    // than a cookie, so nothing rides along on its own and a bare fetch gets
    // 401 every time — which this failed soft on, so the panel just never
    // appeared. See the note on apiFetch in db.js.
    apiFetch(`/api/index-history?index=${index}&from=${from}&to=${to}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setState({ points: d.points || [], loading: false, error: d.error || null });
      })
      .catch((e) => alive && setState({ points: [], loading: false, error: e.message }));

    return () => { alive = false; };
  }, [index, from, to]);

  return state;
}

/* ------------------------------------------------------------------ */

export default function CapitalDeployment({ all = [], accountSize = 0, flows = [] }) {
  const box = useRef(null);
  const [w, setW] = useState(900);
  const [hov, setHov] = useState(null);
  /* The first benchmark of the open book: Nifty 500 in India, the S&P 500 in
     a US one. Defaulting to a fixed id left a US book asking the chart for an
     Indian index and drawing nothing. */
  const [index, setIndex] = useState(() => indexChoices(activeRegion())[0]?.id || "none");
  /* Two views of one panel, sharing the benchmark selector above. Deployment
     is the default and owns the tiles and the caption; Trades on index draws
     the book's buys and sells on that same benchmark. "None" means nothing to
     the second view, so it falls back to the book's small-cap index — the
     last of its benchmarks — and None waits, disabled, until you come back. */
  const [view, setView] = useState("deploy");
  const onTrades = view === "trades";
  const chartIndex = index !== "none" ? index
    : indexChoices(activeRegion()).filter((c) => c.id !== "none").at(-1)?.id;
  // Opens on a year of bars. "All" is the honest default for a short record
  // and a picket fence for a long one, and the long one is the case that
  // actually needs help.
  const [mRange, setMRange] = useState("1y");
  const [mCustom, setMCustom] = useState({ from: "", to: "" });
  const [mHov, setMHov] = useState(null);

  useEffect(() => {
    const on = () => box.current && setW(box.current.clientWidth);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  const S = useMemo(
    () => deploymentSeries(all, { openingCapital: accountSize, flows }),
    [all, accountSize, flows]
  );

  /*
    Computed here and only here, so the figure and the denominator it uses
    cannot drift apart on two screens.

    MARKED TO MARKET, like CAGR — realised PLUS the open mark.

    It counted realised profit alone, and on a book holding unrealised
    winners that produced the one thing this app must never do: two return
    figures on one screen with opposite signs. A real record showed CAGR
    +9.8% beside "return on capital at work −1.6%", because the open
    positions were up about ₹74k and only one of the two was looking at them.

    The open gain was produced BY the capital at work; leaving it out asks
    the denominator to carry money the numerator refuses to count. Marking
    both to market is also what was decided for CAGR, and for the same reason
    every broker and mutual fund statement does it.

    The property that matters is untouched: unrealised comes from (mark −
    entry) × quantity and average committed comes from the trades, so neither
    half knows what is in Settings and the figure still does not move when
    that field is edited.
  */
  const Q = useMemo(() => {
    const a = annualisedReturn(all, { openingCapital: accountSize, flows });
    const marked = (isFinite(a.realised) ? a.realised : 0)
      + (isFinite(a.unrealised) ? a.unrealised : 0);
    return returnQuality({ netPnl: marked, years: a.years,
                           avgDeployed: S?.avgDeployed });
  }, [all, accountSize, flows, S]);

  const idx = useIndexHistory(index, S?.from, S?.to);

  /**
   * YOU AGAINST THE INDEX, SAID OUT LOUD.
   *
   * The index has been drawn under this chart for a while without ever
   * saying what it returned, which leaves the one question a swing trader
   * cannot avoid — was any of this better than buying the index and doing
   * nothing — as a shape to be eyeballed.
   *
   * Compared on the ACCOUNT's rate, not on return on capital at work. An
   * index return is what a fully invested rupee did; the fair thing to set
   * against it is what the whole account did, cash drag and charges
   * included, because that is the alternative actually on offer. Return on
   * capital at work answers a different question and would win this
   * comparison for the wrong reason — by quietly excluding the idle money.
   */
  const vsIndex = useMemo(() => {
    if (!S || !idx.points.length) return null;
    const inSpan = idx.points.filter((p) => p.d >= S.from && p.d <= S.to);
    const bench = indexReturn(inSpan);
    const mine = annualisedReturn(all, { openingCapital: accountSize, flows });
    if (!isFinite(bench.rate) || !isFinite(mine.rate)) return null;
    return { bench, mine, lead: (mine.rate - bench.rate) * 100,
             label: indexChoices(activeRegion()).find((c) => c.id === index)?.label || "the index" };
  }, [S, idx.points, all, accountSize, flows, index]);

  if (!S) {
    return (
      <div className="card empty">
        <div className="eyebrow">Capital deployment</div>
        <p>Once you have a trade with an entry date, this shows how much of the
          account was committed on any given day.</p>
        <style jsx>{`
          .empty { padding: 34px 20px; text-align: center; }
          .empty p { font-size: 13px; color: var(--ink3); max-width: 380px; margin: 8px auto 0; }
        `}</style>
      </div>
    );
  }

  /* ---- geometry ---------------------------------------------------- */
  // Two right margins. The monthly panel carries a right-hand axis for its
  // position line and needs room for the labels; the daily one has no right
  // axis any more, so the wide gutter it used to need is just a hole. The two
  // panels are different aggregations in separate cards, so nothing depends on
  // their plot areas lining up.
  const PL = 54, PR = 46, PR_DAY = 14, PT = 12;
  const depH = 176, idxH = idx.points.length ? 66 : 0, GAP = idxH ? 14 : 0;
  const H = PT + depH + GAP + idxH + 26;
  const innerW  = Math.max(120, w - PL - PR);      // monthly panel
  const dInnerW = Math.max(120, w - PL - PR_DAY);   // daily panel

  const t0 = +new Date(S.from), t1 = +new Date(S.to);
  const fx = (d) => PL + (t1 > t0 ? ((+new Date(d) - t0) / (t1 - t0)) * dInnerW : 0);

  // One rupee axis for capital, deployed and open risk together. Open risk
  // reads as a sliver under the block of committed capital, which is the
  // relationship — the money at stake is a small fraction of the money in
  // play — and a second axis would flatter it into looking comparable.
  const rawTop = Math.max(...S.days.map((x) => Math.max(x.capital, x.deployed)), 1);
  const yTicks = niceTicks(rawTop);
  const topMoney = yTicks[yTicks.length - 1];
  const fy = (v) => PT + depH - (v / topMoney) * depH;

  /* ---- monthly panel ------------------------------------------------ */
  //
  // Everything below is scaled to the months ACTUALLY SHOWN, not to the whole
  // record. Narrowing to six months of a quiet stretch and still reading the
  // axis of a peak two years earlier would leave every visible bar in the
  // bottom fifth of the panel.
  const mShown = monthsInRange(S.months, mRange, mCustom);
  const MPT = 12, mDepH = 168, MH = MPT + mDepH + 52;
  const bandW = innerW / Math.max(1, mShown.length);
  const barW = Math.max(4, Math.min(34, bandW - 8));

  const mTicks = niceTicks(Math.max(...mShown.map((m) => m.avgDeployed), 1));
  const mTop = mTicks[mTicks.length - 1];
  const mfy = (v) => MPT + mDepH - (v / mTop) * mDepH;

  const mCountTicks = niceTicks(Math.max(...mShown.map((m) => m.avgCount), 1), { integer: true });
  const mCountTop = mCountTicks[mCountTicks.length - 1];
  const mfyc = (v) => MPT + mDepH - (v / mCountTop) * mDepH;

  // Labels get crowded long before the bars do — a month name is far wider
  // than its bar once past about thirty of them.
  const mLabelEvery = Math.max(1, Math.ceil(mShown.length / Math.max(4, Math.floor(innerW / 46))));

  const onMonthMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - PL) / bandW);
    setMHov(i >= 0 && i < mShown.length ? i : null);
  };
  const mHovM = mHov != null ? mShown[mHov] : null;

  /**
   * Switching range, with one special case.
   *
   * Pressing Custom used to leave both inputs blank, and a blank custom window
   * falls through to every month — so the chart did not change and the button
   * looked broken. It now opens on whatever you were already looking at, which
   * is both a visible response to the click and the sane starting point for
   * narrowing further.
   */
  const pickRange = (id) => {
    if (id === "custom" && !mCustom.from && !mCustom.to && mShown.length) {
      setMCustom({ from: mShown[0].key, to: mShown[mShown.length - 1].key });
    }
    setMRange(id);
    setMHov(null);
  };

  const path = (key) =>
    S.days.map((x, i) => `${i ? "L" : "M"}${fx(x.d).toFixed(1)} ${fy(x[key]).toFixed(1)}`).join("");
  const areaPath =
    path("deployed") +
    `L${fx(S.days[S.days.length - 1].d).toFixed(1)} ${(PT + depH).toFixed(1)}` +
    `L${fx(S.days[0].d).toFixed(1)} ${(PT + depH).toFixed(1)}Z`;

  // Index panel, scaled to its own visible range so the shape is legible
  // rather than squashed against a zero baseline it never approaches.
  const iPts = idx.points.filter((p) => p.d >= S.from && p.d <= S.to);
  const iLo = iPts.length ? Math.min(...iPts.map((p) => p.c)) : 0;
  const iHi = iPts.length ? Math.max(...iPts.map((p) => p.c)) : 1;
  const iy0 = PT + depH + GAP;
  const fiy = (v) => iy0 + idxH - ((v - iLo) / Math.max(1e-9, iHi - iLo)) * (idxH - 8) - 4;
  const iPath = iPts.map((p, i) => `${i ? "L" : "M"}${fx(p.d).toFixed(1)} ${fiy(p.c).toFixed(1)}`).join("");

  const monthTicks = S.days.filter((x) => x.d.slice(8) === "01");
  const every = Math.max(1, Math.ceil(monthTicks.length / Math.max(4, Math.floor(dInnerW / 62))));

  const hovDay = hov != null ? S.days[hov] : null;
  /**
   * Last close on or before the hovered day.
   *
   * An exact-date lookup finds nothing on a weekend or a market holiday, and
   * since the deployment series runs on calendar days that silently blanked
   * the index from the readout about a third of the time. Carrying the last
   * close forward is also the true answer: on a Sunday the market stands where
   * it closed on Friday.
   */
  // Not useMemo: everything below here sits after the early return for an
  // empty series, so a hook here would run on some renders and not others —
  // React counts hooks by position, and the first trade a new user logs would
  // flip the count and throw. A binary search over a few hundred closes costs
  // nothing anyway.
  const hovIdx = lastAtOrBefore(iPts, hovDay?.d);

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left - PL;
    const i = Math.round((x / dInnerW) * (S.days.length - 1));
    setHov(i >= 0 && i < S.days.length ? i : null);
  };

  return (
    <section>
      <div className={`${CAP_MONEY}-head`}>
        <div>
          <div className="eyebrow">Capital deployment</div>
          {onTrades ? (
            <div className={`${CAP_MONEY}-sub`}>
              Every buy and sell in the book, drawn on the index it trades against.
            </div>
          ) : (
          <div className={`${CAP_MONEY}-sub`}>
            How much of the account was committed on each day, at cost. Measured
            against the capital that existed at the time — not today&rsquo;s balance —
            so an early month isn&rsquo;t marked down for money that hadn&rsquo;t arrived yet.
          </div>
          )}
        </div>
        <div className={`${CAP_MONEY}-range`}>
          <div className="seg">
            <button data-on={onTrades ? 0 : 1} onClick={() => setView("deploy")}>Deployment</button>
            <button data-on={onTrades ? 1 : 0} onClick={() => setView("trades")}>Trades on index</button>
          </div>
          {/* ONE selector for both views. */}
          <div className="seg">
            {indexChoices(activeRegion()).map((c) => (
              <button key={c.id} data-on={(onTrades ? chartIndex : index) === c.id ? 1 : 0}
                      disabled={onTrades && c.id === "none"}
                      onClick={() => setIndex(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {onTrades ? (
        <div className="card" style={{ padding: "10px 4px 4px" }}>
          <IndexTradesChart trades={all} index={chartIndex}
                            indexLabel={indexChoices(activeRegion()).find((c) => c.id === chartIndex)?.label} />
        </div>
      ) : (<>
      <div className={`${CAP_MONEY}-tiles`}>
        <Stat label="Most committed" value={<Money v={S.peak.deployed} />}
              sub={`${pct(S.peak.pct, 0)} of capital · ${dmy(S.peak.d)} · ${S.peak.count} position${S.peak.count === 1 ? "" : "s"}`} />
        {/* "on an average day" rather than "of capital", because these are
            means of the daily SHARE, not the shown rupee figure divided by
            anything. Capital moves underneath, so the two do not reconcile by
            division and the wording must not invite it. */}
        <Stat label="Average committed" value={<Money v={S.avgDeployed} />}
              sub={`${pct(S.avgPct, 0)} of capital on an average day · ${S.dayCount} days`} />
        <Stat label="Typical day" value={<Money v={S.medianDeployed} />}
              sub={`median — half the days above, half below`} />
        <Stat label="Average cash" value={<Money v={S.avgCash} />}
              sub={`${pct(100 - S.avgPct, 0)} uncommitted on an average day`} />
        {/*
          THE RETURN ON THAT DENOMINATOR, BESIDE IT.

          It lived on the top row with CAGR, where it was a percentage with no
          visible base. Average committed is the number it divides by and it
          is two tiles away, so here you can check the arithmetic by eye —
          which is the difference between a figure somebody trusts and one
          they can verify.

          Simple annual rate, not compounded: average committed is a mean
          across every day of the record, not a balance that grew, and raising
          it to a power would describe a base that never existed.
        */}
        {isFinite(Q.employed) && (
          <Stat label="Return on capital at work" value={signedPct(Q.employed)}
                tone={Q.employed >= 0 ? "pos" : "neg"}
                sub={`a year · ${signedPct(Q.employedTotal)} in all`}
                /*
                  NOT "return on capital employed", though that is the term a
                  finance-literate user reaches for and it is named in the
                  hover for them.

                  Two reasons it is the wrong LABEL. ROCE is a defined
                  accounting measure — operating profit over capital employed,
                  about a company's efficiency — so anyone who knows it imports
                  the wrong formula. And the Dashboard already carries a tile
                  called "Return on capital", which is a different figure on a
                  different denominator; at a glance those two labels read as
                  the same number, which is the exact confusion this tile
                  exists to escape.
                */
                hint={"Your profit — banked and open positions at market — measured "
                  + "against the capital actually committed day by day, rather than the "
                  + "account size in Settings, so it does not move when you change that "
                  + "figure. The same idea as return on capital employed. A simple annual "
                  + "rate: average committed is an average across the whole record, not a "
                  + "balance that compounded."} />
        )}
      </div>

      <div className="card" ref={box} style={{ padding: "10px 4px 4px" }}>
        <div className={`${CAP_MONEY}-legend`}>
          <span><i className={`${CAP_MONEY}-sw ${CAP_MONEY}-dep`} />Committed</span>
          <span><i className={`${CAP_MONEY}-sw ${CAP_MONEY}-risk`} />Open risk</span>
          <span><i className={`${CAP_MONEY}-sw ${CAP_MONEY}-cap`} />Capital</span>
          {idx.points.length > 0 && (
            <span><i className={`${CAP_MONEY}-sw ${CAP_MONEY}-idx`} />
              {indexChoices(activeRegion()).find((c) => c.id === index)?.label}</span>
          )}
          {idx.loading && <span className={`${CAP_MONEY}-dim`}>loading index…</span>}
          {idx.error && <span className={`${CAP_MONEY}-dim`}>index unavailable</span>}
        </div>

        {/* Under the legend that names the line, so the figure and the series
            it came from are read together. */}
        {vsIndex && (
          <div className={`${CAP_MONEY}-vs`}
               title={`${Math.abs(vsIndex.lead).toFixed(1)} percentage points a year, `
                 + `${signedPct(vsIndex.mine.rate * 100)} against `
                 + `${signedPct(vsIndex.bench.rate * 100)}. Your whole account against a fully `
                 + `invested rupee in ${vsIndex.label} over the same `
                 + `${vsIndex.bench.years.toFixed(1)} years. The index figure is buy-and-hold `
                 + `with no charges; yours carries both its costs and the days your money sat `
                 + `in cash — which is the comparison that matters, because holding the index `
                 + `is the alternative actually on offer.`}>
            {/*
              "%" rather than "percentage points", which is what the gap
              between two rates strictly is. A deliberate trade: almost
              everyone reads a % instantly and almost nobody reads "points"
              at all, and this line only earns its place if it lands at a
              glance. The hover says "percentage points" for anyone who
              wants the exact word, and both rates are printed beside it so
              the arithmetic is never hidden behind the phrasing.
            */}
            <b className={vsIndex.lead >= 0 ? "pos" : "neg"}>
              {vsIndex.lead >= 0 ? "Ahead of" : "Behind"} {vsIndex.label} by{" "}
              {Math.abs(vsIndex.lead).toFixed(1)}% a year
            </b>
            {/* No "held stock on N% of an average day" here: Average
                committed says exactly that, as a tile in this same card a few
                inches above. The cash drag is still the reason the comparison
                is fair, so it stays in the hover — where it explains rather
                than repeats. */}
            <span className={`${CAP_MONEY}-dim`}>
              {" "}· you {signedPct(vsIndex.mine.rate * 100)} · {vsIndex.label}{" "}
              {signedPct(vsIndex.bench.rate * 100)}
            </span>
          </div>
        )}

        <svg width="100%" height={H} onMouseMove={onMove} onMouseLeave={() => setHov(null)}
             style={{ display: "block", touchAction: "none" }}>
          {yTicks.map((v, i) => (
            <g key={i}>
              <line x1={PL} x2={PL + dInnerW} y1={fy(v)} y2={fy(v)}
                    stroke="var(--rule)" strokeWidth="1" />
              <text x={PL - 7} y={fy(v) + 3.5} textAnchor="end" className={`${CAP_MONEY}-ax`}>
                {axisMoney(v)}
              </text>
            </g>
          ))}

          <path d={areaPath} fill="var(--long)" opacity="0.13" />
          <path d={path("deployed")} fill="none" stroke="var(--long)" strokeWidth="1.6" />
          <path d={path("capital")} fill="none" stroke="var(--ink3)" strokeWidth="1"
                strokeDasharray="3 3" opacity="0.7" />
          <path d={path("risk")} fill="none" stroke="var(--short)" strokeWidth="1.3" opacity="0.85" />

          {iPts.length > 0 && (
            <>
              <line x1={PL} x2={PL + dInnerW} y1={iy0 - 5} y2={iy0 - 5}
                    stroke="var(--rule)" strokeWidth="1" />
              <path d={iPath} fill="none" stroke="var(--brass)" strokeWidth="1.4" />
              <text x={PL - 7} y={fiy(iHi) + 3.5} textAnchor="end" className={`${CAP_MONEY}-ax`}>
                {Math.round(iHi).toLocaleString("en-IN")}
              </text>
              <text x={PL - 7} y={fiy(iLo) + 3.5} textAnchor="end" className={`${CAP_MONEY}-ax`}>
                {Math.round(iLo).toLocaleString("en-IN")}
              </text>
            </>
          )}

          {monthTicks.filter((_, i) => i % every === 0).map((x) => (
            <text key={x.d} x={fx(x.d)} y={H - 8} textAnchor="middle" className={`${CAP_MONEY}-ax`}>
              {new Date(x.d).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })}
            </text>
          ))}

          {hovDay && (
            <>
              <line x1={fx(hovDay.d)} x2={fx(hovDay.d)} y1={PT} y2={iy0 + idxH}
                    stroke="var(--ink3)" strokeWidth="1" opacity="0.5" />
              <circle cx={fx(hovDay.d)} cy={fy(hovDay.deployed)} r="3" fill="var(--long)" />
              {hovIdx && <circle cx={fx(hovIdx.d)} cy={fiy(hovIdx.c)} r="2.5" fill="var(--brass)" />}
            </>
          )}
        </svg>

        <div className={`${CAP_MONEY}-read`}>
          {hovDay ? (
            <>
              <b>{dmy(hovDay.d)}</b>
              <span>{money(hovDay.deployed)} committed · {pct(hovDay.pct, 0)} of {money(hovDay.capital)}</span>
              <span>{hovDay.count} position{hovDay.count === 1 ? "" : "s"}</span>
              <span>{money(hovDay.risk)} at risk · {pct(hovDay.riskPct, 2)}</span>
              {/* The only item written label-then-value; every other one leads
                  with its number. Without a gap of its own "Nifty 500 22,928"
                  runs together as one four-part number, so the value is spaced
                  off the label and set in the same weight the date uses. */}
              {hovIdx && (
                <span className={`${CAP_MONEY}-ix`}>
                  {indexChoices(activeRegion()).find((c) => c.id === index)?.label}
                  <b>{Math.round(hovIdx.c).toLocaleString("en-IN")}</b>
                </span>
              )}
            </>
          ) : (
            <span className={`${CAP_MONEY}-dim`}>
              {dmy(S.from)} to {dmy(S.to)} · hover for any day.
              Busiest was {S.busiest.count} positions on {dmy(S.busiest.d)}.
            </span>
          )}
        </div>
      </div>
      </>)}

      {/* The shape of the book rather than the size of it — how many names,
          how big each one, where it stands today. Sits here rather than beside
          the money tiles at the top because it reads as the preamble to the
          monthly bars, whose second series is this same position count. */}
      <div className={`${CAP_MONEY}-tiles ${CAP_MONEY}-tiles-mid`}>
        <Stat label="Most positions at once" value={S.busiest.count}
              sub={`first on ${dmy(S.busiest.d)}`} />
        <Stat label="Typical open book" value={S.avgCount.toFixed(1)}
              sub="positions on an average day" />
        <Stat label="Average position" value={<Money v={S.avgPositionSize} />}
              sub={`at entry, across ${S.positionsCounted} positions`} />
        <Stat label="Today" value={<Money v={S.current.deployed} />}
              sub={`${pct(S.current.pct, 0)} of capital · ${S.current.count} position${S.current.count === 1 ? "" : "s"}`} />
      </div>

      {/* ---- month by month ----------------------------------------- */}
      {S.months.length > 1 && (
        <div className={`${CAP_MONEY}-block`}>
          <div className={`${CAP_MONEY}-head`}>
            <div>
              <div className="eyebrow">Month by month</div>
              <div className={`${CAP_MONEY}-sub`}>
                Each bar is that month&rsquo;s average committed capital, shaded by how
                full the book was. The line is the average number of positions held.
              </div>
            </div>
            <div className={`${CAP_MONEY}-range`}>
              <div className="seg">
                {MONTH_RANGES.map((r) => (
                  <button key={r.id} data-on={mRange === r.id ? 1 : 0}
                          onClick={() => { pickRange(r.id); }}>
                    {r.label}
                  </button>
                ))}
              </div>
              {mRange === "custom" && (
                <span className={`${CAP_MONEY}-dates`}>
                  {/* Each side only offers months that keep the range valid, so
                      a window with nothing in it cannot be built by hand. */}
                  <select className="in" value={mCustom.from}
                          onChange={(e) => setMCustom((c) => ({ ...c, from: e.target.value }))}>
                    {S.months.filter((m) => !mCustom.to || m.key <= mCustom.to).map((m) => (
                      <option key={m.key} value={m.key}>{monthName(m.key)}</option>
                    ))}
                  </select>
                  <span className={`${CAP_MONEY}-dim`}>to</span>
                  <select className="in" value={mCustom.to}
                          onChange={(e) => setMCustom((c) => ({ ...c, to: e.target.value }))}>
                    {S.months.filter((m) => !mCustom.from || m.key >= mCustom.from).map((m) => (
                      <option key={m.key} value={m.key}>{monthName(m.key)}</option>
                    ))}
                  </select>
                </span>
              )}
            </div>
          </div>

          <div className="card" style={{ padding: "10px 4px 4px" }}>
            <div className={`${CAP_MONEY}-legend`}>
              {/* A ramp, not a solid swatch — the bars are shaded across it, and
                  one flat colour here would misdescribe them. */}
              <span><i className={`${CAP_MONEY}-sw ${CAP_MONEY}-ramp`} />Average committed
                <span className={`${CAP_MONEY}-dim`}>&nbsp;· darker is fuller</span></span>
              <span><i className={`${CAP_MONEY}-sw ${CAP_MONEY}-pos`} />Average positions
                <span className={`${CAP_MONEY}-dim`}>&nbsp;· right axis</span></span>
            </div>

            {mShown.length === 0 ? (
              <div className={`${CAP_MONEY}-empty-win`}>
                No months in that window. The record runs {monthName(S.months[0].key)} to{" "}
                {monthName(S.months[S.months.length - 1].key)}.
              </div>
            ) : (
            <svg width="100%" height={MH} style={{ display: "block", touchAction: "none" }}
                 onMouseMove={onMonthMove} onMouseLeave={() => setMHov(null)}>
              {mTicks.map((v, i) => (
                <g key={i}>
                  <line x1={PL} x2={PL + innerW} y1={mfy(v)} y2={mfy(v)}
                        stroke="var(--rule)" strokeWidth="1" />
                  <text x={PL - 7} y={mfy(v) + 3.5} textAnchor="end" className={`${CAP_MONEY}-ax`}>
                    {axisMoney(v)}
                  </text>
                </g>
              ))}
              {mCountTicks.map((v) => (
                <text key={`mc${v}`} x={PL + innerW + 7} y={mfyc(v) + 3.5}
                      textAnchor="start" className={`${CAP_MONEY}-axc`}>{v}</text>
              ))}

              {/* The hovered month is lit by a full-height band behind the bar
                  rather than by recolouring it — the bar's own shade encodes
                  how full the book was, and overriding it to show a pointer
                  would destroy the reading it exists for. */}
              {mHov != null && (
                <rect x={PL + mHov * bandW} y={MPT} width={bandW} height={mDepH}
                      fill="var(--ink3)" opacity="0.09" />
              )}

              {mShown.map((m, i) => {
                const x = PL + i * bandW + (bandW - barW) / 2;
                const y = mfy(m.avgDeployed);
                return (
                  <rect key={m.key} x={x} y={y} width={barW}
                        height={Math.max(0, MPT + mDepH - y)} rx="1"
                        fill={shadeFor(m.avgPct)} />
                );
              })}

              <path d={mShown.map((m, i) =>
                      `${i ? "L" : "M"}${(PL + i * bandW + bandW / 2).toFixed(1)} ${mfyc(m.avgCount).toFixed(1)}`
                    ).join("")}
                    fill="none" stroke="var(--violet)" strokeWidth="1.6" />
              {mShown.map((m, i) => (
                <circle key={`d${m.key}`} cx={PL + i * bandW + bandW / 2}
                        cy={mfyc(m.avgCount)} r={mHov === i ? 3.6 : 2.6}
                        fill="var(--card)" stroke="var(--violet)" strokeWidth="1.4" />
              ))}

              {mShown.map((m, i) => (
                (i % mLabelEvery === 0 || mHov === i) && (
                  <text key={`l${m.key}`}
                        x={PL + i * bandW + bandW / 2} y={MPT + mDepH + 14}
                        textAnchor="end" className={`${CAP_MONEY}-ax`}
                        transform={`rotate(-45 ${PL + i * bandW + bandW / 2} ${MPT + mDepH + 14})`}>
                    {monthName(m.key)}
                  </text>
                )
              ))}
            </svg>
            )}

            <div className={`${CAP_MONEY}-read`}>
              {mHovM ? (
                <>
                  <b>{monthName(mHovM.key)}</b>
                  <span>{money(mHovM.avgDeployed)} average · {pct(mHovM.avgPct, 0)} of capital</span>
                  <span>{mHovM.avgCount.toFixed(1)} positions, most {mHovM.maxCount}</span>
                  <span>{money(mHovM.minDeployed)} to {money(mHovM.maxDeployed)} across the month</span>
                  <span>{pct(mHovM.avgRiskPct, 2)} at risk</span>
                </>
              ) : (
                <span className={`${CAP_MONEY}-dim`}>
                  {mShown.length
                    ? `${monthName(mShown[0].key)} to ${monthName(mShown[mShown.length - 1].key)} · ${mShown.length} month${mShown.length === 1 ? "" : "s"} · hover for any of them.`
                    : "Pick a window that overlaps the record."}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className={`${CAP_MONEY}-notes`}>
        <p><b>At cost, not market value.</b> Committed capital is entry price × shares
          still held. The app keeps no price history, so a mark-to-market series
          running backwards through time isn&rsquo;t something this data can support.</p>
        <p><b>Gaps where positions weren&rsquo;t imported.</b> Broker tax P&amp;L files carry
          closed trades only, so anything held across the edge of an import leaves a
          dip here that never happened in the account.</p>
        <p><b>Open risk</b> is the distance from entry to your stop on what is still
          held, and drops to zero on a position once you acknowledge it as risk-free.</p>
        <p><b>An index is a proxy, not your market.</b> A breakout system can be
          failing while the index grinds up. Breadth would be the honest comparison
          and no free source carries it.</p>
      </div>

      <style jsx global>{`
        .${CAP_MONEY}-head {
          display: flex; align-items: flex-end; justify-content: space-between;
          gap: 14px; flex-wrap: wrap; margin-bottom: 12px;
        }
        .${CAP_MONEY}-sub { font-size: 12px; color: var(--ink2); margin-top: 3px; max-width: 640px; text-wrap: pretty; }
        .${CAP_MONEY}-dim { color: var(--ink3); }
        .${CAP_MONEY}-block { margin-top: 22px; }
        .${CAP_MONEY}-block .eyebrow { margin-bottom: 3px; }
        .${CAP_MONEY}-block .card { margin-top: 10px; }

        .${CAP_MONEY}-tiles {
          display: grid; grid-template-columns: repeat(auto-fit, minmax(168px, 1fr));
          gap: 10px; margin-bottom: 12px;
        }
        /* Sits between two charts rather than under a heading, so it needs the
           breathing room above that a section heading would otherwise give it. */
        .${CAP_MONEY}-tiles-mid { margin-top: 22px; }
        .${CAP_MONEY}-stat {
          border: 1px solid var(--rule); background: var(--card);
          border-radius: 3px; padding: 11px 13px;
        }
        .${CAP_MONEY}-stat .l { font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; color: var(--ink3); }
        .${CAP_MONEY}-stat .v { font-size: 20px; font-weight: 500; margin-top: 4px; font-variant-numeric: tabular-nums; }
        .${CAP_MONEY}-stat .s { font-size: 11px; color: var(--ink3); margin-top: 3px; }

        .${CAP_MONEY}-legend {
          display: flex; flex-wrap: wrap; gap: 14px; font-size: 11px;
          color: var(--ink2); padding: 0 10px 6px;
        }
        .${CAP_MONEY}-legend span { display: inline-flex; align-items: center; gap: 5px; }
        /* Sits with the legend rather than as its own card: it is a reading
           of the line above it, not a separate finding. */
        .${CAP_MONEY}-vs {
          padding: 0 10px 8px; font-size: 11.5px; line-height: 1.5;
          color: var(--ink2); cursor: help;
        }
        .${CAP_MONEY}-vs b { font-weight: 600; }
        .${CAP_MONEY}-sw { width: 12px; height: 2px; display: inline-block; border-radius: 1px; }
        .${CAP_MONEY}-dep  { background: var(--long); }
        .${CAP_MONEY}-risk { background: var(--short); }
        .${CAP_MONEY}-cap  { background: var(--ink3); }
        .${CAP_MONEY}-idx  { background: var(--brass); }
        .${CAP_MONEY}-pos  { background: var(--violet); }
        .${CAP_MONEY}-ramp {
          height: 8px; width: 26px; border-radius: 1px;
          background: linear-gradient(90deg, #DCEAE6, #98C5BA, #539F8F, #0F7A63);
        }
        .${CAP_MONEY}-range { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .${CAP_MONEY}-range .seg button:disabled { opacity: 0.4; cursor: default; }
        .${CAP_MONEY}-dates { display: inline-flex; gap: 6px; align-items: center; font-size: 11.5px; }
        .${CAP_MONEY}-dates .in { width: auto; padding: 5px 7px; font-size: 12px; }
        .${CAP_MONEY}-empty-win {
          height: 150px; display: flex; align-items: center; justify-content: center;
          font-size: 12px; color: var(--ink3); text-align: center; padding: 0 20px;
        }
        .${CAP_MONEY}-ax { font-size: 10px; fill: var(--ink3); font-variant-numeric: tabular-nums; }
        .${CAP_MONEY}-axc { font-size: 10px; fill: var(--violet); font-variant-numeric: tabular-nums; }

        /* Each item already carries an internal "·", so the space BETWEEN
           items has to be clearly wider than the space within one or the row
           reads as a single run-on sentence. */
        .${CAP_MONEY}-read {
          display: flex; flex-wrap: wrap; gap: 6px 30px; align-items: baseline;
          font-size: 11.5px; color: var(--ink2); padding: 10px 12px 8px;
          border-top: 1px solid var(--rule); min-height: 34px;
          font-variant-numeric: tabular-nums;
        }
        .${CAP_MONEY}-read b { font-weight: 500; color: var(--ink); }
        .${CAP_MONEY}-ix { display: inline-flex; align-items: baseline; gap: 8px; }

        /* Two columns so a five-item list doesn't run the width of the page
           as one long thin ribbon — the same pass applied to the other
           footnotes across the app. */
        .${CAP_MONEY}-notes {
          margin-top: 18px; font-size: 11.5px; color: var(--ink3); line-height: 1.65;
          columns: 2; column-gap: 28px; text-wrap: pretty;
        }
        .${CAP_MONEY}-notes p { break-inside: avoid; margin: 0 0 9px; }
        .${CAP_MONEY}-notes b { font-weight: 500; color: var(--ink2); }
        @media (max-width: 720px) { .${CAP_MONEY}-notes { columns: 1; } }
      `}</style>
    </section>
  );
}

function Stat({ label, value, sub, tone, hint }) {
  return (
    <div className={`${CAP_MONEY}-stat`} title={hint || undefined}>
      <div className="l">{label}</div>
      <div className={`v ${tone || ""}`}>{value}</div>
      <div className="s">{sub}</div>
    </div>
  );
}
