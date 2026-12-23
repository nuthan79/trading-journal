"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useIndexStrip } from "@/lib/indexStrip";
import { marketRule, GAUGE_END } from "@/lib/marketRule";
import { deploymentSeries } from "@/lib/deployment";

/**
 * Your market rule, at the top of the Dashboard, for those who asked for it.
 *
 * It reads the same copy of the index as the ticker above it, so the two
 * cannot disagree. Nothing at all shows until there is a number to show.
 */
const RINGS = [[168, 3.8], [150, 3.1], [132, 2.4]], DOTS = 46;
const signed = (v, dp = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(dp)}%`;
/* A line typed as 2 reads "+2%", one typed as 1.75 reads "+1.75%". */
const asTyped = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;

export default function MarketGauge({ profile, book, all = [], capital = 0, flows = [] }) {
  const data = useIndexStrip(book);
  const rule = marketRule({ profile, book, items: data?.items });
  const inMarket = useMemo(() => (rule && capital > 0
    ? deploymentSeries(all, { openingCapital: capital, flows })?.current?.pct : null),
    [Boolean(rule), all, capital, flows]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* The needle swings up from the low end on arrival, then from where it was. */
  const [at, setAt] = useState(-GAUGE_END);
  const pos = useRef(-GAUGE_END);
  const to = rule?.needle;
  useEffect(() => {
    if (to == null) return undefined;
    const put = (v) => { pos.current = v; setAt(v); };
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { put(to); return undefined; }
    let raf = 0, speed = 0;
    const step = () => {
      speed = (speed + (to - pos.current) * 0.05) * 0.8;
      const next = pos.current + speed;
      if (Math.abs(to - next) + Math.abs(speed) <= 0.004) { put(to); return; }
      put(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);

  if (!rule) return null;

  const shown = Math.max(-GAUGE_END, Math.min(GAUGE_END, at));
  const f = (shown + GAUGE_END) / (2 * GAUGE_END);
  const tone = (x) => (x >= rule.line - 1e-9 ? "var(--long)" : x >= 0 ? "var(--brass)" : "var(--short)");

  return (
    <div className="sec">
      <section className="card mg" aria-label="Your market rule">
        <svg viewBox="0 0 400 232" role="img"
             aria-label={`${rule.name} is ${signed(rule.vs)} from its 20 SMA, on a scale of −3% to +3%`}>
          {RINGS.map(([r, size]) => Array.from({ length: DOTS + 1 }, (_, i) => {
            const t = i / DOTS, a = Math.PI * (1 - t);
            return <circle key={`${r}-${i}`} cx={(200 + r * Math.cos(a)).toFixed(2)} cy={(200 - r * Math.sin(a)).toFixed(2)} r={size}
                           fill={tone(t * 2 * GAUGE_END - GAUGE_END)} opacity={t <= f + 1e-9 ? 1 : 0.28} />;
          }))}
          <g transform={`rotate(${f * 180 - 90} 200 200)`}><path d="M200 78L205 200H195Z" fill="var(--ink)" /></g>
          <circle cx="200" cy="200" r="8" fill="var(--ink)" />
          <text x="28" y="226">−3%</text><text x="372" y="226" textAnchor="end">+3%</text>
        </svg>
        <div className="mg-says">
          <h2>{rule.press ? "Press hard. MTF is allowed." : "Trade light. No MTF."}</h2>
          <p>
            {rule.name} is <b className="mg-m">{signed(rule.vs)}</b> from its 20 SMA.{" "}
            <span>Your line is {asTyped(rule.line)}, {rule.press ? (rule.gap < 0.005 ? "and it is on it" : `passed by ${rule.gap.toFixed(2)}%`) : `${rule.gap.toFixed(2)}% away`}.</span>
          </p>
          {Number.isFinite(inMarket) && <p className="mg-q">{inMarket.toFixed(0)}% of your capital is in the market.</p>}
        </div>
      </section>
      <style jsx global>{`
        .card.mg { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 40px; padding: 18px 20px; }
        .mg svg { flex: 0 1 270px; min-width: 200px; display: block; }
        .mg svg text { font-size: 14px; fill: var(--ink2); }
        .mg-says { flex: 1 1 260px; min-width: 0; }
        .mg-says h2 { font-size: 32px; line-height: 1.15; font-weight: 600; margin: 0; }
        .mg-says p { font-size: 16px; line-height: 1.5; margin: 6px 0 0; }
        .mg-says p span, .mg-says .mg-q { color: var(--ink2); }
        .mg-says .mg-q { font-size: 14px; margin-top: 4px; }
        .mg-m { font-family: 'Spline Sans Mono', ui-monospace, monospace; font-variant-numeric: tabular-nums; }
        @media (max-width: 600px) { .mg-says h2 { font-size: 25px; } }
      `}</style>
    </div>
  );
}
