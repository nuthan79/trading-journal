"use client";

import { useMemo, useState } from "react";
import { money, rfmt } from "@/lib/format";
import { FREE_AT_R } from "@/lib/path";
import { holdingMarks, holdingsShown, holdingsLine, fallBack, fallText, journeyAt, clearOf, laneTop,
         LANE_LO, LANE_MOST, clamp } from "@/lib/pictures";
import HoldingBar from "./HoldingBar";
import { useWidth, usePlay, press } from "./parts";

/**
 * One row a holding on one R scale, worst first: the high it reached, where
 * it stands now, and the fall between them.
 *
 * ROOM IS MADE FOR THE LABELS rather than found for them. The right of the
 * scale stops short of the card by the widest label, so there is always a
 * clear place beside the high; on a phone they go under the names instead.
 */
const ROW = 46, TOP = 38, CH = 7.4;

export default function Lanes({ rows }) {
  const [box, W] = useWidth();
  const picture = useMemo(() => {
    const p = holdingsShown(holdingMarks(rows), "lanes");
    return { ...p, shown: [...p.shown].sort((a, b) => a.atR - b.atR) };
  }, [rows]);
  const { shown } = picture;
  const [sel, setSel] = useState(null);
  const biggest = useMemo(() => [...shown].sort((a, b) => Math.abs(b.unrealised) - Math.abs(a.unrealised))[0], [shown]);
  const chosen = shown.find((m) => m.symbol === sel) || biggest;
  const [t, play] = usePlay(2600);

  const g = useMemo(() => {
    if (!W || !shown.length) return null;
    const small = W < 620, hi = laneTop(shown);
    const lanes = shown.map((m) => {
      const back = fallBack(m), high = m.highKnown ? m.highR : m.atR;
      return { m, back, high, text: fallText(back), offLeft: m.atR < LANE_LO, offRight: high > hi };
    });
    const longest = (f) => Math.max(0, ...lanes.map(f));
    const name = small ? 96 : clamp(longest((l) => l.m.symbol.length) * 8.6 + 14, 90, 150);
    const lead = lanes.some((l) => l.offLeft) ? 58 : 12;
    /* What stands right of the furthest mark: its label, and its figure when
       it is past the end. */
    const tail = lanes.some((l) => l.offRight) ? 62 : 0;
    const room = small ? Math.max(14, tail) : 20 + tail + longest((l) => l.text.length) * CH;
    const per = (W - name - lead - room) / (hi - LANE_LO);
    const x = (r) => name + lead + (clamp(r, LANE_LO, hi) - LANE_LO) * per;
    const lines = [-1, 0, FREE_AT_R].map(x);
    for (const l of lanes) {
      const figure = l.offRight ? `${rfmt(l.high).replace(/(\.\d)\d/, "$1")}` : "";
      l.side = small ? figure : [figure, l.text].filter(Boolean).join(" · ");
      l.w = l.side.length * CH;
      l.at = clearOf(x(l.high) + (l.back.state === "top" ? 17 : l.high === l.m.atR ? 13 : 12), l.w, lines);
    }
    return { small, x, per, lanes, name, H: TOP + ROW * lanes.length + 1 };
  }, [W, shown]);

  const base = TOP + ROW * shown.length;
  const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  return (
    <>
      <div className="pic-head"><div>
        <h2>Where every holding stands, in R</h2>
        <p className="pic-q">The highest point each holding reached, and how far it has fallen back.</p>
      </div></div>
      {shown.length > 0 && (
        <div className="pic-tools" style={{ gap: "8px 16px", marginBottom: 6 }}>
          <button type="button" className="pic-btn" onClick={play}>Play the journey</button>
          <span className="pic-q pic-keys">
            <span><i className="pic-k-ring" />highest point</span>
            <span><i className="pic-k-dot" />now</span>
            <span><i className="pic-k-arc" />fallen back</span>
          </span>
        </div>
      )}
      <div ref={box}>
        {g && (
          <svg viewBox={`0 0 ${W} ${g.H}`} style={{ height: g.H }} role="group" aria-label="Holdings with their highest point and fall back">
            <rect x={g.name} y={TOP} width={g.x(-1) - g.name} height={base - TOP} style={{ fill: "color-mix(in srgb, var(--short) 13%, var(--card))" }} />
            <rect x={g.x(FREE_AT_R)} y={TOP} width={W - g.x(FREE_AT_R)} height={base - TOP} style={{ fill: "color-mix(in srgb, var(--long) 12%, var(--card))" }} />
            {[[-1, "Stop"], [0, "Entry"], [FREE_AT_R, "Protect it"]].map(([v, name], i) => {
              /* Side by side where there is room; on a narrow scale Stop
                 stands left of its line and Entry right, clear of each other. */
              const tight = g.per < 40;
              if (tight && v > 0 && g.per * FREE_AT_R < 44) return null;
              return (
                <text key={name} x={g.x(v) + (tight ? (i ? 3 : -3) : 0)} y={26} textAnchor={!tight ? "middle" : i ? "start" : "end"}>{name}</text>
              );
            })}
            {[[-1, "var(--short)"], [0, "var(--ink3)"], [FREE_AT_R, "var(--ink3)"]].map(([v, c]) => (
              <line key={v} x1={g.x(v)} x2={g.x(v)} y1={TOP} y2={base} stroke={c} pointerEvents="none" />
            ))}
            {g.lanes.map(({ m, back, high, text, side, at, offLeft }, i) => {
              const top = TOP + ROW * i, y = top + 30;
              const v = journeyAt(high, m.atR, t), a = g.x(high), b = g.x(v);
              const c = m.atR < 0 ? "var(--short)" : "var(--long)", dot = v < 0 ? "var(--short)" : "var(--long)";
              const fallen = back.state === "gave" || back.state === "fell";
              const arc = fallen && t > 0.45 && a - b > 16;
              const lift = y - Math.min(24, 8 + (a - b) * 0.12) - 8;
              const on = chosen?.symbol === m.symbol;
              return (
                <g key={m.symbol} className="pic-hit"
                   {...press(`${m.symbol}, now ${rfmt(m.atR)}, ${m.highKnown ? `high ${rfmt(m.highR)}, ${text}` : "no high recorded yet"}, ${money(m.unrealised)}`, () => setSel(m.symbol), on)}>
                  <rect className="pic-ring" x="0.5" y={top + 0.5} width={W - 1} height={ROW - 1} strokeWidth="0"
                        style={{ fill: on ? "color-mix(in srgb, var(--ink) 7%, transparent)" : "transparent" }} />
                  <line x1="0" x2={W} y1={top} y2={top} stroke="var(--rule)" />
                  <text className="pic-name" x="4" y={g.small && text ? y - 6 : y + 4}>
                    {short(m.symbol, Math.floor((g.name - 6) / 8.6))}<title>{m.symbol}</title>
                  </text>
                  {g.small && text && <text className="pic-sub" x="4" y={y + 10}>{text}</text>}
                  <line x1={g.x(0)} x2={b} y1={y} y2={y} stroke={c} strokeWidth="3" opacity=".5" />
                  {back.state === "top" && t >= 0.45 && <circle cx={a} cy={y} r="11" fill="none" stroke="var(--long)" strokeWidth="2" />}
                  {arc && (
                    <g fill="none" stroke={c}>
                      <path d={`M${a} ${y - 7}Q${(a + b) / 2} ${lift} ${b} ${y - 9}`} strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" />
                      <path d={`M${b + 7} ${y - 15}L${b} ${y - 9}L${b + 8} ${y - 6}`} strokeWidth="1.5" />
                    </g>
                  )}
                  <circle cx={b} cy={y} r="7" fill={dot} />
                  {fallen && t >= 0.45 && <circle cx={a} cy={y} r="5" fill="var(--card)" stroke="var(--long)" strokeWidth="2" />}
                  {t >= 1 && side && <text x={at} y={y + 4}>{side}</text>}
                  {t >= 1 && offLeft && <text x={g.x(LANE_LO) - 13} y={y + 4} textAnchor="end" style={{ fill: "var(--short)" }}>{rfmt(m.atR).replace(/(\.\d)\d/, "$1")}</text>}
                </g>
              );
            })}
            <line x1="0" x2={W} y1={base} y2={base} stroke="var(--rule)" />
          </svg>
        )}
      </div>
      {chosen ? <HoldingBar m={chosen} />
        : <p className="pic-q">None of these has a price and a stop on every buy, so there is no R to place them by.</p>}
      <p className="pic-foot">
        {holdingsLine(picture)}
        {g?.lanes.some((l) => l.offLeft || l.offRight) && ` The scale runs from ${LANE_LO}R to +${LANE_MOST}R at most; past it a holding is set at the edge with its figure.`}
      </p>
      <style jsx global>{`
        .pic-keys { display: inline-flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; }
        .pic-keys > span { display: inline-flex; align-items: center; gap: 6px; }
        .pic-k-ring { width: 10px; height: 10px; border: 2px solid var(--long); border-radius: 50%; }
        .pic-k-dot { width: 10px; height: 10px; background: var(--ink2); border-radius: 50%; }
        .pic-k-arc { width: 16px; border-top: 2px dotted var(--ink2); }
        .pic svg text.pic-sub { font-size: 12px; }
      `}</style>
    </>
  );
}
