"use client";

import { useEffect, useRef, useState } from "react";
import { CandlestickChart, Check, X } from "lucide-react";
import { watchlistTickers } from "@/lib/watchlist";

/**
 * "TradingView" — the rows on screen as a watchlist, on the clipboard.
 *
 * `rows` is the screen's VISIBLE set, after its filters, tab and saved view;
 * the screen hands it over and nothing here reaches for the whole book.
 *
 * THE COUNT IS IN THE HOVER, NOT THE LABEL. "Copy 320 to TradingView" was four
 * times the width of CSV beside it and broke the toolbar; the status tab
 * already says what the view is, and the toast says how many were copied.
 * It counts lines — three trades on one stock are one.
 *
 * A successful copy flashes "Copied" with a check for 1.5 s, with no transition —
 * the swap is the whole effect. A failure keeps the label and says so.
 *
 * The clipboard can refuse (an insecure page, a browser setting, a denied
 * permission). A button that silently does nothing reads as broken, so a
 * refusal is said, and the list is put in a box to copy by hand. No retry.
 */
const FLASH_MS = 1500;

export default function CopyToTradingView({ rows = [], say = () => {} }) {
  const [manual, setManual] = useState("");
  const [copied, setCopied] = useState(false);
  const box = useRef(null);
  const flash = useRef(null);
  const tickers = watchlistTickers(rows);
  const n = tickers.length;

  useEffect(() => { if (manual) box.current?.select(); }, [manual]);
  /* Leaving mid-flash must not set state on a component that is gone. */
  useEffect(() => () => clearTimeout(flash.current), []);

  const copy = async () => {
    const text = tickers.join(", ");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setManual("");
      /* A second click restarts the flash rather than queuing another revert. */
      clearTimeout(flash.current);
      setCopied(true);
      flash.current = setTimeout(() => setCopied(false), FLASH_MS);
      say(`${n} symbol${n === 1 ? "" : "s"} copied — paste into a TradingView watchlist.`);
    } catch {
      setManual(text);
      say("Couldn't reach the clipboard — the list is in the box below the button to copy by hand.");
    }
  };

  return (
    <span className="tvc">
      <button type="button" className="btn ghost sm" disabled={!n} onClick={copy}
              title={n
                ? `${n} symbol${n === 1 ? "" : "s"} on screen — copies to a TradingView watchlist`
                : "Nothing on screen to copy"}>
        {copied ? <><Check size={13} />Copied</> : <><CandlestickChart size={13} />TradingView</>}
      </button>
      {manual && (
        <span className="tvc-pop" role="dialog" aria-label="Copy the list by hand">
          <span className="tvc-head">
            The clipboard refused. Select all and copy:
            <button type="button" className="tvc-x" aria-label="Close" onClick={() => setManual("")}>
              <X size={13} />
            </button>
          </span>
          <textarea ref={box} className="in tvc-text" readOnly value={manual}
                    onFocus={(e) => e.target.select()} />
        </span>
      )}
      <style jsx>{`
        .tvc { position: relative; display: inline-flex; }
        .tvc-pop {
          position: absolute; top: calc(100% + 6px); right: 0; z-index: 20;
          width: min(420px, 80vw); padding: 10px;
          background: var(--card); border: 1px solid var(--rule); border-radius: 3px;
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.08);
          display: flex; flex-direction: column; gap: 8px;
        }
        .tvc-head {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          font-size: 11.5px; color: var(--ink2);
        }
        .tvc-x { background: none; border: 0; padding: 2px; cursor: pointer; color: var(--ink3); }
        .tvc-text { width: 100%; min-height: 84px; font-size: 12px; resize: vertical; }
      `}</style>
    </span>
  );
}
