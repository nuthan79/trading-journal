"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pctCloses } from "@/lib/path";
import { latestFlights, flightOf, atTarget, targetResult, targetRange, axisRange, ticks, placeLabels,
         tradesLine, inUnit } from "@/lib/pictures";
import { loadFlightBars, barsOf } from "@/lib/flightBars";
import { useWidth, calm } from "./parts";
import TradeFrame, { useUnit, allOpen, OpenOnly } from "./TradeFrame";

/**
 * The latest closed trades as lines from the day they were bought, all from
 * one point, so their shapes can be compared whatever they cost.
 *
 * THE TARGET IS A QUESTION, NOT ADVICE: what these trades would have come to
 * had each been sold at its first close at or past it. The whole answer is on
 * screen — which lines are cut, and what the trades that never got there did.
 */
const PLAY_MS = 5000;

export default function FlightPaths({ rows }) {
  const [box, W] = useWidth();
  const [unit, setUnit, canR] = useUnit(rows, { needsReading: false });
  const picked = useMemo(() => latestFlights(rows, unit), [rows, unit]);

  /* Which twenty, as a string: a new `rows` with the same trades in it must
     not fetch or start the animation again. */
  const need = picked.draw.map((t) => `${t.id}:${t.entry_date}:${t.exit_date}`).join();
  const [got, setGot] = useState({ need: null, stopped: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!picked.draw.length) { setGot({ need, stopped: null }); return undefined; }
    loadFlightBars(picked.draw).then((stopped) => { if (alive) setGot({ need, stopped }); });
    return () => { alive = false; };
  }, [need, attempt]);   // eslint-disable-line react-hooks/exhaustive-deps
  const loaded = got.need === need;

  const { flights, counts } = useMemo(() => {
    const why = { ...picked.why }, list = [];
    for (const t of loaded ? picked.draw : []) {
      const closes = pctCloses(t, barsOf(t));
      const f = flightOf(t, closes, unit);
      if (f) list.push(f);
      else { const k = closes?.length === 0 ? "mismatch" : "waiting"; why[k] = (why[k] || 0) + 1; }
    }
    return { flights: list, counts: { shown: list.length, why, total: picked.total, older: picked.older } };
  }, [picked, loaded, unit, got]);

  const range = useMemo(() => targetRange(flights), [flights]);
  const [tg, setTg] = useState(null);
  const target = range && tg != null && tg < range.max ? tg : null;
  /* Said to the notch: 2.25% shown as 2.3% is not the target being tested. */
  const targetText = () => inUnit(target, unit, Math.max(unit === "r" ? 2 : 1, (String(range.step).split(".")[1] || "").length));
  const [hot, setHot] = useState(null);
  const pick = (id) => setHot((h) => (h === id ? null : id));

  /* How much of the picture has been drawn, 0 to 1. */
  const [seen, setSeen] = useState(1);
  const raf = useRef(0);
  const play = useCallback(() => {
    cancelAnimationFrame(raf.current);
    setHot(null);
    if (calm()) { setSeen(1); return; }
    let t0 = null;
    const step = (t) => {
      t0 ??= t;
      const p = Math.min(1, (t - t0) / PLAY_MS);
      setSeen(p);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    setSeen(0);
    raf.current = requestAnimationFrame(step);
  }, []);
  const ready = loaded && flights.length > 0 && W > 0;
  useEffect(() => { if (ready) play(); return () => cancelAnimationFrame(raf.current); }, [ready, need, play]);

  const H = 470, left = 56, right = 84;
  const g = useMemo(() => {
    if (!W || !flights.length) return null;
    const least = unit === "r" ? 1.15 : 5;
    const days = Math.max(2, axisRange(flights.map((f) => f.sessions)).hi);
    /* One best and one worst a trade, not every close: a trade held two years
       has more closes than the other nineteen together. */
    const v = axisRange(flights.flatMap((f) => { const all = f.pts.map((p) => p[1]); return [Math.max(...all), Math.min(...all)]; }), { min: -least, max: unit === "r" ? 0.5 : 5 });
    const lo = v.lo * 1.05, hi = v.hi * 1.05;
    return {
      days, lo, hi,
      x: (d) => left + (Math.min(d, days) / days) * (W - left - right),
      y: (r) => 16 + ((hi - Math.max(lo, Math.min(hi, r))) / (hi - lo)) * (H - 50),
      raw: (d) => left + (d / days) * (W - left - right),
      free: (r) => 16 + ((hi - r) / (hi - lo)) * (H - 50),
      yt: ticks(lo, hi, 6), xt: ticks(0, days, W < 520 ? 3 : 5).filter((d) => d > 0 && Number.isInteger(d)),
    };
  }, [W, flights, unit]);

  const drawn = useMemo(() => (g ? flights.map((f) => {
    const out = atTarget(f, target), last = f.pts[out.at];
    const tip = [last[0], out.value];
    return { f, out, tip, off: tip[0] > g.days || tip[1] > g.hi || tip[1] < g.lo };
  }) : []), [g, flights, target]);
  const names = useMemo(() => (g ? placeLabels(
    [...drawn].sort((a, b) => Number(b.off) - Number(a.off) || b.tip[0] - a.tip[0]).map(({ f, tip, off }) => ({
      id: f.id, x: g.x(tip[0]), y: g.y(tip[1]), r: 6, must: f.id === hot,
      text: off ? `${f.symbol} ${inUnit(tip[1], unit, 0)}` : f.symbol,
    })), { width: W, height: H - 26, left, top: 0 }) : new Map()), [g, drawn, hot, W, unit]);

  const upTo = g ? seen * g.days : 0;
  const line = (pts) => pts.filter((p) => p[0] <= upTo || seen >= 1)
    .map((p) => `${g.raw(p[0]).toFixed(1)},${g.free(p[1]).toFixed(1)}`).join(" ");
  const far = drawn.filter((d) => d.f.sessions > (g?.days ?? 0)).length;
  const result = targetResult(flights, target, unit), own = targetResult(flights, null, unit);
  const tone = (v) => (v < 0 ? "neg" : "pos");
  const each = unit === "r" ? "in all" : "a trade";

  return (
    <TradeFrame heading="Every trade, from the moment you bought" unit={unit} canR={canR}
                setUnit={(u) => { setTg(null); setUnit(u); }}
                sub={`Your latest ${picked.latest > 1 ? `${picked.latest} ` : ""}closed trades. Press Play, then drag the target and watch the result change.`}>
      {allOpen(rows) ? <OpenOnly /> : (
        <div className="pic-two">
          <div>
            <div ref={box}>
              {!loaded && <p className="pic-q" role="status" style={{ minHeight: H }}>Reading daily prices…</p>}
              {loaded && !flights.length && (
                <p className="pic-q">{got.stopped || "None of these can be drawn. The line below says why."}</p>
              )}
              {g && loaded && (
                <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="group" aria-label={`Each trade's path in ${unit === "r" ? "R" : "per cent"}`}>
                  <defs><clipPath id="pic-sky"><rect x={left} y="0" width={W - left - right + 1} height={H - 34} /></clipPath></defs>
                  {unit === "r" && g.lo < -1 && (
                    <rect x={left} y={g.y(-1)} width={W - left - right} height={g.y(g.lo) - g.y(-1)}
                          style={{ fill: "color-mix(in srgb, var(--short) 12%, var(--card))" }} />
                  )}
                  {g.yt.map((v) => {
                    const stop = unit === "r" && v === -1;
                    return (
                      <g key={v}>
                        <line x1={left} x2={W - right} y1={g.y(v)} y2={g.y(v)}
                              stroke={v === 0 ? "var(--ink)" : stop ? "var(--short)" : "var(--rule)"} />
                        <text x={left - 8} y={g.y(v) + 4} textAnchor="end">
                          {v === 0 ? "Entry" : stop ? "Stop" : inUnit(v, unit, Number.isInteger(v) ? 0 : 1)}
                        </text>
                      </g>
                    );
                  })}
                  <text x={left} y={H - 10}>Bought</text>
                  {g.xt.filter((d) => g.x(d) > left + 80).map((d) => <text key={d} x={g.x(d)} y={H - 10} textAnchor="middle">{d} sessions</text>)}
                  {drawn.map(({ f, out, tip }) => {
                    const done = seen >= 1 || upTo >= tip[0];
                    const dim = hot != null && hot !== f.id, on = hot === f.id;
                    const c = out.value < 0 ? "var(--short)" : "var(--long)";
                    const path = [...f.pts.slice(0, out.at), tip];
                    const n = names.get(f.id);
                    return (
                      <g key={f.id} opacity={dim ? 0.13 : 1} className="pic-hit" role="button" tabIndex={-1}
                         aria-label={`${f.symbol}, ${inUnit(out.value, unit)}`} onClick={() => pick(f.id)}>
                        <title>{`${f.symbol} · ${f.sessions} sessions · ${inUnit(f.exit, unit)}`}</title>
                        <g clipPath="url(#pic-sky)">
                          {out.hit && <polyline points={line(f.pts.slice(out.at))} fill="none" stroke="var(--ink3)" strokeWidth="2"
                                                strokeDasharray="3 4" opacity=".6" />}
                          <polyline points={line(path)} fill="none" stroke={c} strokeWidth={on ? 4 : 2} strokeLinejoin="round" />
                          <polyline points={line(path)} fill="none" stroke="transparent" strokeWidth="16" />
                        </g>
                        {done && <circle cx={g.x(tip[0])} cy={g.y(tip[1])} r="6" fill={c} stroke="var(--card)" strokeWidth="2" />}
                        {done && n && (hot == null || on) && (
                          <text className="pic-name pic-halo" x={n.x} y={n.y} textAnchor={n.anchor}>
                            {tip[0] > g.days || tip[1] > g.hi || tip[1] < g.lo ? `${f.symbol} ${inUnit(tip[1], unit, 0)}` : f.symbol}
                          </text>
                        )}
                      </g>
                    );
                  })}
                  {target != null && <line x1={left} x2={W - right} y1={g.y(target)} y2={g.y(target)}
                                           stroke="var(--brass)" strokeWidth="2" strokeDasharray="8 5" />}
                </svg>
              )}
            </div>
            {loaded && flights.length > 0 && (
              <div className="pic-bar">
                <button type="button" className="pic-btn" onClick={play}>Play</button>
                {range && (
                  <label style={{ flex: "1 1 230px" }}>
                    Sell the lot at a target of <b className="pic-m">{target == null ? "none" : targetText()}</b>
                    <input className="pic-range" type="range" min={range.min} max={range.max} step={range.step}
                           value={target ?? range.max} aria-valuetext={target == null ? "no target" : targetText()}
                           onChange={(e) => { cancelAnimationFrame(raf.current); setSeen(1); setTg(Number(e.target.value)); }} />
                  </label>
                )}
                <span><span className="pic-q">You got</span> <b className={`pic-m ${tone(own)}`}>{inUnit(own, unit)}</b> <span className="pic-q">{each}</span></span>
                <span aria-live="polite"><span className="pic-q">With this target</span> <span className={`pic-big ${tone(result)}`}>{inUnit(result, unit)}</span> <span className="pic-q">{each}</span></span>
                <span className="pic-note">Equal weight, before charges</span>
              </div>
            )}
          </div>
          {loaded && flights.length > 0 && (
            <div className="pic-list">
              {drawn.map(({ f, out }) => (
                <button key={f.id} type="button" className="pic-li" aria-pressed={hot === f.id} onClick={() => pick(f.id)}>
                  <b>{f.symbol}</b><span className={`pic-m ${tone(out.value)}`}>{inUnit(out.value, unit)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {loaded && got.stopped && flights.length > 0 && <p className="pic-foot">{got.stopped}</p>}
      {loaded && (got.stopped || counts.why.waiting > 0) && (
        <button type="button" className="pic-btn" style={{ marginTop: 10 }}
                onClick={() => { setGot({ need: null, stopped: null }); setAttempt((n) => n + 1); }}>Try again</button>
      )}
      {loaded && <p className="pic-foot">{tradesLine(counts)}{far ? ` ${far} held longer than the scale, set at its edge.` : ""}</p>}
      <style jsx global>{`
        .pic-two { display: grid; grid-template-columns: minmax(0, 1fr) 230px; gap: 26px; }
        .pic-two > div { min-width: 0; }
        .pic-li { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; min-height: 32px;
                  padding: 0 10px; border: 0; border-top: 1px solid var(--rule); background: none; color: inherit; font-size: 13px; }
        .pic-li b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pic-li:hover, .pic-li[aria-pressed="true"] { background: var(--rule); }
        .pic-li .pos { color: var(--long); } .pic-li .neg { color: var(--short); }
        .pic-range { display: block; width: 100%; height: 40px; margin: 0; accent-color: var(--ink); }
        @media (max-width: 900px) {
          .pic-two { grid-template-columns: minmax(0, 1fr); }
          .pic-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 14px; }
          .pic-li { min-height: 40px; }
        }
      `}</style>
    </TradeFrame>
  );
}
