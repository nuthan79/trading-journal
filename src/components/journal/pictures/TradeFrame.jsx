"use client";

import { useMemo, useSyncExternalStore } from "react";
import { measurePaths } from "@/lib/measure";
import { noteUnread, unreadReader } from "@/lib/unread";
import { usePicChoice } from "@/lib/usePicChoice";
import { tradeGap, tradesLine, setAsideUnread, unreadLine } from "@/lib/pictures";

/**
 * What the three Trades pictures share: the heading, the % and R control, and
 * the line underneath that accounts for every trade.
 */
export function useUnit(rows, opts) {
  const [unit, setUnit] = usePicChoice("unit");       // one choice for Paths and Bars
  /* R only where some of these trades have a stop of their own, and never on
     one axis with %. */
  const canR = rows.some((t) => !tradeGap(t, "r", opts));
  return [canR ? unit : "pct", setUnit, canR];
}

export default function TradeFrame({ heading, sub, unit, setUnit, canR, tools, children }) {
  return (
    <>
      <div className="pic-head">
        <div>
          <h2>{heading}</h2>
          <p className="pic-q">{sub} On daily closing prices, before charges.</p>
        </div>
        <div className="pic-tools">
          {canR && (
            <div className="seg" role="group" aria-label="Measure in">
              {[["pct", "%"], ["r", "R"]].map(([id, name]) => (
                <button key={id} type="button" data-on={unit === id ? 1 : 0} aria-pressed={unit === id}
                        onClick={() => setUnit(id)}>{name}</button>
              ))}
            </div>
          )}
          {tools}
        </div>
      </div>
      {children}
    </>
  );
}

export const allOpen = (rows) => rows.length > 0 && rows.every((t) => t.status !== "closed");
export const OpenOnly = () => (
  <p className="pic-q">Open trades have no exit yet, so there is nothing to draw here. The table lists them.</p>
);

/* One reading at a time, held outside the card: moving to another picture or
   back to the table must neither lose its progress nor allow a second. */
let run = { busy: false, progress: null, result: null };
const subs = new Set();
const set = (next) => { run = { ...run, ...next }; subs.forEach((f) => f()); };
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
const now = () => run;
/** Whether a reading is under way, for anything that must not ask beside it. */
export const useMeasuring = () => useSyncExternalStore(subscribe, now, now).busy;

async function start(trades, unit, onMeasured) {
  if (run.busy) return;
  set({ busy: true, result: null, progress: null });
  try {
    const result = await measurePaths(trades, (progress) => set({ progress }), { pct: unit !== "r" });
    noteUnread(result);
    if (result.measured > 0) await onMeasured?.();
    set({ result });
  } catch (e) {
    set({ result: { measured: 0, skipped: 0, stopped: e?.message || "Could not read price history." } });
  } finally {
    set({ busy: false, progress: null });
  }
}

/**
 * `measure` is for a picture that draws trades nobody has measured, so its own
 * counts do not say how many there are: the button and the second line come
 * from there, and `counts` stays the account of every row.
 *
 * Every trade accounted for, and the button that reads the ones that have not
 * been. Never pressed for anybody: a first run is hundreds of symbols on a
 * source that limits how fast it is asked.
 *
 * WHAT ALREADY FAILED IS NAMED, on every visit, and is not offered under
 * "Measure them" again: pressing that would fail the same way.
 */
export function TradesFoot({ rows, unit, counts, measure = null, note = "", onMeasured }) {
  const { busy, progress, result } = useSyncExternalStore(subscribe, now, now);
  const said = useMemo(() => setAsideUnread(counts, unreadReader()), [counts, result]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rest = useMemo(() => measure && setAsideUnread(measure, unreadReader()), [measure, result, counts]);   // eslint-disable-line react-hooks/exhaustive-deps
  const ask = rest || said;
  /* Not named a second time when the line above has just named them. */
  const others = rest && unreadLine(rest.unread) !== unreadLine(said.unread) ? unreadLine(rest.unread) : "";
  const waiting = ask.why.unmeasured || 0;
  const sample = rows.some((t) => t.demo);
  const again = new Set(ask.failed);
  return (
    <div className="pic-foot" style={{ marginTop: 12 }}>
      <p>{tradesLine(said)}{note}</p>
      {rest && (waiting > 0 || others) && (
        <p>Not in the typical lines: {[waiting > 0 && `${waiting.toLocaleString("en-IN")} not measured yet.`, others].filter(Boolean).join(" ")}</p>
      )}
      {waiting > 0 && sample && <p>These are sample trades, so there is nothing to measure.</p>}
      {((waiting + again.size > 0 && !sample) || busy) && (
        <div className="pic-tools" style={{ marginTop: 10 }}>
          {(waiting > 0 || busy) && (
            <button type="button" className="pic-btn" disabled={busy}
                    onClick={() => start(rows.filter((t) => !again.has(t)), unit, onMeasured)}>
              {busy ? (progress?.phase === "saving" ? "Saving…" : "Reading price history…") : "Measure them"}
            </button>
          )}
          {!busy && again.size > 0 && (
            <button type="button" className="pic-link" onClick={() => start(ask.failed, unit, onMeasured)}>Try those again</button>
          )}
          {busy && progress?.total > 0 && <span role="status">{progress.done} of {progress.total} symbols</span>}
        </div>
      )}
      {!busy && result && (
        <p style={{ marginTop: 10 }} role="status">
          {result.measured > 0 ? `Measured ${result.measured} trade${result.measured === 1 ? "" : "s"}.` : "Nothing new was measured."}
          {result.stopped && <> <b>Stopped early:</b> {result.stopped} Anything measured so far is saved, so pressing again carries on.</>}
        </p>
      )}
    </div>
  );
}
