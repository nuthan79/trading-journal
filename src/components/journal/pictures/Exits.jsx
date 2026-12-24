"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { exitsBook, exitsShown, exitsLayout, keptClass, keptLists, bestToSold, plain, exitText, exitStrip, inUnit, clamp, KEPT } from "@/lib/pictures";
import { dmy, dmyLong } from "@/lib/format";
import { usePicChoice, PIC_CHOICES } from "@/lib/usePicChoice";
import { useWidth, calm, covered } from "./parts";
import TradeFrame, { TradesFoot, allOpen, OpenOnly } from "./TradeFrame";

/**
 * One dot a trade on a half circle, losses at the left and the best kept at
 * the right, so the three colours are three slices and their sizes are read
 * without counting. The names behind each slice are listed below it, and the
 * list and the dots are one thing: pointing at a name finds its dot.
 *
 * NO % AND R SWITCH. The share kept is the same in both, so the switch changed
 * nothing anybody was looking at. The app picks, and says when it is %.
 *
 * COLOUR IS NOT THE ONLY SIGN: the order is the same every time, a loss
 * carries a bar across it, and amber is far lighter than the other two.
 */
const FILL = ["var(--short)", "var(--amber)", "var(--long)"];
const REACH = 22, FIRST = 6, SHUT = [false, false, false];
/* Narrower than this and a name beside its figures is a few letters. */
const THREE = 680;

const Mark = ({ c }) => (
  <svg viewBox="0 0 14 14" style={{ width: 14, height: 14, flex: "none" }} aria-hidden="true">
    <circle cx="7" cy="7" r="7" fill={FILL[c]} />
    {c === 0 && <line x1="4" x2="10" y1="7" y2="7" stroke="var(--card)" strokeWidth="2" />}
  </svg>
);

export default function Exits({ rows, onOpen, onMeasured }) {
  const [box, W] = useWidth();
  const book = useMemo(() => exitsBook(rows), [rows]);
  const { unit } = book;
  const [older, setOlder] = useState(0);
  /* A book in R and one in % have different groups, so each has its own choice.
     An empty group is drawn as All, by exitsShown, and stays chosen. */
  const groups = PIC_CHOICES[`exits-group-${unit}`];
  const [groupId, setGroup] = usePicChoice(`exits-group-${unit}`), group = groups.indexOf(groupId);
  const view = useMemo(() => exitsShown(book, older, group), [book, older, group]);
  const { dots } = view;

  const [sel, setSel] = useState(null);
  const [hot, setHot] = useState(null);                 // the dot pointed at
  const [over, setOver] = useState(null);               // the row pointed at, or focused by key
  const [open, setOpen] = useState(SHUT);
  const lists = useMemo(() => keptLists(dots), [dots]);
  const newest = dots.reduce((a, p) => (!a || p.key > a.key ? p : a), null);
  const chosen = dots.find((p) => p.id === sel) || newest;

  /* Dots start together in the middle and go out to their seats. A timer and
     not a frame: a tab in the background has no frames. */
  const [out, setOut] = useState(calm);
  useEffect(() => { const id = setTimeout(() => setOut(true), 40); return () => clearTimeout(id); }, []);

  const big = view.kept == null ? "Nothing" : `${Math.round(view.kept * 100)}%`;
  const small = view.kept == null ? "kept overall" : "of the gain kept";
  const g = useMemo(() => {
    const l = W > 0 ? exitsLayout(dots.length, W, big) : null;
    return l && { ...l, seat: new Map(dots.map((p, i) => [p.id, { p, ...l.at[i] }])) };
  }, [W, dots, big]);

  const svg = useRef(null);
  const nearest = (e) => {
    const b = svg.current.getBoundingClientRect(), px = e.clientX - b.left, py = e.clientY - b.top;
    let best = null, d2 = REACH * REACH;
    for (const s of g.seat.values()) {
      const q = (s.x - px) ** 2 + (s.y - py) ** 2;
      if (q < d2) { d2 = q; best = s.p.id; }
    }
    return best;
  };
  const onKey = (e) => {
    if (covered()) return;
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (step) {
      e.preventDefault();
      setHot(null);
      setSel(dots[clamp(dots.indexOf(chosen) + step, 0, dots.length - 1)].id);
    } else if (e.key === "Enter" && chosen) onOpen?.(chosen.id);
  };
  const fresh = () => { setHot(null); setOver(null); setOpen(SHUT); };
  const go = (n) => { setOlder(n); setSel(null); fresh(); };
  /* A dot opens the list its name is hidden in. The arrow keys do not: they
     would unroll all three on the way across. */
  const pickDot = (id) => {
    setSel(id);
    const c = lists.findIndex((l) => l.findIndex((p) => p.id === id) >= FIRST);
    if (c >= 0) setOpen((v) => v.map((was, i) => was || i === c));
  };
  const strip = useRef(null);
  const pickRow = (id) => {
    setSel(id);
    strip.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  };

  const told = hot && hot !== chosen?.id ? g?.seat.get(hot) : null;
  const lit = over && g?.seat.has(over) ? over : null;
  const ringed = lit || chosen?.id, seat = g?.seat.get(ringed);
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
                      onClick={() => { setGroup(groups[b.i]); fresh(); }}>{b.name}</button>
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
               onClick={(e) => { const id = nearest(e); if (id) pickDot(id); }}>
            {view.page.map((p) => {
              const s = out ? g.seat.get(p.id) : null, c = keptClass(p);
              return (
                <g key={p.id} className="pic-seat" style={{ transform: s ? `translate(${s.x}px, ${s.y}px)` : `translate(${g.cx}px, ${g.cy}px) scale(0)`,
                                                                 opacity: lit && p.id !== lit ? 0.35 : 1 }}>
                  <circle r={g.r} fill={FILL[c]} />
                  {c === 0 && <line x1={-g.r * 0.45} x2={g.r * 0.45} stroke="var(--card)" strokeWidth={Math.max(1, g.r * 0.16)} />}
                </g>
              );
            })}
            {seat && out && (
              <g key={ringed} className="pic-seat" pointerEvents="none" style={{ transform: `translate(${seat.x}px, ${seat.y}px)` }}>
                <circle r={g.r + 0.5} fill="none" stroke="var(--ink)" strokeWidth={Math.min(3.5, g.r * 0.4)} />
              </g>
            )}
            <text x={g.cx} y={g.big.y} textAnchor="middle" style={{ fontSize: g.big.size, fontWeight: 500, fill: "var(--ink)" }}>{big}</text>
            <text x={g.cx} y={g.small.y} textAnchor="middle" style={{ fontSize: g.small.size }}>{small}</text>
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
            <div className="pic-tools pic-mid1">
              {many && <button type="button" className="pic-btn" disabled={!view.hasOlder} onClick={() => go(view.older + 1)}>Older</button>}
              <p className="pic-note" aria-live="polite">
                {many && <><b>Trades {num(view.from + 1)} to {num(view.to)}</b> of {num(view.n)}. </>}
                {dots.length === 1 ? "Every figure here is of the one trade shown." : `Every figure here is of the ${dots.length} trades shown${many ? ", not your whole book" : ""}.`}
              </p>
              {many && <button type="button" className="pic-btn" disabled={!view.hasNewer} onClick={() => go(view.older - 1)}>Newer</button>}
            </div>
            <Picked at={strip} p={chosen} unit={unit} W={W} onOpen={onOpen} />
            <div className="pic-lists" data-three={W >= THREE ? 1 : 0}>
              {lists.map((l, c) => (
                <section key={KEPT[c].id} aria-label={`${l.length} ${KEPT[c].text}`}>
                  <h3><b>{num(l.length)}</b> {KEPT[c].text}</h3>
                  {!l.length && <p className="pic-note">None here</p>}
                  {(open[c] ? l : l.slice(0, FIRST)).map((p) => (
                    <button key={p.id} type="button" className="pic-one" aria-pressed={p.id === chosen.id} data-on={p.id === chosen.id || p.id === hot ? 1 : 0}
                            aria-label={`${p.symbol}, best ${plain(p.best, unit)}, sold at ${plain(p.exit, unit)}, sold ${dmyLong(p.out)}`}
                            onClick={() => pickRow(p.id)}
                            onPointerEnter={(e) => { if (e.pointerType === "mouse") setOver(p.id); }} onPointerLeave={() => setOver(null)}
                            onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) setOver(p.id); }} onBlur={() => setOver(null)}>
                      <Mark c={c} /><span className="pic-one-n" title={p.symbol}>{p.symbol}</span><span className="pic-one-v">{bestToSold(p, unit)}</span>
                    </button>
                  ))}
                  {l.length > FIRST && (
                    <button type="button" className="pic-btn" aria-expanded={open[c]} onClick={() => setOpen((v) => v.map((was, i) => (i === c ? !was : was)))}>
                      {open[c] ? "Show fewer" : `Show all ${num(l.length)}`}
                    </button>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </div>
      <TradesFoot rows={rows} unit={unit} onMeasured={onMeasured} counts={view.counts} />
      <style jsx global>{`
        .pic-map:focus { outline: none; }
        .pic-map:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
        .pic-half { margin: 10px 0 6px; }
        .pic-seat { transition: transform 0.7s cubic-bezier(0.2, 0.7, 0.2, 1), opacity 0.2s; }
        .pic-tog[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--card); }
        .pic .pic-mid1 { justify-content: center; text-align: center; margin: 6px 0; }
        .pic-lists { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px 24px; margin-top: 16px; }
        .pic-lists[data-three="1"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
        .pic-lists h3 { margin: 0; padding: 0 8px 6px; font-size: 14px; font-weight: 400; }
        .pic-lists h3 b { margin-right: 4px; font-size: 20px; font-weight: 500; }
        .pic-lists .pic-note { padding: 0 8px; }
        .pic-lists .pic-btn { margin-top: 8px; }
        .pic-one { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 0 8px; border: 0;
                   border-top: 1px solid var(--rule); background: none; color: var(--ink); font-size: 13px; text-align: left; }
        .pic-one:hover, .pic-one[data-on="1"] { background: var(--paper); }
        .pic-one:focus-visible { outline: 2px solid var(--brass); outline-offset: -2px; }
        .pic-one-n { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
        .pic-one-v { flex: none; white-space: nowrap; color: var(--ink2); font-variant-numeric: tabular-nums; }
        @media (pointer: coarse) { .pic-one { min-height: 40px; } }
        .pic-picked { scroll-margin: calc(var(--topbar-h, 0px) + 12px) 0 12px; margin-top: 12px; padding-top: 14px; border-top: 1px solid var(--rule); }
        .pic-picked > div { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 2px 20px; font-size: 15px; }
        .pic-picked > div b { font-size: 17px; }
        .pic svg text.pic-lab { font-size: 14px; }
      `}</style>
    </TradeFrame>
  );
}

/** The picked trade along one line, drawn as Lanes draws a holding. */
function Picked({ at, p, unit, W, onOpen }) {
  const s = exitStrip(p, unit, W), c = FILL[keptClass(p)], y = 44;
  const a = s.high, b = s.sold, arc = !s.top && a - b > 16;
  const rows = Math.max(...s.labels.map((l) => l.row));
  return (
    <div className="pic-picked" ref={at}>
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
