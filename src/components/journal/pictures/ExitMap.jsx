"use client";

import { useMemo, useRef, useState } from "react";
import Money from "@/components/Money";
import { tradePoints, axisRange, ticks, placeLabels, inUnit, clamp, newestFirst } from "@/lib/pictures";
import { useWidth, Fact } from "./parts";
import TradeFrame, { useUnit, TradesFoot, allOpen, OpenOnly } from "./TradeFrame";

/**
 * Where each trade got to against where it was sold. The diagonal is the best
 * close; the distance below it is what was given back.
 *
 * MADE FOR A WHOLE BOOK. Past forty trades the dots are small and see-through
 * and only the one in hand has a name and a drop line. All of them are one tab
 * stop, with the arrows moving between them: twelve hundred stops would trap
 * anybody on a keyboard.
 */
const CROWD = 40, REACH = 18;
const UP = { pct: 5, r: 0.5 };
const WAS_UP = { pct: "Was up 5% or more, ended down", r: "Was up half an R or more, ended down" };

export default function ExitMap({ rows, onOpen, onMeasured }) {
  const [box, W] = useWidth();
  const [unit, setUnit, canR] = useUnit(rows);
  const counts = useMemo(() => tradePoints(rows, unit), [rows, unit]);
  const pts = useMemo(() => [...counts.points].sort((a, b) => a.best - b.best), [counts]);
  const [sel, setSel] = useState(null);
  const [hot, setHot] = useState(null);
  const svg = useRef(null);
  const chosen = pts.find((p) => p.id === sel) || [...pts].sort(newestFirst)[0];
  const crowd = pts.length > CROWD;

  const H = W < 520 ? 420 : 480, left = 54, right = 20, top = 24, bottom = 46;
  const g = useMemo(() => {
    if (!W || !pts.length) return null;
    const least = unit === "r" ? 1 : 5;
    const b = axisRange(pts.map((p) => p.best), { max: least });
    const e = axisRange(pts.map((p) => p.exit), { min: -least });
    const hi = b.hi * 1.04, xlo = b.lo, ylo = e.lo * 1.04;
    const x = (v) => left + 10 + ((clamp(v, xlo, hi) - xlo) / (hi - xlo)) * (W - left - right - 10);
    const y = (v) => top + ((hi - clamp(v, ylo, hi)) / (hi - ylo)) * (H - top - bottom);
    const dots = pts.map((p) => ({ p, x: x(p.best), y: y(p.exit),
      parked: p.best > hi || p.best < xlo || p.exit > hi || p.exit < ylo }));
    return { x, y, hi, xlo, ylo, dots, byId: new Map(dots.map((d) => [d.p.id, d])),
             xt: ticks(xlo, hi, W < 520 ? 3 : 6), yt: ticks(ylo, hi, 6) };
  }, [W, H, pts, unit]);

  const names = useMemo(() => {
    if (!g) return new Map();
    const far = g.dots.filter((d) => d.parked).sort((a, b) => Math.abs(b.p.best) - Math.abs(a.p.best));
    const list = (crowd ? far : [...far, ...g.dots.filter((d) => !d.parked)]).map((d) => ({
      id: d.p.id, x: d.x, y: d.y, r: crowd ? 4 : 7,
      text: d.parked ? `${d.p.symbol} ${inUnit(d.p.best, unit, unit === "r" ? 1 : 0)}` : d.p.symbol,
    }));
    const on = [hot, chosen?.id].map((id) => g.byId.get(id)).filter(Boolean)
      .map((d) => ({ id: d.p.id, x: d.x, y: d.y, r: 10, must: true,
                     text: d.parked ? `${d.p.symbol} ${inUnit(d.p.best, unit)}` : d.p.symbol }));
    const ids = new Set(on.map((o) => o.id));
    const all = [...on.filter((o, i) => on.findIndex((q) => q.id === o.id) === i), ...list.filter((l) => !ids.has(l.id))];
    const at = placeLabels(all, { width: W, height: H - bottom + 8, left, top: 0,
      blocked: [{ x0: W - right - 10 - WAS_UP[unit].length * 7.5, x1: W, y0: g.y(g.ylo) - 26, y1: g.y(g.ylo) - 4 }] });
    return new Map(all.filter((a) => at.has(a.id)).map((a) => [a.id, { ...at.get(a.id), text: a.text }]));
  }, [g, crowd, hot, chosen?.id, unit, W, H]);

  /* Drawn once a set of trades, not on every move of the pointer. */
  const cloud = useMemo(() => g && g.dots.map(({ p, x, y }) => (
    <g key={p.id}>
      {!crowd && <line x1={x} x2={x} y1={g.y(p.best)} y2={y} strokeWidth="2" opacity=".28"
                       stroke={p.exit < 0 ? "var(--short)" : "var(--long)"} />}
      <circle cx={x} cy={y} r={crowd ? 3.5 : 7} fill={p.exit < 0 ? "var(--short)" : "var(--long)"}
              fillOpacity={crowd ? 0.38 : 1} stroke={crowd ? "none" : "var(--card)"} strokeWidth="2" />
    </g>
  )), [g, crowd]);

  const nearest = (e) => {
    const r = svg.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
    let best = null, d2 = REACH * REACH;
    for (const d of g.dots) {
      const q = (d.x - px) ** 2 + (d.y - py) ** 2;
      if (q < d2) { d2 = q; best = d; }
    }
    return best?.p.id ?? null;
  };
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (step) {
      e.preventDefault();
      const i = pts.findIndex((p) => p.id === chosen?.id);
      setHot(null);
      setSel(pts[clamp(i + step, 0, pts.length - 1)].id);
    } else if ((e.key === "Enter") && chosen) onOpen?.(chosen.id);
  };

  const parked = g ? g.dots.filter((d) => d.parked).length : 0;
  const lit = g ? [...new Set([chosen?.id, hot])].map((id) => g.byId.get(id)).filter(Boolean) : [];

  return (
    <TradeFrame heading="How much did you leave behind?" unit={unit} setUnit={setUnit} canR={canR}
                sub="Dots on the green line were sold at their best price. The further a dot falls below it, the more you gave back.">
      <div ref={box}>
        {allOpen(rows) ? <OpenOnly /> : g ? (
          <svg ref={svg} viewBox={`0 0 ${W} ${H}`} style={{ height: H, cursor: hot ? "pointer" : "default" }}
               className="pic-map" role="slider" tabIndex={0}
               aria-label="Best point against exit, one dot a trade. The arrow keys move between trades, Enter opens one."
               aria-valuemin={1} aria-valuemax={pts.length} aria-valuenow={pts.findIndex((p) => p.id === chosen.id) + 1}
               aria-valuetext={`${chosen.symbol}: best ${inUnit(chosen.best, unit)}, got out at ${inUnit(chosen.exit, unit)}`}
               onKeyDown={onKey}
               onPointerMove={(e) => { const id = nearest(e); if (id !== hot) setHot(id); }}
               onPointerLeave={() => setHot(null)}
               onClick={(e) => { const id = nearest(e); if (id) setSel(id); }}>
            <rect x={g.x(UP[unit])} y={g.y(0)} width={Math.max(0, W - right - g.x(UP[unit]))} height={g.y(g.ylo) - g.y(0)}
                  style={{ fill: "color-mix(in srgb, var(--short) 12%, var(--card))" }} />
            {g.yt.map((v) => (
              <g key={v}>
                <line x1={left} x2={W} y1={g.y(v)} y2={g.y(v)} stroke={v ? "var(--rule)" : "var(--ink)"} />
                <text x={left - 8} y={g.y(v) + 4} textAnchor="end">{v ? inUnit(v, unit, Number.isInteger(v) ? 0 : 1) : "0"}</text>
              </g>
            ))}
            {g.xt.filter((v) => v !== 0 || g.xlo < 0).map((v) => (
              <text key={v} x={g.x(v)} y={H - 26} textAnchor="middle">{v ? inUnit(v, unit, Number.isInteger(v) ? 0 : 1) : "0"}</text>
            ))}
            <text className="pic-name" x={left} y={H - 5}>Best point it reached →</text>
            <text className="pic-name" x={left + 6} y={14}>↑ Where you got out</text>
            <line x1={g.x(Math.max(g.xlo, g.ylo))} y1={g.y(Math.max(g.xlo, g.ylo))} x2={g.x(g.hi)} y2={g.y(g.hi)}
                  stroke="var(--long)" strokeWidth="2" />
            <text className="pic-name pic-halo" x={g.x(g.hi * 0.5) - 14} y={g.y(g.hi * 0.5) - 12} textAnchor="end"
                  style={{ fill: "var(--long)" }}>Sold at the very top</text>
            <text className="pic-halo" x={W - right - 6} y={g.y(g.ylo) - 10} textAnchor="end"
                  style={{ fontWeight: 600, fill: "var(--short)" }}>{WAS_UP[unit]}</text>
            {cloud}
            {lit.map(({ p, x, y }) => (
              <g key={p.id}>
                <line x1={x} x2={x} y1={g.y(p.best)} y2={y} strokeWidth="5" opacity=".6"
                      stroke={p.exit < 0 ? "var(--short)" : "var(--long)"} />
                <circle className="pic-ring" cx={x} cy={y} r="10" strokeWidth="2" stroke="var(--card)"
                        fill={p.exit < 0 ? "var(--short)" : "var(--long)"} />
              </g>
            ))}
            {[...names].map(([id, n]) => (
              <text key={id} className="pic-name pic-halo" x={n.x} y={n.y} textAnchor={n.anchor}>{n.text}</text>
            ))}
          </svg>
        ) : W > 0 && <p className="pic-q">Nothing here has been measured yet.</p>}
      </div>
      {g && chosen && (
        <div className="pic-bar" aria-live="polite">
          <b>{chosen.symbol}</b>
          <Fact k="Best" tone={chosen.best < 0 ? "neg" : ""}>{inUnit(chosen.best, unit)}</Fact>
          <Fact k="Got out at" tone={chosen.exit < 0 ? "neg" : "pos"}>{inUnit(chosen.exit, unit)}</Fact>
          <span><span className="pic-q">Gave back</span>{" "}
            <span className={`pic-big ${chosen.gave > 0 ? "neg" : ""}`}>{inUnit(chosen.gave, unit).replace("+", "")}</span></span>
          {Number.isFinite(chosen.pnl) && <Fact k="P&L" tone={chosen.pnl < 0 ? "neg" : "pos"}><Money v={chosen.pnl} /></Fact>}
          <button type="button" className="pic-link" onClick={() => onOpen?.(chosen.id)}>Open this trade</button>
        </div>
      )}
      <TradesFoot rows={rows} unit={unit} onMeasured={onMeasured}
                  counts={{ ...counts, shown: pts.length }}
                  note={parked ? ` ${parked} past the end of the scale, set at its edge.` : ""} />
      <style jsx global>{`
        .pic-map:focus { outline: none; }
        .pic-map:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
      `}</style>
    </TradeFrame>
  );
}
