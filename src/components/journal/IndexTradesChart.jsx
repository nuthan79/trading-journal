"use client";

/**
 * Trades on index — every buy and sell of the book drawn on the benchmark it
 * trades against. The second view of Capital deployment; the panel owns the
 * benchmark selector and hands the choice in as `index`.
 *
 * Drawn with the same library and the same shared import as TradeChart, in
 * TradeChart's colours, so the two read as one app. The moments themselves —
 * first entry, pyramid, partial and full exit — come from lib/indexTrades.js,
 * where the pyramid inference is explained and probed.
 *
 * DEGRADES ON ITS OWN. A failed index fetch says so here and nowhere else;
 * the deployment view never waits on this one.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { lib } from "./TradeChart";
import Money from "@/components/Money";
import { apiFetch } from "@/lib/db";
import { dmy, qty as fmtQty, currencySign, activeRegion } from "@/lib/format";
import { region as regionInfo } from "@/lib/regions";
import { rangeCovering } from "@/lib/yahoo";
import { useMarketCap, hasMarketCaps, CAP_ORDER } from "@/lib/marketCap";
import {
  tradeEvents, gainOrLoss, smaSeries, emaSeries, snapToSession,
  CHART_RANGES, rangeStart, MARKET_KEY,
} from "@/lib/indexTrades";

const P = "itc";                                   // class prefix — styled-jsx note in CLAUDE.md

const CSS = (name, fallback) => {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name);
  return v?.trim() || fallback;
};

const KINDS = [
  { id: "first", label: "First entry" },
  { id: "pyramid", label: "Pyramid",
    hint: "Inferred, not recorded: a buy while another position in the same symbol was "
      + "still open. Trades carry no account, so it may be a second account rather than an add." },
  { id: "partial", label: "Partial exit" },
  { id: "full", label: "Full exit" },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.id, k.label]));

/* Lightweight Charts hands a string time back as a BusinessDay object. */
const timeKey = (t) => (t && typeof t === "object"
  ? `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`
  : String(t || ""));

function useIndexCandles(index, firstDay) {
  const [state, setState] = useState({ bars: [], loading: true, error: null });
  useEffect(() => {
    const key = MARKET_KEY[index];
    if (!key) { setState({ bars: [], loading: false, error: "No such index." }); return; }
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    /* Enough history to cover "All" plus the twenty sessions the 20 SMA needs
       before its first point; one request per index, sliced by the buttons. */
    /* Capped at 10y: past it rangeCovering says "max", and Yahoo answers
       max with MONTHLY bars — candles a month wide under a daily EMA. */
    const wanted = rangeCovering(firstDay || "2000-01-01", Date.now() + 40 * 86_400_000);
    const range = wanted === "max" ? "10y" : wanted;
    apiFetch(`/api/market?index=${key}&range=${range}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        const bars = (d.history || []).filter((b) => b && b.date && isFinite(b.close));
        setState({ bars, loading: false,
                   error: bars.length ? null : d.error || "No index history came back." });
      })
      .catch((e) => alive && setState({ bars: [], loading: false, error: e.message }));
    return () => { alive = false; };
  }, [index, firstDay]);
  return state;
}

export default function IndexTradesChart({ trades = [], index, indexLabel = "the index", height = 380 }) {
  const box = useRef(null);
  const api = useRef(null);                        // { chart, candles, markers }
  const byDay = useRef(new Map());
  const [libErr, setLibErr] = useState("");
  const [hover, setHover] = useState(null);

  const [show, setShow] = useState({ first: true, pyramid: true, partial: true, full: true });
  const [gl, setGl] = useState(true);
  const [cap, setCap] = useState("all");
  const [symbol, setSymbol] = useState("");
  const [range, setRange] = useState("3m");
  const [tick, setTick] = useState(0);         // bumped once the chart exists

  const capOf = useMarketCap(hasMarketCaps());
  const events = useMemo(() => tradeEvents(trades), [trades]);
  const firstDay = events[0]?.date || "";
  const { bars, loading, error } = useIndexCandles(index, firstDay);
  const dates = useMemo(() => bars.map((b) => b.date), [bars]);
  const symbols = useMemo(() => [...new Set(events.map((e) => e.symbol))].sort(), [events]);

  /* Market cap by the list in force on the ENTRY date (CLAUDE.md), and a sell
     takes its position's class — the same trade cannot change size mid-way. */
  const shown = useMemo(() => {
    const q = symbol.trim().toUpperCase();
    return events.filter((e) => show[e.kind]
      && (!q || e.symbol.includes(q))
      && (cap === "all" || capOf(e.trade.symbol, e.trade.entry_date) === cap));
  }, [events, show, symbol, cap, capOf]);

  /* The chart: built once per index series. */
  useEffect(() => {
    if (!box.current || !bars.length) return;
    let chart = null, dead = false;
    (async () => {
      let mod;
      try { mod = await lib(); }
      catch { if (!dead) setLibErr("The chart library did not load."); return; }
      if (dead || !box.current) return;
      const { createChart, CandlestickSeries, LineSeries, createSeriesMarkers } = mod;
      const ink3 = CSS("--ink3", "#7C8B87");
      const grid = CSS("--grid", "#CFD8D4"), rule = CSS("--rule", "#DCE3E0");
      const long = CSS("--long", "#0F7A63"), short = CSS("--short", "#A83E27");
      const card = CSS("--card", "#FBFCFB"), brass = CSS("--brass", "#B8862F");

      chart = createChart(box.current, {
        height,
        layout: { background: { color: card }, textColor: ink3, fontSize: 11, attributionLogo: false },
        grid: { vertLines: { color: rule }, horzLines: { color: rule } },
        /* Headroom for the stack above a busy day — an exit arrow and its G/L
           per sale, several sales deep — which ran off the top at 0.1. */
        rightPriceScale: { borderColor: grid, scaleMargins: { top: 0.24, bottom: 0.08 } },
        timeScale: { borderColor: grid },
        crosshair: { mode: 0 },
        /* Zoom and pan stay at the library's defaults — wheel or pinch to
           zoom, drag to pan. TradeChart turns both off because twenty-four
           thumbnails must stay comparable; this is one chart across the whole
           book and exploring it is the point. The range buttons set the
           window, and zoom and pan explore from there. */
      });
      const candles = chart.addSeries(CandlestickSeries, {
        upColor: long, downColor: short, borderUpColor: long, borderDownColor: short,
        wickUpColor: long, wickDownColor: short, priceLineVisible: false,
      });
      candles.setData(bars.map((b) => ({ time: b.date,
        open: b.open ?? b.close, high: b.high ?? b.close, low: b.low ?? b.close, close: b.close })));

      const closes = bars.map((b) => b.close);
      /* The fast line is DASHED and the slow one solid — the stroke, not the
         colour, is what tells them apart, so the pair still reads to anyone
         who cannot separate brass from green. */
      const line = (vals, color, lineStyle) => {
        const s = chart.addSeries(LineSeries, { color, lineWidth: 1.5, priceLineVisible: false,
          lastValueVisible: false, crosshairMarkerVisible: false,
          ...(lineStyle != null ? { lineStyle } : {}) });
        s.setData(vals.map((v, i) => (v == null ? null : { time: bars[i].date, value: v })).filter(Boolean));
      };
      line(emaSeries(closes, 9), brass, 2);       // 2 = LineStyle.Dashed
      line(smaSeries(closes, 20), long);

      const markers = createSeriesMarkers(candles, []);
      api.current = { chart, candles, markers };

      chart.subscribeCrosshairMove((param) => {
        const k = param?.time ? timeKey(param.time) : "";
        const evs = k ? byDay.current.get(k) : null;
        setHover(evs?.length ? { day: k, evs } : null);
      });

      const ro = new ResizeObserver(() => box.current && chart.applyOptions({ width: box.current.clientWidth }));
      ro.observe(box.current);
      chart.__ro = ro;
      chart.applyOptions({ width: box.current.clientWidth });
      setTick((n) => n + 1);                       // markers and range, now there is a chart
    })();
    return () => {
      dead = true;
      api.current = null;
      if (chart) { chart.__ro?.disconnect(); chart.remove(); }
    };
  }, [bars, height]);


  /* Markers follow the filters without rebuilding the chart. */
  useEffect(() => {
    const a = api.current;
    const map = new Map();
    const out = [];
    const long = CSS("--long", "#0F7A63"), short = CSS("--short", "#A83E27");
    const brass = CSS("--brass", "#B8862F");
    for (const e of shown) {
      const t = snapToSession(dates, e.date);
      if (!t) continue;
      if (!map.has(t)) map.set(t, []);
      map.get(t).push(e);
      if (e.kind === "first" || e.kind === "pyramid") {
        out.push({ time: t, position: "belowBar", shape: "arrowUp",
                   color: e.kind === "pyramid" ? brass : long });
      } else {
        out.push({ time: t, position: "aboveBar", shape: "arrowDown",
                   color: e.kind === "full" ? short : short + "88" });
        if (gl) {
          const g = gainOrLoss(e);
          out.push({ time: t, position: "aboveBar", shape: "circle", size: 0.6,
                     color: g === "G" ? long : short, text: g });
        }
      }
    }
    byDay.current = map;
    if (a) a.markers.setMarkers(out);
  }, [shown, dates, gl, tick]);

  /* The window the range buttons ask for. */
  useEffect(() => {
    const a = api.current;
    if (!a || !dates.length) return;
    const last = dates.at(-1);
    const from = rangeStart(last, range, firstDay) || dates[0];
    a.chart.timeScale().setVisibleRange({ from: from < dates[0] ? dates[0] : from, to: last });
  }, [range, dates, firstDay, tick]);

  const price = (v) => `${currencySign(activeRegion())}${new Intl.NumberFormat(
    regionInfo(activeRegion()).locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}`;

  return (
    <div className={`${P}-wrap`}>
      <div className={`${P}-controls`}>
        <div className={`${P}-kinds`}>
          {KINDS.map((k) => (
            <label key={k.id} title={k.hint} className={`${P}-kind`}>
              <input type="checkbox" checked={show[k.id]}
                     onChange={() => setShow((s) => ({ ...s, [k.id]: !s[k.id] }))} />
              <i className={`${P}-sw ${P}-sw-${k.id}`} />{k.label}
              {k.hint && <span className={`${P}-q`}>?</span>}
            </label>
          ))}
          <label className={`${P}-kind`}
                 title="A G or L above each sale, for that sale's realised result.">
            <input type="checkbox" checked={gl} onChange={() => setGl((v) => !v)} />G / L
          </label>
        </div>
        <div className={`${P}-filters`}>
          {hasMarketCaps() && (
            <select className="in" value={cap} onChange={(e) => setCap(e.target.value)}
                    title="Market cap as it stood on the day each position was bought.">
              <option value="all">All sizes</option>
              {CAP_ORDER.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <input className="in" list={`${P}-syms`} placeholder="Symbol" value={symbol}
                 onChange={(e) => setSymbol(e.target.value)} />
          <datalist id={`${P}-syms`}>
            {symbols.map((s) => <option key={s} value={s} />)}
          </datalist>
          <div className="seg">
            {CHART_RANGES.map((r) => (
              <button key={r.id} data-on={range === r.id ? 1 : 0} onClick={() => setRange(r.id)}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`${P}-legend`}>
        <span><i className={`${P}-ln ${P}-ema`} />9 EMA</span>
        <span><i className={`${P}-ln ${P}-sma`} />20 SMA</span>
        <span className={`${P}-dim`}>on {indexLabel}</span>
      </div>

      <div className={`${P}-plot`}>
        <div ref={box} className={`${P}-box`} style={{ height }} />
        {(error || libErr) ? (
          <div className={`${P}-msg`}>
            The {indexLabel} chart could not load{error ? ` — ${error}` : ""}. The deployment view is unaffected.
          </div>
        ) : loading && !bars.length ? (
          <div className={`${P}-msg`}>Loading {indexLabel}…</div>
        ) : null}
      </div>

      <div className={`${P}-read`}>
        {hover ? (
          <>
            <b>{dmy(hover.day)}</b>
            {hover.evs.map((e, i) => (
              <span key={i} className={`${P}-ev`}>
                <i className={`${P}-sw ${P}-sw-${e.kind}`} />
                <b>{e.symbol}</b> {KIND_LABEL[e.kind].toLowerCase()} · {fmtQty(e.qty)} @ {price(e.price)}
                {(e.kind === "partial" || e.kind === "full") && isFinite(e.pnl) && (
                  <> · <span className={e.pnl >= 0 ? "pos" : "neg"}><Money v={e.pnl} /></span></>
                )}
              </span>
            ))}
          </>
        ) : (
          <span className={`${P}-dim`}>
            {shown.length} of {events.length} moments shown · hover a marked day for its trades.
          </span>
        )}
      </div>

      <style jsx global>{`
        .${P}-wrap { padding: 4px 10px 0; }
        .${P}-controls { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: center;
          justify-content: space-between; margin-bottom: 8px; }
        .${P}-kinds { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 11.5px; color: var(--ink2); }
        .${P}-kind { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
        .${P}-kind input { margin: 0; }
        .${P}-q { font-size: 10px; color: var(--ink3); border: 1px solid var(--rule);
          border-radius: 50%; width: 13px; height: 13px; display: inline-grid; place-items: center; cursor: help; }
        .${P}-filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
        .${P}-filters .in { width: auto; padding: 5px 7px; font-size: 12px; }
        .${P}-filters input.in { width: 120px; }
        .${P}-sw { width: 0; height: 0; display: inline-block; border-left: 4px solid transparent;
          border-right: 4px solid transparent; }
        .${P}-sw-first { border-bottom: 7px solid var(--long); }
        .${P}-sw-pyramid { border-bottom: 7px solid var(--brass); }
        .${P}-sw-partial { border-top: 7px solid color-mix(in srgb, var(--short) 55%, transparent); }
        .${P}-sw-full { border-top: 7px solid var(--short); }
        .${P}-legend { display: flex; gap: 14px; font-size: 11px; color: var(--ink2); margin-bottom: 6px; }
        .${P}-legend span { display: inline-flex; align-items: center; gap: 5px; }
        .${P}-ln { width: 16px; height: 0; display: inline-block; border-top: 2px solid; }
        .${P}-ema { border-top-style: dashed; border-color: var(--brass); }
        .${P}-sma { border-color: var(--long); }
        .${P}-dim { color: var(--ink3); }
        .${P}-plot { position: relative; }
        .${P}-box { width: 100%; border: 1px solid var(--rule); border-radius: 2px;
          overflow: hidden; background: var(--card); }
        .${P}-msg { position: absolute; inset: 0; display: grid; place-items: center; padding: 0 20px;
          font-size: 12px; color: var(--ink3); text-align: center; background: var(--card); }
        .${P}-read { display: flex; flex-wrap: wrap; gap: 6px 24px; align-items: baseline;
          font-size: 11.5px; color: var(--ink2); padding: 10px 2px 8px; min-height: 34px;
          font-variant-numeric: tabular-nums; }
        .${P}-read b { font-weight: 500; color: var(--ink); }
        .${P}-ev { display: inline-flex; align-items: baseline; gap: 5px; }
      `}</style>
    </div>
  );
}
