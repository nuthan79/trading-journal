"use client";

import { useMemo, useState } from "react";
import Money from "@/components/Money";
import { tradePoints, axisRange, ticks, inUnit, clamp, newestFirst, gaveBackMost } from "@/lib/pictures";
import { usePicChoice } from "@/lib/usePicChoice";
import TradeFrame, { useUnit, TradesFoot, allOpen, OpenOnly } from "./TradeFrame";

/** Worst point, best point and exit, one bar a trade. The pale bar is where
 *  the trade went; the solid one is what was taken. */
const PAGE = 50;

export default function Bars({ rows, onOpen, onMeasured }) {
  const [unit, setUnit, canR] = useUnit(rows);
  const [sort, setSort] = usePicChoice("bars-sort");
  const [more, setMore] = useState({ rows, n: PAGE });
  const limit = more.rows === rows ? more.n : PAGE;       // a new list starts at the top again

  const counts = useMemo(() => tradePoints(rows, unit), [rows, unit]);
  const pts = useMemo(() => [...counts.points].sort(sort === "new" ? newestFirst : gaveBackMost), [counts, sort]);
  const scale = useMemo(() => {
    const least = unit === "r" ? 1.1 : 5;
    const { lo, hi } = axisRange(pts.flatMap((p) => [p.best, p.worst]), { min: -least, max: least });
    const l = lo * 1.04, h = hi * 1.04;
    return { lo: l, hi: h, at: (v) => ((clamp(v, l, h) - l) / (h - l)) * 100 };
  }, [pts, unit]);
  const marks = unit === "r"
    ? [[-1, "Stop"], [0, "Entry"], [1, "+1R"]].filter(([v]) => v >= scale.lo && v <= scale.hi)
    : ticks(scale.lo, scale.hi, 3).map((v) => [v, v ? inUnit(v, "pct", 0) : "Entry"]);
  const past = pts.filter((p) => p.best > scale.hi || p.worst < scale.lo).length;
  const zero = scale.at(0), edgeDp = unit === "r" ? 1 : 0;

  return (
    <TradeFrame heading="Worst point, best point, exit" unit={unit} setUnit={setUnit} canR={canR}
                sub="The pale bar is where the trade went, the solid one is where you got out."
                tools={pts.length > 1 && (
                  <div className="seg" role="group" aria-label="Sort by">
                    {[["new", "Newest"], ["gave", "Gave back most"]].map(([id, name]) => (
                      <button key={id} type="button" data-on={sort === id ? 1 : 0} aria-pressed={sort === id}
                              onClick={() => { setSort(id); setMore({ rows, n: PAGE }); }}>{name}</button>
                    ))}
                  </div>
                )}>
      {allOpen(rows) ? <OpenOnly /> : !pts.length ? <p className="pic-q">Nothing here has been measured yet.</p> : (
        <>
          <div className="pic-row pic-q pic-rowhead" aria-hidden="true">
            <span /><span className="pic-w" />
            <span className="pic-rtrack">{marks.map(([v, name]) => <span key={v} style={{ left: `${scale.at(v)}%` }}>{name}</span>)}</span>
            <span>Exit</span><span className="pic-w">Gave back</span><span className="pic-w">P&amp;L</span>
          </div>
          {pts.slice(0, limit).map((p) => {
            const c = p.exit < 0 ? "var(--short)" : "var(--long)", e = scale.at(p.exit);
            const a = scale.at(p.worst), b = scale.at(p.best);
            return (
              <div className="pic-row" key={p.id}>
                <button type="button" className="pic-sym" onClick={() => onOpen?.(p.id)}
                        aria-label={`${p.symbol}: worst ${inUnit(p.worst, unit)}, best ${inUnit(p.best, unit)}, got out at ${inUnit(p.exit, unit)}. Open this trade`}>
                  {p.symbol}
                </button>
                <span className="pic-m pic-w">{Number.isFinite(p.days) ? `${p.days}d` : "—"}</span>
                <span className="pic-rtrack" title={`Worst ${inUnit(p.worst, unit)} · best ${inUnit(p.best, unit)} · exit ${inUnit(p.exit, unit)}`}>
                  {unit === "r" && scale.lo <= -1 && <i style={{ left: `${scale.at(-1)}%`, top: 0, bottom: 0, borderLeft: "1px dashed var(--short)" }} />}
                  <i style={{ left: `${zero}%`, top: 0, bottom: 0, borderLeft: "1px solid var(--ink)" }} />
                  <i style={{ left: `${a}%`, width: `${b - a}%`, top: 9, height: 10, background: "var(--grid)" }} />
                  <i style={{ left: `${Math.min(e, zero)}%`, width: `${Math.abs(e - zero)}%`, top: 9, height: 10, background: c }} />
                  <i style={{ left: `calc(${e}% - 2px)`, width: 4, top: 2, height: 24, background: c }} />
                  {p.best > scale.hi && <b className="pic-m pic-edge" style={{ right: 6 }}>{inUnit(p.best, unit, edgeDp)}</b>}
                  {p.worst < scale.lo && <b className="pic-m pic-edge" style={{ left: 6 }}>{inUnit(p.worst, unit, edgeDp)}</b>}
                </span>
                <span className="pic-m" style={{ color: c }}>{inUnit(p.exit, unit)}</span>
                <span className="pic-m pic-w">{inUnit(p.gave, unit).replace("+", "")}</span>
                <span className="pic-m pic-w" style={{ color: p.pnl < 0 ? "var(--short)" : "var(--long)" }}>
                  {Number.isFinite(p.pnl) ? <Money v={p.pnl} /> : "—"}
                </span>
              </div>
            );
          })}
          {pts.length > limit && (
            <button type="button" className="pic-btn" style={{ marginTop: 14 }}
                    onClick={() => setMore({ rows, n: limit + PAGE })}>
              Show {Math.min(PAGE, pts.length - limit)} more
            </button>
          )}
        </>
      )}
      <TradesFoot rows={rows} unit={unit} onMeasured={onMeasured} counts={{ ...counts, shown: pts.length }}
                  note={`${pts.length > limit ? ` The first ${limit} are listed.` : ""}${past ? ` ${past} run past the end of the scale.` : ""}`} />
      <style jsx global>{`
        .pic-row { display: grid; grid-template-columns: 112px 52px minmax(0, 1fr) 72px 76px 80px; gap: 0 12px;
                   align-items: center; min-height: 46px; border-top: 1px solid var(--rule); font-size: 13px; }
        .pic-row > .pic-m, .pic-rowhead > span { text-align: right; }
        .pic-rowhead { border-top: 0; min-height: 28px; }
        .pic-rowhead .pic-rtrack { height: 20px; }
        .pic-rowhead .pic-rtrack > span { transform: translateX(-50%); white-space: nowrap; }
        .pic-rtrack { position: relative; height: 28px; }
        .pic-rtrack > * { position: absolute; }
        .pic-edge { top: 4px; padding: 0 4px; background: var(--card); font-size: 12px; line-height: 20px; }
        .pic-sym { border: 0; background: none; padding: 0; min-height: 44px; text-align: left; color: inherit;
                   font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pic-sym:hover { text-decoration: underline; text-underline-offset: 3px; }
        @media (max-width: 700px) {
          .pic-row { grid-template-columns: 84px minmax(0, 1fr) 62px; gap: 0 8px; }
          .pic-w { display: none; }
        }
      `}</style>
    </TradeFrame>
  );
}
