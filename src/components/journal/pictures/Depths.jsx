"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { money, rfmt } from "@/lib/format";
import { holdingMarks, holdingsShown, holdingsLine, placeLabels, axisRange, ticks } from "@/lib/pictures";
import { useWidth, calm, press } from "./parts";
import HoldingBar from "./HoldingBar";

/**
 * Every holding by how long it has been held and how many R it is up or down.
 * The surface is the entry and the shelf is −1R, so depth reads as loss with
 * no legend.
 *
 * Time is on a log scale because holdings bunch: a week and a month matter as
 * much as one year and two. Depth is eased for the same reason, so the shelf
 * keeps its room when one holding is far below it.
 */
const MARKS = [[1, "1 day"], [7, "1 week"], [30, "1 month"], [91, "3 months"], [182, "6 months"],
  [365, "1 year"], [730, "2 years"], [1826, "5 years"], [3652, "10 years"]];
const mix = (a, pct, b) => `color-mix(in srgb, var(--${a}) ${pct}%, var(--${b}))`;

const Caption = ({ at, children }) => (
  <text className="pic-name" x={at.end === "start" ? at.x0 : at.x1} y={at.y} textAnchor={at.end}>{children}</text>
);

export default function Depths({ rows }) {
  const [box, W] = useWidth();
  const picture = useMemo(() => holdingsShown(holdingMarks(rows), "depths"), [rows]);
  const { shown } = picture;
  const [sel, setSel] = useState(null);
  const biggest = useMemo(() => [...shown].sort((a, b) => Math.abs(b.unrealised) - Math.abs(a.unrealised)), [shown]);
  const chosen = shown.find((m) => m.symbol === sel) || biggest[0];

  /* Up at the surface for one frame, then let go. */
  const [afloat, setAfloat] = useState(false);
  const raf = useRef(0);
  const sink = useCallback(() => {
    cancelAnimationFrame(raf.current);
    if (calm()) return;
    setAfloat(true);
    raf.current = requestAnimationFrame(() => {
      raf.current = requestAnimationFrame(() => setAfloat(false));
    });
  }, []);
  const ready = W > 0;
  useEffect(() => { if (ready) sink(); return () => cancelAnimationFrame(raf.current); }, [ready, sink]);

  const narrow = W < 620;
  const H = narrow ? 500 : 580;
  const left = 48, sf = 130, floor = H - 24;

  const draw = useMemo(() => {
    if (!W || !shown.length) return null;
    const { lo, hi } = axisRange(shown.map((m) => m.atR), { min: -3, max: 2 });
    const deep = -lo * 1.04, high = hi * 1.04;
    const y = (r) => (r >= 0 ? sf - (Math.min(r, high) / high) * 98
      : sf + (Math.min(-r, deep) / deep) ** 0.72 * (floor - sf - 30));

    const days = shown.map((m) => Math.max(1, m.days));
    let d0 = Math.log(Math.min(...days)), d1 = Math.log(Math.max(...days));
    if (d1 - d0 < 0.7) { const c = (d0 + d1) / 2; d0 = c - 0.5; d1 = c + 0.5; }
    const x0 = left + 34, x1 = W - 40;
    const x = (d) => x0 + ((Math.log(Math.max(1, d)) - d0) / (d1 - d0)) * (x1 - x0);

    const most = Math.max(...shown.map((m) => Math.abs(m.unrealised)), 1);
    const big = narrow ? 16 : 22;
    const pts = biggest.map((m) => {
      const past = m.atR < -deep || m.atR > high;
      return {
        id: m.symbol, m, x: x(m.days), y: y(m.atR),
        r: 4 + big * Math.sqrt(Math.abs(m.unrealised) / most),
        text: past ? `${m.symbol} ${rfmt(m.atR)}` : m.symbol,
        must: m.symbol === chosen?.symbol || past,
      };
    });
    /* The two fixed captions keep to their usual end unless a bubble is
       there, and no name is written across the water line. */
    const caption = (base, ends) => ends
      .map((end) => ({ end, y: base, x0: end === "start" ? left + 8 : W - 86, x1: end === "start" ? left + 86 : W - 8,
                       y0: base - 14, y1: base + 4 }))
      .sort((a, b) => Number(taken(a)) - Number(taken(b)))[0];
    const taken = (b) => pts.some((p) => p.x + p.r > b.x0 && p.x - p.r < b.x1 && p.y + p.r > b.y0 && p.y - p.r < b.y1);
    const entry = caption(sf - 10, ["start", "end"]), shelf = caption(y(-1) - 7, ["end", "start"]);
    const names = placeLabels(pts, { width: W, height: floor, left, top: 2,
      blocked: [entry, shelf, { x0: left, x1: W, y0: sf - 4, y1: sf + 5 }] });

    let from = -Infinity;
    const times = MARKS.filter(([d]) => {
      const at = x(d);
      if (at < left + 20 || at > W - 24 || at - from < 78) return false;
      from = at;
      return true;
    });
    let last = y(-1);
    const depths = ticks(-deep, 0, 8).filter((v) => v < -1 && Number.isInteger(v)).sort((a, b) => b - a)
      .filter((v) => { const at = y(v); if (at - last < 18) return false; last = at; return true; });
    return { y, x, pts, names, times, depths, entry, shelf };
  }, [W, shown, biggest, narrow, H, left, floor, chosen?.symbol]);

  const swell = W > left
    ? `M${left} ${sf}${"q10 -5 20 0t20 0".repeat(Math.ceil((W - left) / 40))}` : "";

  return (
    <>
      <div className="pic-head">
        <div>
          <h2>How deep, and for how long</h2>
          <p className="pic-q">The surface is your entry. The shelf is your stop. Bubble size is the gain or loss in money.</p>
        </div>
        {shown.length > 0 && <button type="button" className="pic-btn" onClick={sink}>Watch them sink</button>}
      </div>
      <div ref={box}>
        {draw && (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="group"
               aria-label="Every holding by days held and R">
            <defs>
              <linearGradient id="pic-sea" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" style={{ stopColor: mix("long", 46, "card") }} />
                <stop offset=".3" style={{ stopColor: mix("long", 62, "ink2") }} />
                <stop offset="1" style={{ stopColor: mix("long", 16, "ink") }} />
              </linearGradient>
              <clipPath id="pic-swell"><rect x={left} y="0" width={W - left} height={floor} /></clipPath>
            </defs>
            <rect x={left} y={sf} width={W - left} height={floor - sf} fill="url(#pic-sea)" />
            <path d={swell} fill="none" stroke="var(--long)" strokeWidth="2" clipPath="url(#pic-swell)" />
            <Caption at={draw.entry}>Your entry</Caption>
            {draw.depths.map((v) => (
              <g key={v}>
                <line x1={left} x2={W} y1={draw.y(v)} y2={draw.y(v)} stroke="var(--card)" strokeOpacity=".13" />
                <text x={left - 8} y={draw.y(v) + 4} textAnchor="end">−{Math.abs(v)}R</text>
              </g>
            ))}
            <text x={left - 8} y={draw.y(-1) + 4} textAnchor="end">−1R</text>
            <line x1={left} x2={W} y1={draw.y(-1)} y2={draw.y(-1)} strokeWidth="2" strokeDasharray="7 5"
                  style={{ stroke: mix("short", 18, "card") }} />
            <Caption at={draw.shelf}>Your stop</Caption>
            {draw.times.map(([d, name]) => (
              <text key={d} x={draw.x(d)} y={H - 4} textAnchor="middle">{name}</text>
            ))}
            {draw.pts.map((p, i) => {
              const up = p.m.atR > 0, on = p.id === chosen?.symbol, at = draw.names.get(p.id);
              return (
                <g key={p.id} className="pic-hit pic-fish"
                   style={{ transform: `translate(${p.x}px, ${afloat ? sf : p.y}px)`,
                            transition: afloat ? "none" : undefined,
                            transitionDelay: afloat ? undefined : `${Math.min(i, 24) * 50}ms` }}
                   {...press(`${p.id}, ${rfmt(p.m.atR)}, ${money(p.m.unrealised)}, held ${p.m.days} days`,
                             () => setSel(p.id), on)}>
                  <title>{`${p.id} · ${rfmt(p.m.atR)} · ${money(p.m.unrealised)} · ${p.m.days} days`}</title>
                  <g className="pic-bob" style={{ animationDelay: `-${i * 0.7}s` }}>
                    <circle r={Math.max(p.r, 14)} fill="transparent" />
                    <circle className="pic-ring" r={p.r} fillOpacity=".92" strokeWidth={on ? 3 : 1}
                            style={{ fill: up ? "var(--long)" : mix("short", 66, "card"),
                                     stroke: on ? (up ? "var(--ink)" : "var(--card)") : up ? "var(--card)" : "var(--ink)" }} />
                    <circle cx={-p.r * 0.3} cy={-p.r * 0.35} r={p.r * 0.2} fill="var(--card)" fillOpacity=".45" />
                    {at && (
                      <text x={at.x - p.x} y={at.y - p.y} textAnchor={at.anchor} pointerEvents="none"
                            style={{ fontWeight: 600, fill: at.y > sf + 8 ? "var(--card)" : "var(--ink)" }}>{p.text}</text>
                    )}
                  </g>
                </g>
              );
            })}
          </svg>
        )}
      </div>
      {chosen && <HoldingBar m={chosen} />}
      {!shown.length && <p className="pic-q">None of these can be placed. It takes a price, a stop and a real entry date.</p>}
      <p className="pic-foot">{holdingsLine(picture)}</p>
      <style jsx global>{`
        .pic-fish { transition: transform 1.5s cubic-bezier(0.3, 0.05, 0.2, 1); }
        .pic-bob { animation: pic-bob 5s ease-in-out infinite alternate; }
        @keyframes pic-bob { from { transform: translateY(-2px); } to { transform: translateY(3px); } }
      `}</style>
    </>
  );
}
