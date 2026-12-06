"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import { watchlistTickers } from "@/lib/watchlist";

/**
 * "Copy 42 to TradingView" — the rows on screen as a watchlist, on the
 * clipboard.
 *
 * `rows` is the screen's VISIBLE set, after its filters, tab and saved view;
 * the screen hands it over and nothing here reaches for the whole book. The
 * count in the label is how the user sees it followed their filter, so it is
 * the number of lines that will be copied — three trades on one stock are one.
 *
 * The clipboard can refuse (an insecure page, a browser setting, a denied
 * permission). A button that silently does nothing reads as broken, so a
 * refusal is said, and the list is put in a box to copy by hand. No retry.
 */
export default function CopyToTradingView({ rows = [], say = () => {}, noun = "row" }) {
  const [manual, setManual] = useState("");
  const box = useRef(null);
  const tickers = watchlistTickers(rows);
  const n = tickers.length;

  useEffect(() => { if (manual) box.current?.select(); }, [manual]);

  const copy = async () => {
    const text = tickers.join(", ");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setManual("");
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
                ? `${n} symbol${n === 1 ? "" : "s"} from the ${rows.length} ${noun}${rows.length === 1 ? "" : "s"} shown, as a TradingView watchlist`
                : "Nothing on screen to copy"}>
        <Copy size={13} />Copy {n} to TradingView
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
