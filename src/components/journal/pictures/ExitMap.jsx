"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { exitMap, MAP, hangOf, shareKept, keptOverall, logTicks, bestBins, placeLabels, inUnit, clamp } from "@/lib/pictures";
import { useWidth, calm } from "./parts";
import TradeFrame, { useUnit, TradesFoot, allOpen, OpenOnly } from "./TradeFrame";

/**
 * A flat ceiling, and every trade hanging from it. The ceiling is the best
 * point each one reached; how far it hangs is the share it gave back, so a
 * trade that kept half hangs halfway whatever its size.
 *
 * MADE FOR A WHOLE BOOK. The threads fade and the dots shrink as the number on
 * screen grows. All of them are one tab stop, with the arrows moving between
 * them: twelve hundred stops would trap anybody on a keyboard.
 */
const H = 400, TOP = 34, ZERO = 270, BOT = 364, LEFT = 52, RIGHT = 14, IN = 16;
const REACH = 22, GAP = 70;                          // GAP: the least between the handles, of 1000
const ease = (p) => 1 - (1 - p) ** 3;
const yOf = (at) => (at <= 1 ? TOP + at * (ZERO - TOP) : ZERO + (at - 1) * (BOT - ZERO));

export default function ExitMap({ rows, onOpen, onMeasured }) {
  const [box, W] = useWidth();
  const [unit, setUnit, canR] = useUnit(rows);
  const counts = useMemo(() => exitMap(rows, unit), [rows, unit]);
  const pts = useMemo(() => [...counts.points].sort((a, b) => a.best - b.best), [counts]);
  const { floor, band, steps } = MAP[unit];
  /* The far end of the scale is the furthest any of these got. */
  const most = Math.max(floor * 4, ...pts.map((p) => p.best));

  /* An end left null is the end of the scale, so it stays there when the tab
     above changes which trades these are. */
  const [range, setRange] = useState([null, null]);
  const lo = clamp(range[0] ?? floor, floor, most / 1.2), hi = Math.max(lo * 1.1, Math.min(range[1] ?? most, most));

  /* What is drawn: the range on its way to where it was sent, and how far the
     trades have dropped. */
  const [view, setView] = useState(null);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const run = (ms, frame) => {
    cancelAnimationFrame(raf.current);
    if (calm()) { setView(null); return; }
    let t0 = null;
    const step = (t) => {
      t0 ??= t;
      const p = Math.min(1, (t - t0) / ms);
      setView(p < 1 ? frame(ease(p)) : null);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    setView(frame(0));
    raf.current = requestAnimationFrame(step);
  };
  const [a, b] = view?.range || [lo, hi], fall = view?.fall ?? 1;
  const zoomTo = (from, to) => {
    const next = [from ?? floor, to ?? most], was = [a, b];
    setRange([from <= floor ? null : from, to]);
    run(600, (e) => ({ range: was.map((v, i) => v * (next[i] / v) ** e) }));
  };
  const drag = (next) => { cancelAnimationFrame(raf.current); setView(null); setRange(next); };
  const drop = () => run(1300, (e) => ({ fall: e }));

  const inside = useMemo(() => pts.filter((p) => p.best >= lo * 0.9999 && p.best <= hi * 1.0001), [pts, lo, hi]);
  const [sel, setSel] = useState(null);
  const [hot, setHot] = useState(null);
  const chosen = inside.find((p) => p.id === sel) || inside[inside.length - 1];
  const told = inside.find((p) => p.id === hot) || chosen;
  const kept = keptOverall(inside), lost = inside.filter((p) => p.exit < 0).length;

  const wide = W - LEFT - RIGHT;
  const x = (v) => LEFT + IN + (Math.log(v / a) / Math.log(b / a)) * (wide - IN * 2);
  const n = Math.max(1, inside.length), thin = clamp(Math.sqrt((80 * clamp(W / 1000, 0.4, 1)) / n), 0.25, 1);
  const size = (p) => Math.min(13, 4 + Math.sqrt(unit === "r" ? p.best : p.best / 7) * 1.35) * clamp(thin * 1.25, 0.45, 1);
  const dots = W > 0 ? pts.filter((p) => p.best >= a * 0.999 && p.best <= b * 1.001).map((p) => {
    const { at, past } = hangOf(p, unit);
    return { p, x: x(p.best), y: TOP + (yOf(at) - TOP) * fall, r: size(p), past };
  }) : [];
  const deep = view ? [] : dots.filter((d) => d.past);
  const lossLabel = "Was up, ended in loss";
  /* The deepest first, so the ones with no room are the ones nearest the band. */
  const figures = deep.length ? placeLabels([...deep].sort((c, d) => c.p.exit - d.p.exit).map((d) => ({
    id: d.p.id, x: d.x, y: d.y, r: d.r, text: inUnit(d.p.exit, unit, unit === "r" ? 1 : 0), must: d.p.id === chosen?.id })),
    { width: W - RIGHT, height: BOT + 14, left: LEFT, top: ZERO, blocked: [{ x0: W - RIGHT - lossLabel.length * 7.4 - 12, x1: W, y0: ZERO + 2, y1: ZERO + 24 }] }) : new Map();

  const svg = useRef(null);
  const nearest = (e) => {
    const r = svg.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
    let best = null, d2 = REACH * REACH;
    for (const d of dots) {
      const q = (d.x - px) ** 2 + (d.y - py) ** 2;
      if (q < d2) { d2 = q; best = d; }
    }
    return best?.p.id ?? null;
  };
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (step) {
      e.preventDefault();
      setHot(null);
      setSel(inside[clamp(inside.indexOf(chosen) + step, 0, inside.length - 1)].id);
    } else if (e.key === "Enter" && chosen) onOpen?.(chosen.id);
  };

  /* The strip and its handles run 0 to 1000 along the whole scale. */
  const along = (v) => Math.round((Math.log(v / floor) / Math.log(most / floor)) * 1000);
  const back = (q) => floor * (most / floor) ** (q / 1000);
  const [qa, qb] = [along(lo), along(hi)];
  const bins = useMemo(() => bestBins(pts, floor, most), [pts, floor, most]);
  const tall = Math.max(1, ...bins.map((v) => v.won + v.lost));
  const pad = 10, track = W - pad * 2, bin = track / bins.length;
  const say = (v) => inUnit(v, unit, v < 10 ? 1 : 0).replace(".0", "");
  const isAt = (from, to) => (range[0] ?? floor) === (from ?? floor) && (range[1] ?? null) === (to ?? null);

  const ready = W > 0 && pts.length > 0;
  const colour = (p) => (p.exit < 0 ? "var(--short)" : "var(--long)");
  const lineY = kept == null ? null : TOP + (1 - kept) * (ZERO - TOP);
  /* On its line wherever no dot stands in the way, the left end first. */
  const keepText = kept == null ? "" : `you keep ${Math.round(kept * 100)}%`;
  const keepAt = lineY == null ? null : (() => {
    const w = keepText.length * 7.4, spots = [];
    for (let l = LEFT + 4; l + w < W - RIGHT; l += 24) for (const y of kept > 0.9 ? [lineY + 17] : [lineY - 7, lineY + 17]) spots.push([l, y]);
    return spots.find(([l, y]) => !dots.some((d) => d.x + d.r > l - 2 && d.x - d.r < l + w + 2 && d.y + d.r > y - 13 && d.y - d.r < y + 4)) || spots[0];
  })();

  return (
    <TradeFrame heading="How much did you leave behind?" unit={unit} canR={canR}
                setUnit={(u) => { cancelAnimationFrame(raf.current); setView(null); setRange([null, null]); setUnit(u); }}
                sub="A flat ceiling, and every trade hanging from it.">
      {allOpen(rows) ? <OpenOnly /> : !pts.length && W > 0 ? <p className="pic-q">Nothing here can be hung yet. The line below says why.</p> : null}
      {ready && !allOpen(rows) && (
        <div className="pic-say" aria-live="polite" aria-atomic="true">
          {inside.length ? (
            <>
              <p><b>{inside.length.toLocaleString("en-IN")} trade{inside.length === 1 ? "" : "s"}</b> got this far. You kept{" "}
                <b>{kept == null ? "nothing overall" : `${Math.round(kept * 100)}%`}</b>
                {lost > 0 && <>, and <b className="neg">{lost.toLocaleString("en-IN")}</b> ended in loss</>}.</p>
              <p className="pic-say2">
                <span>{told.symbol}: best {inUnit(told.best, unit)}, out at {inUnit(told.exit, unit)},{" "}
                  {told.exit < 0 ? "all of it gone" : `kept ${Math.round((shareKept(told) ?? 0) * 100)}%`}</span>
                <button type="button" className="pic-link" onClick={() => onOpen?.(chosen.id)}>Open this trade</button>
              </p>
            </>
          ) : <p>No trades in this range.</p>}
        </div>
      )}
      {ready && !allOpen(rows) && (
        <div className="pic-tools" style={{ margin: "4px 0 10px" }}>
          {[["All", null, null], ...steps].map(([name, from, to]) => (
            <button key={name} type="button" className="pic-btn pic-tog" aria-pressed={isAt(from, to)}
                    disabled={from != null && from * 1.1 > most} onClick={() => zoomTo(from, to != null && to >= most ? null : to)}>{name}</button>
          ))}
          <button type="button" className="pic-btn" onClick={drop}>Let them drop</button>
        </div>
      )}
      <div ref={box}>
        {ready && !allOpen(rows) && (
          <>
            <svg ref={svg} viewBox={`0 0 ${W} ${H}`} style={{ height: H, cursor: hot ? "pointer" : "default" }}
                 className="pic-map" role="slider" tabIndex={0}
                 aria-label="Share of each move kept, one dot a trade. The arrow keys move between trades, Enter opens one."
                 aria-valuemin={1} aria-valuemax={Math.max(1, inside.length)} aria-valuenow={Math.max(1, inside.indexOf(chosen) + 1)}
                 aria-valuetext={chosen ? `${chosen.symbol}: best ${inUnit(chosen.best, unit)}, out at ${inUnit(chosen.exit, unit)}` : "none in this range"}
                 onKeyDown={onKey}
                 onPointerMove={(e) => { const id = nearest(e); if (id !== hot) setHot(id); }}
                 onPointerLeave={() => setHot(null)}
                 onClick={(e) => { const id = nearest(e); if (id) setSel(id); }}>
              <rect x={LEFT} y={ZERO} width={wide} height={BOT - ZERO} style={{ fill: "color-mix(in srgb, var(--short) 13%, var(--card))" }} />
              {[0.75, 0.5, 0.25].map((v) => (
                <g key={v}>
                  <line x1={LEFT} x2={W - RIGHT} y1={yOf(1 - v)} y2={yOf(1 - v)} stroke="var(--rule)" />
                  <text x={LEFT - 8} y={yOf(1 - v) + 4} textAnchor="end">{v * 100}%</text>
                </g>
              ))}
              <text x={LEFT - 8} y={TOP + 4} textAnchor="end">100%</text>
              <text x={LEFT - 8} y={ZERO + 4} textAnchor="end">Entry</text>
              <text x={LEFT - 8} y={(ZERO + BOT) / 2 + 4} textAnchor="end">{inUnit(-band / 2, unit, 0)}</text>
              {unit === "r" && <line x1={LEFT} x2={W - RIGHT} y1={yOf(1.5)} y2={yOf(1.5)} stroke="var(--short)" strokeDasharray="3 5" opacity=".6" />}
              {logTicks(a, b, wide - IN * 2, 66).map((v) => (
                <text key={v} x={x(v)} y={H - 12} textAnchor="middle">{v}{unit === "r" ? "R" : "%"}</text>
              ))}
              {lineY != null && <line x1={LEFT} x2={W - RIGHT} y1={lineY} y2={lineY} stroke="var(--stall)" strokeWidth="2" strokeDasharray="7 5" />}
              <g strokeWidth="1" opacity={0.28 * thin}>
                {dots.map((d) => <line key={d.p.id} x1={d.x} x2={d.x} y1={TOP} y2={d.y} stroke={colour(d.p)} />)}
              </g>
              <g fillOpacity={thin < 0.6 ? 0.42 : 0.55} stroke="var(--card)" strokeWidth={thin < 0.6 ? 0.5 : 1.5}>
                {dots.map((d) => <circle key={d.p.id} cx={d.x} cy={d.y} r={d.r} fill={colour(d.p)} />)}
              </g>
              <line x1={LEFT} x2={W - RIGHT} y1={TOP} y2={TOP} stroke="var(--long)" strokeWidth="4" strokeLinecap="round" />
              <line x1={LEFT} x2={W - RIGHT} y1={ZERO} y2={ZERO} stroke="var(--ink3)" />
              {[...new Set([chosen, told])].map((p) => dots.find((d) => d.p === p)).filter(Boolean).map((d) => (
                <g key={d.p.id}>
                  <line x1={d.x} x2={d.x} y1={TOP} y2={d.y} stroke={colour(d.p)} strokeWidth="2.5" opacity=".9" />
                  <circle className="pic-ring" cx={d.x} cy={d.y} r={Math.max(6, d.r)} fill={colour(d.p)} stroke="var(--card)" strokeWidth="1.5" />
                </g>
              ))}
              <text x={LEFT} y={TOP - 14} style={{ fill: "var(--long)", fontWeight: 600 }}>The best price each trade reached</text>
              {keepAt && <text className="pic-halo" x={keepAt[0]} y={keepAt[1]} style={{ fill: "var(--stall)", fontWeight: 600 }}>{keepText}</text>}
              <text className="pic-halo" x={W - RIGHT - 8} y={ZERO + 17} textAnchor="end" style={{ fill: "var(--short)", fontWeight: 600 }}>{lossLabel}</text>
              {deep.filter((d) => figures.has(d.p.id)).map((d) => {
                const f = figures.get(d.p.id);
                return <text key={d.p.id} className="pic-halo" x={f.x} y={f.y} textAnchor={f.anchor} style={{ fill: "var(--short)" }}>{inUnit(d.p.exit, unit, unit === "r" ? 1 : 0)}</text>;
              })}
            </svg>
            <svg viewBox={`0 0 ${W} 42`} style={{ height: 42, marginTop: 8 }} aria-hidden="true">
              <rect x={pad + (qa / 1000) * track} y="0" width={((qb - qa) / 1000) * track} height="42" style={{ fill: "color-mix(in srgb, var(--stall) 16%, var(--card))" }} />
              {bins.map((v, i) => {
                const on = (i + 1) / bins.length > qa / 1000 && i / bins.length < qb / 1000;
                const l = (v.lost / tall) * 38, w = (v.won / tall) * 38;
                return (
                  <g key={i} opacity={on ? 1 : 0.3}>
                    <rect x={pad + i * bin + 1} y={42 - l} width={Math.max(1, bin - 2)} height={l} fill="var(--short)" />
                    <rect x={pad + i * bin + 1} y={42 - l - w} width={Math.max(1, bin - 2)} height={w} fill="var(--long)" />
                  </g>
                );
              })}
            </svg>
            <div className="pic-two-ends">
              <input type="range" min="0" max="1000" step="10" value={qa} aria-label="From, the smallest best point shown" aria-valuetext={say(lo)}
                     style={{ zIndex: qa > 500 ? 2 : 1 }}
                     onChange={(e) => { const q = Math.min(+e.target.value, qb - GAP); drag([q <= 0 ? null : back(q), range[1]]); }} />
              <input type="range" min="0" max="1000" step="10" value={qb} aria-label="To, the largest best point shown" aria-valuetext={say(hi)}
                     style={{ zIndex: qa > 500 ? 1 : 2 }}
                     onChange={(e) => { const q = Math.max(+e.target.value, qa + GAP); drag([range[0], q >= 1000 ? null : back(q)]); }} />
            </div>
            <div className="pic-ends pic-q"><span>From {say(lo)}</span><span>Drag either end</span><span>To {qb >= 1000 ? "the best" : say(hi)}</span></div>
          </>
        )}
      </div>
      <TradesFoot rows={rows} unit={unit} onMeasured={onMeasured} counts={counts}
                  note={pts.some((p) => hangOf(p, unit).past) ? ` Losses past ${inUnit(-band, unit, 0)} are set at the foot of the band.` : ""} />
      <style jsx global>{`
        .pic-map:focus { outline: none; }
        .pic-map:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
        .pic-say { font-size: 18px; line-height: 1.4; min-height: 52px; }
        .pic-say2 { display: flex; flex-wrap: wrap; gap: 0 16px; font-size: 14px; color: var(--ink2); }
        .pic-tog[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--card); }
        .pic-ends { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; }
        .pic-two-ends { position: relative; height: 36px; margin-top: -4px; }
        .pic-two-ends::before { content: ""; position: absolute; left: 0; right: 0; top: 16px; height: 4px; border-radius: 2px; background: var(--ink); }
        .pic-two-ends input { position: absolute; inset: 0; width: 100%; height: 36px; margin: 0; background: none;
                              -webkit-appearance: none; appearance: none; pointer-events: none; }
        .pic-two-ends input::-webkit-slider-runnable-track { background: none; }
        .pic-two-ends input::-moz-range-track { background: none; }
        .pic-two-ends input::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 28px; border: 2px solid var(--card);
                              border-radius: 10px; background: var(--ink); pointer-events: auto; cursor: ew-resize; }
        .pic-two-ends input::-moz-range-thumb { width: 16px; height: 24px; border: 2px solid var(--card); border-radius: 10px;
                              background: var(--ink); pointer-events: auto; cursor: ew-resize; }
        .pic-two-ends input:focus { outline: none; }
        .pic-two-ends input:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--brass); outline-offset: 1px; }
        .pic-two-ends input:focus-visible::-moz-range-thumb { outline: 2px solid var(--brass); outline-offset: 1px; }
      `}</style>
    </TradeFrame>
  );
}
