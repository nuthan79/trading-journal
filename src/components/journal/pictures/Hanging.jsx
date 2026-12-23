"use client";

import { useMemo, useState } from "react";
import Money from "@/components/Money";
import { money, signedPct } from "@/lib/format";
import { holdingMarks, holdingsShown, holdingsLine, ifSold, axisRange, ticks, clamp, parkedLine } from "@/lib/pictures";
import { useWidth, press } from "./parts";

/**
 * Every holding as a column: as wide as what was invested, as tall as the
 * price has moved. Area is therefore money, which is what makes the big
 * losers look big however narrow the drop.
 *
 * PICKING ONE SELLS NOTHING. The bar says what a sale at the last price would
 * bring back; no trade is touched and nothing is written.
 */
const YEAR = 365, DEEP = -3;
const CH = 8.6;

export default function Hanging({ rows, capitalNow }) {
  const [box, W] = useWidth();
  const picture = useMemo(() => {
    const p = holdingsShown(holdingMarks(rows), "hanging");
    return { ...p, shown: [...p.shown].sort((a, b) => a.unrealised - b.unrealised) };
  }, [rows]);
  const { shown } = picture;
  const [cut, setCut] = useState(() => new Set());
  const toggle = (s) => setCut((c) => { const n = new Set(c); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const old = shown.filter((m) => m.days > YEAR), deep = shown.filter((m) => m.atR < DEEP);
  const pick = (ms) => setCut(new Set(ms.map((m) => m.symbol)));

  /* Once per set of rows: the walk behind it is over every day of the book. */
  const now = useMemo(() => capitalNow?.() || null, [rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  const picked = shown.filter((m) => cut.has(m.symbol));
  const sold = ifSold(picked, now);

  const H = 524, left = 48;
  const draw = useMemo(() => {
    if (!W || !shown.length) return null;
    const total = shown.reduce((a, m) => a + m.invested, 0);
    const gap = Math.min(3, (W - left) * 0.2 / shown.length);
    const wide = (W - left - gap * (shown.length - 1)) / (total || 1);
    let x = left;
    const cols = shown.map((m) => {
      const w = Math.max(total ? m.invested * wide : 1, 0.5);
      const c = { m, x, w, len: m.symbol.length * CH };
      c.name = w > c.len + 4 ? "flat" : w > 11 ? "up" : null;
      x += w + gap;
      return c;
    });
    const { lo, hi } = axisRange(shown.map((m) => m.changePct), { min: -5, max: 5 });
    /* The names stand on the far side of the line from their column, so the
       line sits low enough for the longest of them. */
    const need = (side) => Math.max(26, ...cols.filter((c) => c.name && (side > 0) === (c.m.changePct <= 0))
      .map((c) => (c.name === "up" ? c.len + 14 : 26)));
    const s0 = (H - 70) / (hi - lo);
    const z = Math.min(Math.max(hi * s0 + 26, need(1)), H - need(-1) - 30);
    const s = Math.min((z - 26) / hi, (H - z - 34) / -lo);
    return { cols, z, lo, hi, y: (v) => z - clamp(v, lo, hi) * s, grid: ticks(lo, hi, 5) };
  }, [W, shown]);

  const past = (m) => !!draw && (m.changePct > draw.hi + 1e-9 || m.changePct < draw.lo - 1e-9);
  const grey = shown.some((m) => !m.everyStop);

  return (
    <>
      <div className="pic-head"><div>
        <h2>The area is the money</h2>
        <p className="pic-q">Width is what you invested, height is how far price has moved. Dark is past the stop. Click a column to see what selling it would do.</p>
      </div></div>
      <div ref={box}>
        {draw && (
          <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="group" aria-label="Every holding as a column">
            {draw.grid.map((v) => (
              <g key={v}>
                <line x1={left} x2={W} y1={draw.y(v)} y2={draw.y(v)} stroke={v ? "var(--rule)" : "var(--ink)"} />
                <text x={left - 8} y={draw.y(v) + 4} textAnchor="end">{v > 0 ? "+" : v < 0 ? "−" : ""}{Math.abs(v)}%</text>
              </g>
            ))}
            {draw.cols.map(({ m, x, w, name }) => {
              const { z, y } = draw;
              const on = cut.has(m.symbol), up = m.changePct > 0, end = y(m.changePct);
              /* Light down to the stop, dark after it. A stop already moved
                 above entry has no light part: all of it is past the stop. */
              const stop = m.everyStop ? clamp(y(Math.min(m.stopPct, 0)), z, Math.max(z, end)) : null;
              const parked = past(m);
              const says = [w > 62 && money(m.unrealised), parked && w > 44 && signedPct(m.changePct, 0)].filter(Boolean).join(" · ");
              return (
                <g key={m.symbol} className="pic-hit pic-col"
                   {...press(`${m.symbol}, ${signedPct(m.changePct)}, ${money(m.unrealised)}`, () => toggle(m.symbol), on)}>
                  <title>{`${m.symbol} · ${signedPct(m.changePct)} · ${money(m.unrealised)} on ${money(m.invested)} invested${m.assumed ? " · stop assumed" : ""}`}</title>
                  <rect className="pic-wash" x={x - 1} y="0" width={w + 2} height={H} fill="transparent" />
                  <g opacity={on ? 0.16 : 1} className="pic-fade">
                    {up ? <rect x={x} y={end} width={w} height={z - end} fill="var(--long)" />
                      : stop == null ? <rect x={x} y={z} width={w} height={end - z} fill="var(--ink3)" />
                      : (
                        <>
                          <rect x={x} y={z} width={w} height={stop - z}
                                style={{ fill: "color-mix(in srgb, var(--short) 42%, var(--card))" }} />
                          <rect x={x} y={stop} width={w} height={Math.max(0, end - stop)} fill="var(--short)" />
                        </>
                      )}
                  </g>
                  <rect className="pic-ring" x={x + 0.75} y={Math.min(z, end)} width={Math.max(w - 1.5, 0.5)}
                        height={Math.max(Math.abs(end - z), 1)} fill="none"
                        stroke={on ? "var(--ink)" : "none"} strokeWidth="1.5" strokeDasharray="4 3" />
                  {name === "flat" && (
                    <text className="pic-name" x={x + w / 2} y={up ? z + 18 : z - 8} textAnchor="middle">{m.symbol}</text>
                  )}
                  {name === "up" && (
                    <text className="pic-name" textAnchor={up ? "end" : "start"}
                          transform={`translate(${x + w / 2 + 4} ${up ? z + 8 : z - 8}) rotate(-90)`}>{m.symbol}</text>
                  )}
                  {says && (
                    <text x={x + w / 2} y={up ? end - 8 : end + 18} textAnchor="middle"
                          style={{ fontWeight: 600, fill: up ? "var(--long)" : "var(--short)" }}>{says}</text>
                  )}
                </g>
              );
            })}
            {grey && <text x={W} y={H - 4} textAnchor="end">Grey: not every lot has a stop</text>}
          </svg>
        )}
      </div>
      {shown.length > 0 && (
        <>
          <div className="pic-tools" style={{ marginTop: 12 }}>
            <button type="button" className="pic-btn" disabled={!old.length} onClick={() => pick(old)}>Held over a year</button>
            <button type="button" className="pic-btn" disabled={!deep.length} onClick={() => pick(deep)}>Past −3R</button>
            <button type="button" className="pic-btn" disabled={!picked.length} onClick={() => pick([])}>Clear</button>
          </div>
          <div className="pic-bar" aria-live="polite">
            {!picked.length
              ? <span className="pic-q">Nothing picked yet. Click a column, or use a button above.</span>
              : (
                <>
                  <span className="pic-q">If you sold {picked.length === 1 ? picked[0].symbol : `these ${picked.length}`}</span>
                  <span><span className="pic-big"><Money v={sold.cash} /></span> <span className="pic-q">back in cash</span></span>
                  <span>
                    <span className={`pic-big ${sold.pnl < 0 ? "neg" : "pos"}`}><Money v={sold.pnl} /></span>
                    {" "}<span className="pic-q">{sold.pnl < 0 ? "loss" : "profit"} made real</span>
                  </span>
                  {Number.isFinite(sold.before) && Number.isFinite(sold.after) && (
                    <span>
                      <span className="pic-big">{Math.round(sold.before)}% → {Math.round(sold.after)}%</span>
                      {" "}<span className="pic-q">of capital in the market</span>
                    </span>
                  )}
                  {picked.some((m) => m.assumed) && <span className="pic-as">stop assumed</span>}
                  <span className="pic-note">Before charges and tax</span>
                </>
              )}
          </div>
        </>
      )}
      <p className="pic-foot">
        {holdingsLine(picture)}{parkedLine(shown.filter(past).map((m) => `${m.symbol} ${signedPct(m.changePct, 0)}`))}
      </p>
      <style jsx global>{`
        .pic-fade { transition: opacity 0.25s; }
        .pic-col:hover .pic-wash { fill: var(--ink); fill-opacity: 0.05; }
        .pic-col:focus-visible .pic-ring { stroke-dasharray: none; }
      `}</style>
    </>
  );
}
