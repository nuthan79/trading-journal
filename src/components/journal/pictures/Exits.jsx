"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { exitsBook, exitsShown, seatsFor, middleSize, keptClass, keptQuery, exitText, exitStrip, inUnit, clamp, KEPT } from "@/lib/pictures";
import { dmy } from "@/lib/format";
import { useWidth, calm } from "./parts";
import TradeFrame, { TradesFoot, allOpen, OpenOnly } from "./TradeFrame";

/**
 * One dot a trade on a half circle, losses at the left and the best kept at
 * the right, so the three colours are three slices and their sizes are read
 * without counting.
 *
 * NO % AND R SWITCH. The share kept is the same in both, so the switch changed
 * nothing anybody was looking at. The app picks, and says when it is %.
 *
 * COLOUR IS NOT THE ONLY SIGN: the order is the same every time, a loss
 * carries a bar across it, and amber is far lighter than the other two.
 */
const FILL = ["var(--short)", "var(--amber)", "var(--long)"];
const WIDEST = 330, REACH = 22;

const Mark = ({ c }) => (
  <svg viewBox="0 0 14 14" style={{ width: 14, height: 14, flex: "none" }} aria-hidden="true">
    <circle cx="7" cy="7" r="7" fill={FILL[c]} />
    {c === 0 && <line x1="4" x2="10" y1="7" y2="7" stroke="var(--card)" strokeWidth="2" />}
  </svg>
);

export default function Exits({ rows, onOpen, onKept, onMeasured }) {
  const [box, W] = useWidth();
  const book = useMemo(() => exitsBook(rows), [rows]);
  const { unit } = book;
  const [older, setOlder] = useState(0);
  const [group, setGroup] = useState(0);
  const view = useMemo(() => exitsShown(book, older, group), [book, older, group]);
  const { dots } = view;

  const [sel, setSel] = useState(null);
  const [hot, setHot] = useState(null);
  const newest = dots.reduce((a, p) => (!a || p.key > a.key ? p : a), null);
  const chosen = dots.find((p) => p.id === sel) || newest;

  /* Dots start together in the middle and go out to their seats. A timer and
     not a frame: a tab in the background has no frames. */
  const [out, setOut] = useState(calm);
  useEffect(() => { const id = setTimeout(() => setOut(true), 40); return () => clearTimeout(id); }, []);

  const g = useMemo(() => {
    if (!W) return null;
    const { seats, dot, inner } = seatsFor(dots.length);
    const R = Math.min(WIDEST, W / 2 / 1.05), cx = W / 2, cy = Math.round(R * 1.055) + 4;
    return { R, cx, cy, H: Math.round(cy + R * 0.055 + 4), r: Math.max(3, dot * R), inner: inner * R,
             at: new Map(dots.map((p, i) => [p.id, { p, x: cx + seats[i].x * R, y: cy - seats[i].y * R }])) };
  }, [W, dots]);

  const big = view.kept == null ? "Nothing" : `${Math.round(view.kept * 100)}%`;
  const small = view.kept == null ? "kept overall" : "of the gain kept";
  const tiny = g && g.R < 220;
  const size = g ? middleSize(big, g.inner, tiny ? { most: 34, under: 26, gap: 10 } : undefined) : 0;

  const svg = useRef(null);
  const nearest = (e) => {
    const b = svg.current.getBoundingClientRect(), px = e.clientX - b.left, py = e.clientY - b.top;
    let best = null, d2 = REACH * REACH;
    for (const s of g.at.values()) {
      const q = (s.x - px) ** 2 + (s.y - py) ** 2;
      if (q < d2) { d2 = q; best = s.p.id; }
    }
    return best;
  };
  const onKey = (e) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (step) {
      e.preventDefault();
      setHot(null);
      setSel(dots[clamp(dots.indexOf(chosen) + step, 0, dots.length - 1)].id);
    } else if (e.key === "Enter" && chosen) onOpen?.(chosen.id);
  };
  const go = (n) => { setOlder(n); setSel(null); setHot(null); };

  const told = hot && hot !== chosen?.id ? g?.at.get(hot) : null;
  const seat = chosen && g?.at.get(chosen.id);
  const say = (p) => `${p.symbol}: best ${inUnit(p.best, unit)}, out at ${inUnit(p.exit, unit)}`;
  const many = view.n > view.page.length;
  const num = (v) => v.toLocaleString("en-IN");

  return (
    <TradeFrame heading="What did you end up keeping?" sub="One dot for each closed trade.">
      {allOpen(rows) ? <OpenOnly /> : !dots.length ? <p className="pic-q">Nothing here to draw yet. The line below says why.</p> : (
        <>
          {unit === "pct" && <p className="pic-q pic-mid1">In %, because these {rows.some((t) => t.stop_source === "assumed") ? "stops are assumed" : "trades have no stop"}</p>}
          <div className="pic-tools pic-mid1">
            {view.groups.filter((b) => b.n > 0).map((b) => (
              <button key={b.i} type="button" className="pic-btn pic-tog" aria-pressed={view.group === b.i}
                      onClick={() => { setGroup(b.i); setHot(null); }}>{b.name}</button>
            ))}
          </div>
        </>
      )}
      <div ref={box}>
        {g && dots.length > 0 && (
          <svg ref={svg} viewBox={`0 0 ${W} ${g.H}`} style={{ height: g.H, cursor: hot ? "pointer" : "default" }} className="pic-map pic-half"
               role="slider" tabIndex={0} onKeyDown={onKey}
               aria-label="One dot a trade, from the worst loss to the most kept. The arrow keys move between trades, Enter opens one."
               aria-valuemin={1} aria-valuemax={dots.length} aria-valuenow={dots.indexOf(chosen) + 1}
               aria-valuetext={`${say(chosen)}, ${exitText(chosen, unit)}`}
               onPointerMove={(e) => { const id = nearest(e); if (id !== hot) setHot(id); }}
               onPointerLeave={() => setHot(null)}
               onClick={(e) => { const id = nearest(e); if (id) setSel(id); }}>
            {view.page.map((p) => {
              const s = out ? g.at.get(p.id) : null, c = keptClass(p);
              return (
                <g key={p.id} className="pic-seat" style={{ transform: s ? `translate(${s.x}px, ${s.y}px)` : `translate(${g.cx}px, ${g.cy}px) scale(0)` }}>
                  <circle r={g.r} fill={FILL[c]} />
                  {c === 0 && <line x1={-g.r * 0.45} x2={g.r * 0.45} stroke="var(--card)" strokeWidth={Math.max(1, g.r * 0.16)} />}
                </g>
              );
            })}
            {seat && out && (
              <g className="pic-seat" style={{ transform: `translate(${seat.x}px, ${seat.y}px)` }}>
                <circle r={g.r + 0.5} fill="none" stroke="var(--ink)" strokeWidth={Math.min(3.5, g.r * 0.4)} />
              </g>
            )}
            <text x={g.cx} y={g.cy - (tiny ? 26 : 36)} textAnchor="middle" style={{ fontSize: size, fontWeight: 500, fill: "var(--ink)" }}>{big}</text>
            <text x={g.cx} y={g.cy - (tiny ? 7 : 8)} textAnchor="middle" style={{ fontSize: tiny ? 13 : 16 }}>{small}</text>
            {told && (() => {
              const w = told.p.symbol.length * 8.8 + 16, x = clamp(told.x, w / 2 + 1, W - w / 2 - 1), up = told.y - g.r - 32 > 0;
              const y = up ? told.y - g.r - 30 : told.y + g.r + 6;
              return (
                <g pointerEvents="none">
                  <rect x={x - w / 2} y={y} width={w} height="24" rx="2" fill="var(--ink)" />
                  <text x={x} y={y + 16.5} textAnchor="middle" style={{ fill: "var(--card)", fontWeight: 600 }}>{told.p.symbol}</text>
                </g>
              );
            })()}
          </svg>
        )}
        {g && dots.length > 0 && (
          <>
            <div className="pic-kept">
              {KEPT.map((k, c) => (
                <button key={k.id} type="button" disabled={!view.tally[c] || !onKept} title="See these trades in the table"
                        onClick={() => onKept(keptQuery(view, unit, c))}>
                  <Mark c={c} /><b>{view.tally[c]}</b> <span>{k.text}</span>
                </button>
              ))}
            </div>
            <div className="pic-tools pic-mid1">
              {many && <button type="button" className="pic-btn" disabled={!view.hasOlder} onClick={() => go(view.older + 1)}>Older</button>}
              <p className="pic-note" aria-live="polite">
                {many && <><b>Trades {num(view.from + 1)} to {num(view.to)}</b> of {num(view.n)}. </>}
                {dots.length === 1 ? "Every figure here is of the one trade shown." : `Every figure here is of the ${dots.length} trades shown${many ? ", not your whole book" : ""}.`}
              </p>
              {many && <button type="button" className="pic-btn" disabled={!view.hasNewer} onClick={() => go(view.older - 1)}>Newer</button>}
            </div>
            <Picked p={chosen} unit={unit} W={W} onOpen={onOpen} />
          </>
        )}
      </div>
      <TradesFoot rows={rows} unit={unit} onMeasured={onMeasured} counts={view.counts} />
      <style jsx global>{`
        .pic-map:focus { outline: none; }
        .pic-map:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
        .pic-half { margin: 10px 0 6px; }
        .pic-seat { transition: transform 0.7s cubic-bezier(0.2, 0.7, 0.2, 1); }
        .pic-tog[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--card); }
        .pic .pic-mid1 { justify-content: center; text-align: center; margin: 6px 0; }
        .pic-kept { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 26px; }
        .pic-kept button { display: inline-flex; align-items: center; gap: 7px; min-height: 40px; padding: 0; border: 0;
                           background: none; color: var(--ink); font-size: 15px; }
        .pic-kept button:disabled { color: var(--ink2); cursor: default; }
        .pic-kept button:not(:disabled) span { text-decoration: underline; text-decoration-color: var(--grid); text-underline-offset: 4px; }
        .pic-kept button:hover:not(:disabled) span { text-decoration-color: currentColor; }
        .pic-picked { margin-top: 12px; padding-top: 14px; border-top: 1px solid var(--rule); }
        .pic-picked > div { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 2px 20px; font-size: 15px; }
        .pic-picked > div b { font-size: 17px; }
        .pic svg text.pic-lab { font-size: 14px; }
      `}</style>
    </TradeFrame>
  );
}

/** The picked trade along one line, drawn as Lanes draws a holding. */
function Picked({ p, unit, W, onOpen }) {
  const s = exitStrip(p, unit, W), c = FILL[keptClass(p)], y = 44;
  const a = s.high, b = s.sold, arc = !s.top && a - b > 16;
  const rows = Math.max(...s.labels.map((l) => l.row));
  return (
    <div className="pic-picked">
      <div aria-live="polite">
        <span><b>{p.symbol}</b> <span className="pic-q">sold {dmy(p.out)}</span></span>
        <span style={s.top ? { color: "var(--long)" } : undefined}>{exitText(p, unit)}</span>
        <button type="button" className="pic-link" onClick={() => onOpen?.(p.id)}>Open this trade</button>
      </div>
      <svg viewBox={`0 0 ${W} ${y + 36 + rows * 18}`} style={{ height: y + 36 + rows * 18 }} role="img"
           aria-label={`Bought, best ${inUnit(p.best, unit)}, sold at ${inUnit(p.exit, unit)}`}>
        <line x1={s.left} x2={s.right} y1={y} y2={y} stroke="var(--ink3)" />
        <line x1={s.bought} x2={b} y1={y} y2={y} stroke={c} strokeWidth="5" />
        {arc && (
          <g fill="none" stroke={c}>
            <path d={`M${a} ${y - 9}Q${(a + b) / 2} ${y - 20 - Math.min(26, (a - b) * 0.1)} ${b} ${y - 12}`} strokeWidth="2.5" strokeDasharray="2 6" strokeLinecap="round" />
            <path d={`M${b + 9} ${y - 20}L${b} ${y - 12}L${b + 10} ${y - 8}`} strokeWidth="2" />
          </g>
        )}
        <line x1={s.bought} x2={s.bought} y1={y - 9} y2={y + 9} stroke="var(--ink)" strokeWidth="2" />
        {!s.top && <circle cx={a} cy={y} r="7" fill="var(--card)" stroke="var(--long)" strokeWidth="2.5" />}
        <circle cx={b} cy={y} r="8" fill={c} />
        {s.labels.map((l) => <text key={l.id} className="pic-lab" x={l.x} y={y + 28 + l.row * 18} textAnchor="middle">{l.text}</text>)}
      </svg>
    </div>
  );
}
