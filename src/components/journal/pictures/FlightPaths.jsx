"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { pctCloses } from "@/lib/path";
import { historyOf, windowAt, isKind, quietList, typicalLine, tallyOf, pathCounts, tradePoints, flightOf, atTarget,
         targetResult, targetRange, axisRange, ticks, inUnit, clamp, WINDOWS, TYPICAL } from "@/lib/pictures";
import { loadFlightBars, barsOf, askAgain } from "@/lib/flightBars";
import { usePicChoice } from "@/lib/usePicChoice";
import { useWidth, calm } from "./parts";
import TradeFrame, { useUnit, useMeasuring, TradesFoot, allOpen, OpenOnly } from "./TradeFrame";

/**
 * Every closed trade on a strip, a window over it, and the paths of the trades
 * in the window from the day they were bought. The two thick lines are the
 * typical winner and the typical loser of the whole history, so whatever the
 * window is on can be read against them.
 *
 * THE TARGET IS A QUESTION, NOT ADVICE: what the trades in the window would
 * have come to had each been sold at its first close at or past it.
 *
 * NOTHING IS ASKED FOR WHILE THE WINDOW MOVES. What is loaded is drawn as it
 * passes; prices are fetched once it has stood still for SETTLE.
 */
const FIRST = 22, SETTLE = 450, STEP = 110;
const H = 360, LEFT = 54, RIGHT = 14, STRIP = 84, BASE = 55, EDGE = 9;
const KINDS = [["all", "Both"], ["win", "Winners"], ["lose", "Losers"]];

export default function FlightPaths({ rows, onOpen, onMeasured }) {
  const [box, W] = useWidth();
  const [unit, setUnit, canR] = useUnit(rows, { needsReading: false });
  const measuring = useMeasuring();
  const history = useMemo(() => historyOf(rows, unit), [rows, unit]);
  const { list } = history, n = list.length;

  const [sizeId, setSize, showSize] = usePicChoice("paths-size");
  const size = sizeId === "all" ? Infinity : Number(sizeId);
  const [at, setAt] = useState(null);                   // null is the latest
  const [picked, setPicked] = usePicChoice("paths-kind");
  const win = windowAt(n, size, at);
  const oneKind = list.every((e) => e.v > 0) || list.every((e) => !(e.v > 0));
  const kind = oneKind ? "all" : picked;
  const [sel, setSel] = useState(null);
  const [over, setOver] = useState(null);
  const hot = over ?? sel;
  const [sessions, setSessions] = usePicChoice("paths-sessions");

  /* ---- prices ------------------------------------------------------- */

  const [arrived, setArrived] = useState(0);             // counts what came in
  const [load, setLoad] = useState({ key: null, stopped: null });
  const [attempt, setAttempt] = useState(0);
  const quiet = useMemo(() => quietList(list), [list]);
  const everything = win.to - win.from > WINDOWS[2];
  const need = useMemo(() => (everything ? [] : list.slice(win.from, win.to).filter((e) => !e.gap).map((e) => e.t)),
    [list, win.from, win.to, everything]);
  /* As strings: new rows with the same trades in them must not ask again. */
  const key = `${attempt}|${need.map((t) => `${t.id}:${t.entry_date}:${t.exit_date}`).join()}`;
  const quietKey = `${attempt}|${quiet.map((t) => `${t.id}:${t.entry_date}:${t.exit_date}`).join()}`;
  const [fill, setFill] = useState({ key: null, stopped: null });

  const moving = useRef(false);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (playing || measuring) return undefined;
    let alive = true;
    const go = () => loadFlightBars(need, { alive: () => alive, onBatch: () => alive && setArrived((v) => v + 1) })
      .then((stopped) => { if (alive) setLoad({ key, stopped }); });
    /* The first window at once; one it was moved to when it has settled. */
    const timer = setTimeout(go, moving.current ? SETTLE : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, playing, measuring]);   // eslint-disable-line react-hooks/exhaustive-deps
  const here = load.key === key;

  const started = load.key != null;
  useEffect(() => {
    if (!started || measuring) return undefined;
    let alive = true;
    loadFlightBars(quiet, { quiet: true, alive: () => alive, onBatch: () => alive && setArrived((v) => v + 1) })
      .then((stopped) => { if (alive) setFill({ key: quietKey, stopped }); });
    return () => { alive = false; };
  }, [quietKey, started, measuring]);   // eslint-disable-line react-hooks/exhaustive-deps
  const filled = fill.key === quietKey;
  const stopped = (here && load.stopped) || (filled && fill.stopped) || null;

  /* ---- paths -------------------------------------------------------- */

  const flights = useMemo(() => {
    const m = new Map();
    for (const e of list) {
      const bars = e.gap ? null : barsOf(e.t);
      if (!bars) continue;
      const closes = pctCloses(e.t, bars), f = flightOf(e.t, closes, unit);
      if (f) m.set(e.id, { ...f, v: e.v, best: Math.max(...f.pts.map((p) => p[1])) });
      else if (closes?.length === 0) m.set(e.id, "mismatch");
    }
    return m;
  }, [list, unit, arrived]);   // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => pathCounts(history, win, kind, flights, everything ? !filled : !here),
    [history, win.from, win.to, kind, flights, everything, filled, here]);   // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = useMemo(() => counts.drawn.map((e) => flights.get(e.id)), [counts, flights]);
  const unread = useMemo(() => tradePoints(rows, unit), [rows, unit]);

  const typical = useMemo(() => {
    const all = quiet.map((t) => ({ t, v: list.find((e) => e.id === t.id)?.v }));
    return [["win", "winner"], ["lose", "loser"]].map(([k, name]) => {
      const of = all.filter((e) => isKind(e.v, k)), have = of.map((e) => flights.get(e.t.id)).filter((f) => f && f !== "mismatch");
      return { k, name, of: of.length, n: have.length, have };
    });
  }, [quiet, list, flights]);

  /* ---- the scale ---------------------------------------------------- */

  const longest = Math.max(2, ...[...flights.values()].filter((f) => f !== "mismatch").map((f) => f.sessions));
  /* Only where there is more to see: its button is not there otherwise. */
  const long = sessions === "all" && longest > FIRST;
  const days = long ? Math.max(2, axisRange([...flights.values()].filter((f) => f !== "mismatch").map((f) => f.sessions)).hi) : Math.min(FIRST, longest);
  const lines = useMemo(() => typical.map((l) => ({ ...l, pts: typicalLine(l.have, Math.round(days)) })), [typical, days]);
  const g = useMemo(() => {
    if (!W || !flights.size) return null;
    /* Over every path loaded, not the window's, so it holds still while the
       window slides. A few closes far out are let go off the top. */
    const v = [...flights.values()].flatMap((f) => (f === "mismatch" ? [] : f.pts.filter((p) => p[0] <= days).map((p) => p[1]))).sort((a, b) => a - b);
    const least = unit === "r" ? [-1.8, 3] : [-12, 20];
    const h = flights.get(hot), mine = h && h !== "mismatch" ? h.pts.filter((p) => p[0] <= days).map((p) => p[1]) : [];
    const hi = Math.max(least[1], v[Math.floor(v.length * 0.985)] ?? 0, ...mine) * 1.06;
    const lo = Math.min(least[0], v[Math.floor(v.length * 0.01)] ?? 0, ...mine) * 1.1;
    return { hi, lo, x: (s) => LEFT + (s / days) * (W - LEFT - RIGHT), y: (r) => 12 + ((hi - r) / (hi - lo)) * (H - 44),
             yt: ticks(lo, hi, 6) };
  }, [W, flights, days, unit, hot]);
  const line = (pts) => pts.map(([s, v]) => `${g.x(s).toFixed(1)},${g.y(v).toFixed(1)}`).join(" ");

  /* ---- the target --------------------------------------------------- */

  const range = useMemo(() => targetRange(drawn), [drawn]);
  const [tg, setTg] = useState(null);
  const target = range && tg != null && tg < range.max ? tg : null;
  /* Said to the notch: 2.25% shown as 2.3% is not the target being tested. */
  const targetText = () => inUnit(target, unit, Math.max(unit === "r" ? 2 : 1, (String(range.step).split(".")[1] || "").length));
  const result = targetResult(drawn, target, unit), own = targetResult(drawn, null, unit);
  const tone = (v) => (v < 0 ? "neg" : "pos");
  const each = unit === "r" ? "in all" : "a trade";

  /* ---- moving the window -------------------------------------------- */

  const move = (to) => { moving.current = true; setPlaying(false); setSel(null); setOver(null); setAt(to); };
  const resize = (next) => {
    moving.current = true;
    setPlaying(false); setSel(null);
    setSize(next === Infinity ? "all" : String(next));
    setAt(win.to >= n ? null : win.to - Math.min(next, n));       // its right-hand end stays put
  };
  const play = () => {
    if (playing) { setPlaying(false); return; }
    moving.current = true;
    setSel(null); setOver(null);
    const w = Math.min(everything || win.last === 0 ? 20 : size, n);
    if (w !== size) showSize(String(w));                // the playing's doing, not a choice
    if (calm() || n <= w) { setAt(null); return; }
    if (win.to >= n || everything) setAt(0);
    setPlaying(true);
  };
  const lastAt = Math.max(0, n - Math.min(size, n));
  useEffect(() => {
    if (!playing) return undefined;
    /* A long history in bigger steps, so it never runs past twenty seconds. */
    const by = Math.max(1, Math.ceil(lastAt / 180));
    let raf, t0 = null, start = null;
    const step = (t) => {
      t0 ??= t;
      setAt((v) => {
        start ??= v ?? 0;
        return Math.min(lastAt, start + Math.floor((t - t0) / STEP) * by);
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, lastAt]);
  useEffect(() => { if (playing && at != null && at >= lastAt) { setPlaying(false); setAt(null); } }, [playing, at, lastAt]);

  const wide = Math.max(1, W - EDGE * 2), q = wide / Math.max(1, n);
  const dragging = useRef(null);
  const grab = (e) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - EDGE;
    if (e.type === "pointerdown") {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a click still lands */ }
      /* Inside the window it is carried from where it was held; anywhere else
         it is centred on the click. */
      const inside = px >= win.from * q && px <= win.to * q;
      dragging.current = inside ? px / q - win.from : (win.to - win.from) / 2;
      if (inside) return;
    } else if (dragging.current == null) return;
    move(px / q - dragging.current);
  };

  /* Two shapes for the whole history: twelve hundred bars that never move. */
  const bars = useMemo(() => {
    const up = Math.sqrt(Math.max(0, ...list.map((e) => e.v))), down = Math.sqrt(Math.max(0, ...list.map((e) => -e.v)));
    const k = Math.min(up ? (BASE - 3) / up : Infinity, down ? (STRIP - BASE - 3) / down : Infinity);
    const bar = (e, i) => {
      const h = Math.max(2, Math.sqrt(Math.abs(e.v)) * k), x = EDGE + i * q + Math.min(0.6, q * 0.1), w = Math.max(0.6, q - Math.min(1.2, q * 0.2));
      return `M${x.toFixed(2)} ${BASE}h${w.toFixed(2)}v${(e.v > 0 ? -h : h).toFixed(1)}h${(-w).toFixed(2)}z`;
    };
    return { win: list.map((e, i) => (e.v > 0 ? bar(e, i) : "")).join(""), lose: list.map((e, i) => (e.v > 0 ? "" : bar(e, i))).join(""), bar };
  }, [list, q]);

  /* ---- words -------------------------------------------------------- */

  const inWin = list.slice(win.from, win.to), shownIn = inWin.filter((e) => isKind(e.v, kind));
  const tally = tallyOf(shownIn, unit);
  const f = flights.get(hot), told = f && f !== "mismatch" ? f : null;
  const named = told && g ? (() => {
    const s = Math.min(days, told.pts[told.pts.length - 1][0]), v = told.pts[Math.min(told.pts.length - 1, Math.floor(s))][1];
    const x = g.x(s), w = told.symbol.length * 8.6, end = x + 12 + w > W - 2;
    return { x: end ? x - 10 : x + 11, y: clamp(g.y(v) + (end ? -12 : 4), 14, H - 40), end };
  })() : null;
  const order = drawn.map((d) => d.id);
  /* The picked trade, whatever line the mouse is over. */
  const mine = sel != null && flights.has(sel) && flights.get(sel) !== "mismatch" ? sel : null;
  const onKey = (e) => {
    /* The trade's own panel is open over this and has the keys. */
    if (document.querySelector(".modal")) return;
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (step && order.length) {
      e.preventDefault();
      const i = order.indexOf(sel);
      setOver(null);
      setSel(order[i < 0 ? (step > 0 ? 0 : order.length - 1) : clamp(i + step, 0, order.length - 1)]);
    } else if (e.key === "Enter" && mine) onOpen?.(mine);
    else if (e.key === "Escape") setSel(null);
  };
  const thin = drawn.length > 40 ? Math.max(0.1, 0.2 * Math.sqrt(80 / Math.max(80, drawn.length))) : 0.38;
  const busy = !stopped && !measuring && (!here || !filled);
  const past = drawn.filter((d) => g && d.pts.some((p) => p[0] <= days && p[1] > g.hi)).length;

  return (
    <TradeFrame heading="Every trade, from the moment you bought" unit={unit} canR={canR}
                setUnit={(u) => { setTg(null); setUnit(u); }}
                sub="Every closed trade on a strip, with a window you move.">
      {allOpen(rows) ? <OpenOnly /> : !n ? <p className="pic-q">None of these has a result to draw. The line below says why.</p> : (
        <>
          <div className="pic-say pic-say1" aria-live={playing ? "off" : "polite"}>
            {told ? (
              <p><b>{told.symbol}</b>: best <b>{inUnit(told.best, unit)}</b>, got out at <b>{inUnit(told.exit, unit)}</b> after {told.sessions} session{told.sessions === 1 ? "" : "s"}.
                {mine && <> <button type="button" className="pic-link" style={{ visibility: told.id === mine ? "visible" : "hidden" }}
                                    onClick={() => onOpen?.(mine)}>Open this trade</button></>}</p>
            ) : (
              <p><b>{win.to - win.from >= n ? `All ${n.toLocaleString("en-IN")}` : `Trades ${(win.from + 1).toLocaleString("en-IN")} to ${win.to.toLocaleString("en-IN")}`}</b>
                {kind !== "all" && `, the ${kind === "win" ? "winners" : "losers"}`}. {kind !== "lose" && `${tally.won} won`}{kind === "all" && ", "}{kind !== "win" && `${tally.lost} lost`}
                {tally.n > 0 && <>, <b className={tone(tally.sum)}>{inUnit(tally.sum, unit, 1)}</b> {unit === "r" ? "in total" : "a trade on average"}</>}.</p>
            )}
          </div>
          <div className="pic-tools" style={{ gap: "8px 14px", marginBottom: 10 }}>
            <button type="button" className="pic-btn" onClick={play}>{playing ? "Pause" : "Play my history"}</button>
            <span className="pic-set" role="group" aria-label="How many trades">
              {[...WINDOWS.map((v) => [v, v === 10 ? "10 trades" : String(v)]), [Infinity, "All"]].map(([v, name]) => (
                <button key={name} type="button" className="pic-btn pic-tog" aria-pressed={size === v} onClick={() => resize(v)}>{name}</button>
              ))}
            </span>
            {!oneKind && (
              <span className="pic-set" role="group" aria-label="Which trades">
                {KINDS.map(([id, name]) => (
                  <button key={id} type="button" className="pic-btn pic-tog" aria-pressed={kind === id}
                          onClick={() => { setSel(null); setPicked(id); }}>{name}</button>
                ))}
              </span>
            )}
            {longest > FIRST && <button type="button" className="pic-btn pic-tog" aria-pressed={long} onClick={() => setSessions(long ? "first" : "all")}>All sessions</button>}
          </div>
        </>
      )}
      <div ref={box}>
        {n > 0 && W > 0 && !allOpen(rows) && (
          <>
            {!g ? <p className="pic-q" role="status" style={{ minHeight: here ? 0 : H }}>{here ? stopped || "None of these can be drawn. The line below says why." : "Reading daily prices…"}</p> : (
              <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} className="pic-map" role="slider" tabIndex={0} onKeyDown={onKey}
                   aria-label="Paths of the chosen trades. The arrow keys move between them, Enter opens the picked one, Escape lets go."
                   aria-valuemin={0} aria-valuemax={order.length} aria-valuenow={order.indexOf(sel) + 1}
                   aria-valuetext={told ? `${told.symbol}: best ${inUnit(told.best, unit)}, got out at ${inUnit(told.exit, unit)} after ${told.sessions} sessions` : "none picked"}
                   onPointerLeave={() => setOver(null)} onClick={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
                <defs><clipPath id="pic-sky"><rect x={LEFT} y="0" width={W - LEFT} height={H - 28} /></clipPath></defs>
                {unit === "r" && <rect x={LEFT} y={g.y(-1)} width={W - LEFT} height={Math.max(0, H - 30 - g.y(-1))} pointerEvents="none"
                                       style={{ fill: "color-mix(in srgb, var(--short) 13%, var(--card))" }} />}
                {g.yt.map((v) => (
                  <g key={v} pointerEvents="none">
                    <line x1={LEFT} x2={W} y1={g.y(v)} y2={g.y(v)} stroke={v === 0 ? "var(--ink3)" : "var(--rule)"} />
                    <text x={LEFT - 8} y={g.y(v) + 4} textAnchor="end">{v === 0 ? "Entry" : inUnit(v, unit, Number.isInteger(v) ? 0 : 1)}</text>
                  </g>
                ))}
                <text x={LEFT} y={H - 8}>Bought</text>
                {(long ? ticks(0, days, W < 620 ? 3 : 6) : ticks(0, days, 5)).filter((d) => d > 0 && Number.isInteger(d) && g.x(d) > LEFT + 50).map((d, i, all) => {
                  /* The word on the last alone where it would not fit on each. */
                  const word = W >= 620 || i === all.length - 1 ? `${d} sessions` : `${d}`;
                  const half = word.length * 3.6, edge = g.x(d) + half > W;
                  return <text key={d} x={edge ? W - 2 : g.x(d)} y={H - 8} textAnchor={edge ? "end" : "middle"}>{word}</text>;
                })}
                <g clipPath="url(#pic-sky)">
                  {[...drawn].sort((a, b) => (a.id === hot) - (b.id === hot)).map((d) => {
                    const out = atTarget(d, target), on = d.id === hot, last = d.pts[out.at];
                    const c = out.value < 0 ? "var(--short)" : "var(--long)", op = on ? 1 : told ? 0.12 : thin;
                    const path = line([...d.pts.slice(0, out.at), [last[0], out.value]]);
                    return (
                      <g key={d.id} className="pic-hit" onClick={() => setSel(sel === d.id ? null : d.id)}
                         onPointerEnter={(e) => { if (e.pointerType === "mouse" && !playing) setOver(d.id); }}>
                        {out.hit && <polyline points={line(d.pts.slice(out.at))} fill="none" stroke="var(--ink3)" strokeWidth="1.4" strokeDasharray="3 4" opacity={op * 0.8} />}
                        <polyline points={path} fill="none" stroke={c} strokeWidth={on ? 3 : 1.4} strokeLinejoin="round" opacity={op} />
                        <circle cx={g.x(last[0])} cy={g.y(out.value)} r={on ? 6 : drawn.length > 60 ? 2.5 : 3.5} fill={c} opacity={on ? 1 : Math.min(1, op + 0.2)} />
                        <polyline points={path} fill="none" stroke="transparent" strokeWidth="12" />
                      </g>
                    );
                  })}
                  {lines.filter((l) => l.pts).map((l) => (
                    <polyline key={l.k} points={line(l.pts)} fill="none" stroke={l.k === "win" ? "var(--long)" : "var(--short)"} strokeWidth="4.5"
                              strokeLinejoin="round" pointerEvents="none" opacity={told ? 0.35 : 1} />
                  ))}
                </g>
                {target != null && target < g.hi && <line x1={LEFT} x2={W} y1={g.y(target)} y2={g.y(target)} stroke="var(--brass)" strokeWidth="2" strokeDasharray="8 5" pointerEvents="none" />}
                {named && <text className="pic-name pic-halo" x={named.x} y={named.y} textAnchor={named.end ? "end" : "start"} pointerEvents="none">{told.symbol}</text>}
              </svg>
            )}
            <div className="pic-keys pic-q" style={{ margin: "8px 0" }}>
              {lines.map((l) => (
                <span key={l.k} style={{ color: l.k === "win" ? "var(--long)" : "var(--short)" }}>
                  {l.pts ? <><i className="pic-k-line" />your typical {l.name}, from {l.n < l.of && (!filled || fill.stopped) ? `${l.n} of ${l.of} trades so far` : `${l.n} trades`}</>
                    : `no typical ${l.name} yet: ${l.n} trade${l.n === 1 ? "" : "s"}, and it takes ${TYPICAL}`}
                </span>
              ))}
              <span>Thin lines: the trades you picked. Click one</span>
            </div>
            <svg viewBox={`0 0 ${W} ${STRIP}`} className="pic-strip" style={{ height: STRIP }} aria-hidden="true"
                 onPointerDown={grab} onPointerMove={grab} onPointerUp={() => { dragging.current = null; }} onPointerCancel={() => { dragging.current = null; }}>
              <defs><clipPath id="pic-win"><rect x={EDGE + win.from * q} y="0" width={(win.to - win.from) * q} height={STRIP} /></clipPath></defs>
              <rect width={W} height={STRIP} fill="transparent" />
              <rect x={EDGE + win.from * q} y="0.5" width={Math.max(3, (win.to - win.from) * q)} height={STRIP - 1} strokeOpacity=".5"
                    style={{ fill: "color-mix(in srgb, var(--stall) 16%, var(--card))", stroke: "var(--stall)" }} />
              <path d={bars.win} fill="var(--long)" opacity=".28" /><path d={bars.lose} fill="var(--short)" opacity=".28" />
              <g clipPath="url(#pic-win)">
                {kind !== "lose" && <path d={bars.win} fill="var(--long)" opacity=".8" />}
                {kind !== "win" && <path d={bars.lose} fill="var(--short)" opacity=".8" />}
              </g>
              {told && <path d={bars.bar(list.find((e) => e.id === told.id), list.findIndex((e) => e.id === told.id))} fill="var(--ink)" />}
            </svg>
            <input className="pic-range" type="range" min="0" max={Math.max(1, win.last)} value={win.last ? win.from : 1} disabled={!win.last}
                   aria-label="Move through your trades" aria-valuetext={`Trades ${win.from + 1} to ${win.to}`}
                   onChange={(e) => move(Number(e.target.value))} />
            <div className="pic-ends pic-q"><span>First trade</span><span className="pic-mid">Every closed trade, one bar each</span><span>Latest</span></div>
            {drawn.length > 0 && (
              <div className="pic-bar">
                {range && (
                  <label style={{ flex: "1 1 230px" }}>
                    Sell the lot at a target of <b className="pic-m">{target == null ? "none" : targetText()}</b>
                    <input className="pic-range" type="range" min={range.min} max={range.max} step={range.step}
                           value={target ?? range.max} aria-valuetext={target == null ? "no target" : targetText()}
                           onChange={(e) => setTg(Number(e.target.value))} />
                  </label>
                )}
                <span><span className="pic-q">You got</span> <b className={`pic-m ${tone(own)}`}>{inUnit(own, unit)}</b> <span className="pic-q">{each}</span></span>
                <span aria-live="polite"><span className="pic-q">With this target</span> <span className={`pic-big ${tone(result)}`}>{inUnit(result, unit)}</span> <span className="pic-q">{each}</span></span>
                <span className="pic-note">The {drawn.length === 1 ? "trade" : `${drawn.length.toLocaleString("en-IN")} trades`} drawn. Equal weight, before charges</span>
              </div>
            )}
          </>
        )}
      </div>
      {n > 0 && (stopped || busy) && (
        <p className="pic-foot" role="status">
          {stopped ? <>{stopped} What arrived is drawn. <button type="button" className="pic-link" onClick={() => { askAgain(); setAttempt((v) => v + 1); }}>Try again</button></>
            : playing ? " " : here ? "Filling in the rest of your history quietly…" : "Reading daily prices…"}
        </p>
      )}
      <TradesFoot rows={rows} unit={unit} onMeasured={onMeasured} counts={counts} measure={unread}
                  note={past ? ` ${past} go${past === 1 ? "es" : ""} off the top of the scale; click one to see all of it.` : ""} />
      <style jsx global>{`
        .pic-map:focus { outline: none; }
        .pic-map:focus-visible { outline: 2px solid var(--brass); outline-offset: 2px; }
        .pic-say { font-size: 18px; line-height: 1.4; min-height: 52px; }
        .pic-say1 { min-height: 32px; }
        .pic-set { display: inline-flex; flex-wrap: wrap; gap: 8px; }
        .pic-tog[aria-pressed="true"] { background: var(--ink); border-color: var(--ink); color: var(--card); }
        .pic-keys { display: flex; flex-wrap: wrap; gap: 4px 18px; font-size: 13px; }
        .pic-k-line { display: inline-block; width: 16px; margin-right: 6px; border-top: 3px solid; vertical-align: middle; }
        .pic-strip { cursor: pointer; touch-action: pan-y; }
        .pic-ends { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; }
        .pic-range { display: block; width: 100%; height: 36px; margin: 0; accent-color: var(--ink); }
        @media (max-width: 600px) { .pic-mid { display: none; } }
      `}</style>
    </TradeFrame>
  );
}
