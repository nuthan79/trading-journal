"use client";

import { useMemo, useState } from "react";
import Money from "@/components/Money";
import { money, rfmt } from "@/lib/format";
import { FREE_AT_R } from "@/lib/path";
import { holdingMarks, holdingsShown, holdingsLine, clamp } from "@/lib/pictures";
import HoldingBar from "./HoldingBar";

/** One row a holding on one R scale, worst first. The scale is fixed, so a
 *  book reads the same from one day to the next; past its ends the figure is
 *  printed beside the dot. */
const LO = -6, HI = 3;
const at = (r) => ((clamp(r, LO + 0.15, HI - 0.15) - LO) / (HI - LO)) * 100;
const place = (r) => ((r - LO) / (HI - LO)) * 100;

export default function Lanes({ rows }) {
  const picture = useMemo(() => {
    const p = holdingsShown(holdingMarks(rows), "lanes");
    return { ...p, shown: [...p.shown].sort((a, b) => a.atR - b.atR) };
  }, [rows]);
  const { shown } = picture;
  const [sel, setSel] = useState(null);
  const biggest = useMemo(() => [...shown].sort((a, b) => Math.abs(b.unrealised) - Math.abs(a.unrealised))[0], [shown]);
  const chosen = shown.find((m) => m.symbol === sel) || biggest;
  const most = Math.max(...shown.map((m) => Math.abs(m.unrealised)), 1);

  return (
    <>
      <h2 style={{ marginBottom: 10 }}>Where every holding stands, in R</h2>
      {shown.length > 0 && (
        <div className="pic-lane pic-q" style={{ height: 38 }} aria-hidden="true">
          <span />
          <span className="pic-laxis">
            {[[-1, "Stop", "−1R"], [0, "Entry", "0"], [FREE_AT_R, "Protect it", `+${FREE_AT_R}R`]].map(([v, a, b]) => (
              <span key={a} className={v > 0 ? "pic-wide" : v < 0 ? "pic-before" : "pic-after"} style={{ left: `${place(v)}%` }}><b>{a}</b><br />{b}</span>
            ))}
          </span>
          <span style={{ textAlign: "right" }}>Unrealised</span>
        </div>
      )}
      {shown.map((m) => {
        const c = m.atR < 0 ? "var(--short)" : "var(--long)", p = at(m.atR), zero = place(0);
        const size = 8 + 15 * Math.sqrt(Math.abs(m.unrealised) / most);
        const off = m.atR < LO || m.atR > HI;
        return (
          <button type="button" key={m.symbol} className="pic-lane" aria-pressed={chosen?.symbol === m.symbol}
                  aria-label={`${m.symbol}, ${rfmt(m.atR)}, ${money(m.unrealised)}`} onClick={() => setSel(m.symbol)}>
            <b className="pic-lname">{m.symbol}</b>
            <span className="pic-track">
              <i style={{ left: `${place(-1)}%`, top: 0, bottom: 0, borderLeft: "2px solid var(--short)" }} />
              <i style={{ left: `${zero}%`, top: 0, bottom: 0, borderLeft: "1px solid var(--ink)" }} />
              <i style={{ left: `${Math.min(p, zero)}%`, width: `${Math.abs(p - zero)}%`, top: 15, height: 2, background: c, opacity: 0.45 }} />
              <i className="pic-dot" style={{ left: `${p}%`, width: size, height: size, background: c }} />
              {off && (
                <b className="pic-m pic-off" style={{ color: c, ...(m.atR < 0 ? { left: `calc(${p}% + 14px)` } : { right: `calc(${100 - p}% + 14px)` }) }}>
                  {rfmt(m.atR)}
                </b>
              )}
            </span>
            <span className="pic-m" style={{ textAlign: "right", color: c }}><Money v={m.unrealised} /></span>
          </button>
        );
      })}
      {chosen ? <HoldingBar m={chosen} />
        : <p className="pic-q">None of these has a price and a stop on every buy, so there is no R to place them by.</p>}
      <p className="pic-foot">{holdingsLine(picture)}</p>
      <style jsx global>{`
        .pic-lane { display: grid; grid-template-columns: 112px minmax(0, 1fr) 84px; gap: 0 12px; align-items: center;
                    width: 100%; height: 32px; border: 0; padding: 0; background: none; color: inherit;
                    text-align: left; font-size: 13px; }
        .pic-lane[aria-pressed="true"] { background: var(--rule); }
        .pic-lname { padding-left: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pic-laxis { position: relative; height: 38px; }
        .pic-laxis > span { position: absolute; transform: translateX(-50%); text-align: center; line-height: 1.35; white-space: nowrap; }
        .pic-track { position: relative; height: 32px; border-top: 1px solid var(--card);
          background: linear-gradient(90deg,
            color-mix(in srgb, var(--short) 14%, var(--card)) 0 ${place(-1)}%,
            color-mix(in srgb, var(--brass) 11%, var(--card)) 0 ${place(0)}%,
            var(--card) 0 ${place(FREE_AT_R)}%,
            color-mix(in srgb, var(--long) 12%, var(--card)) 0); }
        .pic-track > * { position: absolute; }
        .pic-dot { top: 16px; border-radius: 50%; transform: translate(-50%, -50%);
                   transition: left 1s cubic-bezier(0.2, 0.7, 0.2, 1); }
        .pic-off { top: 6px; line-height: 20px; padding: 0 5px; background: var(--card); }
        @media (max-width: 700px) {
          .pic-lane { grid-template-columns: 84px minmax(0, 1fr) 66px; gap: 0 8px; font-size: 12px; }
          .pic-laxis .pic-wide { display: none; }
          .pic-laxis .pic-before { transform: translateX(-100%); text-align: right; padding-right: 3px; }
          .pic-laxis .pic-after { transform: none; text-align: left; padding-left: 3px; }
        }
      `}</style>
    </>
  );
}
