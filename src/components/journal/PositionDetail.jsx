"use client";

import { useEffect, useMemo, useState } from "react";
import { Pencil, Trash2, X, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, LogOut, ImagePlus, Flag, Check } from "lucide-react";
import { money, rfmt, pct, signedPct, today, activeRegion, currencySign } from "@/lib/format";
import { region as regionInfo } from "@/lib/regions";
import { splitTimeline, longDay } from "@/lib/splitEvents";
import { isMtf } from "@/lib/mtf";
import Money from "@/components/Money";
import { chartUrl } from "@/lib/db";
import ChartViewer from "./ChartViewer";
import { resolveTradingViewChart } from "@/lib/charts";
import { isFlagged, isOpen } from "@/lib/positions";

/**
 * One position, opened up.
 *
 * The table gives a row per position; this gives the story of a single one —
 * what was paid, what came back out and when, and where price stood against
 * the risk taken each time a piece was sold.
 *
 * Read-only. Editing goes through the trade form, which already owns the rules
 * about what a position may become; a second editable surface would be a
 * second chance to get those wrong.
 */

const day = (d) => {
  const x = new Date(d);
  return isFinite(x)
    ? x.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";
};

const daysBetween = (a, b) => {
  const [x, y] = [new Date(a), new Date(b)];
  return isFinite(x) && isFinite(y) ? Math.round((y - x) / 86400000) : NaN;
};

export default function PositionDetail({ row, diary = [], twin = null, onAcknowledgeDuplicate,
  onAttachChart, onRemoveChart, onClose, onEdit, onExit, onDelete, onPrev, onNext }) {
  /**
   * The diary entries written against this trade, newest first.
   *
   * This is the join the app already had in its data and never showed: a diary
   * entry carries trade_id and an image, so "what did the chart look like"
   * has always been answerable and was only reachable by scrolling the diary
   * hunting for the right date.
   */
  const notes = useMemo(
    () => (diary || [])
      .filter((d) => d.trade_id === row?.id)
      .sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date))),
    [diary, row?.id]
  );

  // Signed Storage URLs expire, so they are fetched when the panel opens
  // rather than held anywhere. A pasted TradingView link passes straight
  // through — chartUrl knows the difference.
  const [urls, setUrls] = useState({});
  useEffect(() => {
    let alive = true;
    for (const e of notes) {
      if (!e.image_path || urls[e.id]) continue;
      chartUrl(e.image_path).then((u) => {
        if (alive && u) setUrls((m) => ({ ...m, [e.id]: u }));
      });
    }
    return () => { alive = false; };
  }, [notes]);

  /* ---- attaching a chart ------------------------------------------- */
  //
  // Charts were only ever attachable from the Diary, and only if you
  // remembered to pick the trade from a dropdown while writing an entry. The
  // link between the two has been in the schema from the start and almost
  // nothing used it — three trades in a hundred and twenty-five. Attaching
  // from the trade you are already looking at is the whole fix.
  //
  // It still writes a diary entry underneath. The diary stays the one home
  // for charts and notes, nothing about the data model changes, and the entry
  // shows up in both places.
  const [link, setLink] = useState("");
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  // null while the preview is loading, then whether it actually resolved to an
  // image. A well-formed snapshot id that does not exist parses perfectly and
  // 404s at S3 — without this you can attach a dead link and only find out
  // months later, when the chart is the thing you came back for.
  const [imgOk, setImgOk] = useState(null);
  const resolved = resolveTradingViewChart(link);

  useEffect(() => { setLink(""); setOpen(false); }, [row?.id]);
  useEffect(() => { setImgOk(null); }, [resolved.url]);

  const attach = async () => {
    if (!resolved.ok || imgOk !== true || !onAttachChart) return;
    setSaving(true);
    try {
      await onAttachChart({
        trade_id: row.id,
        // DATED TO TODAY, the day the chart was attached — not to the trade's
        // entry, which is what this did first and was wrong twice over.
        //
        // A chart is almost always drawn after the fact: the snapshot in the
        // report that prompted this was taken on the day of the EXIT, six
        // weeks after entry, and the diary filed it under the entry. What a
        // chart records is the observation, and the observation happened
        // today. `trade_id` is what ties it to the trade; the date was never
        // carrying that and only made the diary lie about when it was written.
        //
        // The second fault was that every chart on one trade got the SAME
        // date, so a sequence of them — entry, mid-trade, post-mortem — had no
        // order at all. Now they read in the order they were taken.
        //
        // This is also how the diary's own compose box has always dated a new
        // entry. Attaching was the one path that did something else.
        entry_date: today(),
        image_path: resolved.url,
        emotions: [],
        body: "",
      });
      setLink("");
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  /* ---- the chart, full size ---------------------------------------- */
  //
  // A TradingView snapshot is around four thousand pixels wide and the panel
  // shows it at six hundred. Fine for "is there a chart", useless for the
  // thing charts are for. `zoom` holds the src being looked at; `actual`
  // switches between fitting the screen and 1:1 with scroll, because a chart
  // scaled to fit a laptop is still smaller than the one it was drawn on.
  /**
   * An INDEX into the charts, not a URL.
   *
   * Holding the src meant the lightbox knew what it was showing and nothing
   * about where that sat among the others, so there was no next to go to. An
   * index gives it both, and re-resolves through `shots` on every render, so
   * deleting the chart being viewed lands on whatever takes its place rather
   * than on a dead URL.
   */
  const [zoom, setZoom] = useState(null);
  const [removing, setRemoving] = useState(false);

  // Only entries whose image has actually resolved can be paged through — a
  // Storage URL still being signed has nothing to show yet.
  const shots = notes.filter((e) => e.image_path && urls[e.id]);
  const at = zoom == null ? -1 : Math.min(zoom, shots.length - 1);
  const shot = at >= 0 ? shots[at] : null;

  // Deleting the last chart, or the last one full stop, closes the viewer
  // rather than leaving it open on nothing.
  useEffect(() => {
    if (zoom != null && shots.length === 0) setZoom(null);
  }, [zoom, shots.length]);

  /**
   * Removing a chart is not always removing an entry.
   *
   * A chart lives on a diary entry that may also hold a note and the emotions
   * tagged with it. Deleting the row would take those with it silently, and
   * "wrong chart attached" is a different mistake from "this whole entry was a
   * mistake". So an entry carrying words keeps them and loses only the image;
   * an entry that was nothing but the chart goes entirely, because an empty
   * diary row is litter nobody will ever tidy.
   *
   * The caller confirms and does the writing — it owns the diary state, and
   * the delete path already asks before it removes anything.
   */
  const removeChart = async (entry) => {
    if (!onRemoveChart || removing) return;
    setRemoving(true);
    try {
      await onRemoveChart(entry);
    } finally {
      setRemoving(false);
    }
  };

  useEffect(() => {
    const key = (e) => {
      // The lightbox owns Escape while it is open, or one press would shut
      // the panel behind it and lose the trade you were reading.
      // While the viewer is open it owns the keyboard — it handles Escape and
      // the left/right keys itself, and the arrows here must not also step the
      // trade underneath it.
      if (zoom != null) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowUp" && onPrev) { e.preventDefault(); onPrev(); }
      else if (e.key === "ArrowDown" && onNext) { e.preventDefault(); onNext(); }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose, onPrev, onNext, zoom, shots.length]);

  if (!row) return null;

  const dir = row.side === "short" ? -1 : 1;
  const entry = Number(row.entry_price);
  const qty = Number(row.quantity);
  const perShare = row.riskPerShare;
  const exits = row.exits || [];
  /* Sells and the splits the trade was restated for, in one date order. A
     split sorts ahead of a sell on its own day: that sell was already in the
     new shares (see splitsDue). Splits come from the record, never a ratio. */
  const legs = [
    ...exits.map((e, i) => ({ e, i, at: String(e.exit_date || "").slice(0, 10), o: 1 })),
    ...splitTimeline(row).map((corp, i) => ({ corp, i, at: corp.date, o: 0 })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.o - b.o);
  const shares = (v) => new Intl.NumberFormat(regionInfo(activeRegion()).locale,
    { maximumFractionDigits: 4 }).format(v);
  /* A price as the column beside it writes one — two decimals, the book's own
     currency, never the display conversion: it is what the row said. */
  const price = (v) => `${currencySign(activeRegion())}${new Intl.NumberFormat(regionInfo(activeRegion()).locale,
    { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}`;
  // Everything sold. The panel keeps its shape either way — same legs, same
  // arithmetic — but stops offering a mark, a live risk or a sell to record,
  // none of which mean anything once there's nothing left on the table.
  const closed = row.status === "closed" || !(row.qtyOpen > 0);

  // derivePosition returns `charges` as entry-side plus every sell, and that
  // total shadows the trade row's own figure once the two are spread together.
  // Backing the sells out again is the only way to show the entry leg's share.
  const exitCharges = exits.reduce((a, e) => a + (Number(e.charges) || 0), 0);
  const entryCharges = Math.max(0, (Number(row.charges) || 0) - exitCharges);

  // Where price stood against the risk taken. Deliberately not weighted by
  // size: "I sold that piece at 3.9R" is a fact about price, and stays true
  // whether the piece was a third of the position or all of it.
  const atR = (price) => (perShare > 0 ? ((price - entry) * dir) / perShare : NaN);
  const gainPct = (price) => (entry > 0 ? ((price - entry) / entry) * 100 * dir : NaN);

  const onMtf = isMtf(row.mtf_leverage);

  /**
   * WHAT MARGIN COST, BESIDE CHARGES. It was a footnote under the table while
   * the far smaller Charges had a tile.
   *
   * Every figure is read, none worked out: the model in mtf.js is the only
   * place interest is calculated. And a cost nobody could work out is never
   * shown as zero, which would read as "this was free".
   */
  const mtfTile = () => {
    const put = (value, sub) => stat("MTF", value, sub, "mtf");
    if (!(Number(row.mtf_rate) > 0)) return put("—", "no interest rate recorded");
    if (row.interestUnknown) {
      /* The pledge fees need no date, so once something is sold they are
         known and already in the result. They are named, not passed off as
         the whole cost. */
      return row.marginToDate > 0
        ? put(money(row.marginToDate), "pledge fees only — interest not counted, the entry date was estimated")
        : put("—", "interest not counted, the entry date was estimated");
    }
    return put(money(row.marginToDate), closed
      ? (isFinite(row.heldDays) ? `over ${row.heldDays} ${row.heldDays === 1 ? "day" : "days"}` : null)
      : `${money(row.marginPerDay)}/day on ${row.qtyOpen} held`);
  };

  /* The result with margin put back. Only when it was taken out: reported but
     not deducted, the figure on screen is already before financing. */
  const beforeMtf = onMtf && row.marginInPnl !== false && row.margin > 0 && isFinite(row.margin)
    ? row.pnl + row.margin : NaN;

  /**
   * AT RISK NOW, SAID FROM WHAT IS ACTUALLY KNOWN.
   *
   * This read "nil — nothing left to lose" on a position down 1.25R with its
   * price below entry. The nil came from the breakeven flag having been
   * clicked, and a stop really at entry would have sold those shares already —
   * so the box stated the opposite of the page around it. The figure itself is
   * The fix is now upstream: a breakeven mark the price has contradicted no
   * longer counts, so the risk to the recorded stop comes back in rupees here
   * and on the Holdings dial alike — `breakevenBroken` is why, and the box
   * says so.
   */
  const atRiskNow = () => {
    if (!isFinite(row.stop)) return stat("At risk now", "Unknown", "no stop recorded");
    if (row.openRiskAmt > 0) {
      return stat("At risk now", money(row.openRiskAmt),
        row.breakevenBroken
          ? <span className="pd-warn">you marked breakeven, but the price has been below entry — check your stop</span>
          : row.isRiskFree ? "if the stop is hit — covered by what is banked" : "if the stop is hit");
    }
    if (row.breakeven_ack_at) return stat("At risk now", "None", "stop moved to breakeven");
    if (row.stopAboveEntry) return stat("At risk now", "None", "stop is past entry");
    return stat("At risk now", "None", "nothing left open");
  };

  const stat = (label, value, sub, tile) => (
    <div className="pd-stat" data-tile={tile}>
      <div className="pd-stat-l">{label}</div>
      <div className="pd-stat-v mono">
        {value}
        {sub != null && <i>{sub}</i>}
      </div>
    </div>
  );

  return (
    <>
    {shot && (
      <ChartViewer
        shots={shots.map((e) => ({
          id: e.id,
          src: urls[e.id],
          title: row.symbol,
          sub: day(e.entry_date),
        }))}
        index={at}
        onIndex={setZoom}
        onClose={() => setZoom(null)}
        onRemove={onRemoveChart ? (sh) => removeChart(shots.find((e) => e.id === sh.id)) : undefined}
      />
    )}
    {/* Above the panel, not inside it: the sheet scrolls and clips, and a
        chart pinned to the viewport must do neither. */}
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet pd" onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheethead">
          <div className="pd-acts">
            {/* Same form as Edit, opened on a fresh sell. It's the word in mind
                when a position is being closed, so it gets its own button
                rather than being something to find inside Edit. Nothing left
                to sell on a closed trade, so it isn't offered. */}
            {/* SELL, not "Exit". The word a trader uses at the moment they
                are doing it, and the word on the form this opens — "Exit" is
                the journal's own vocabulary for the same act, and reads to
                half of them as a way out of this panel. Brass rather than
                Delete's red: see globals.css. */}
            {!closed && onExit && (
              <button className="btn sell sm" onClick={() => onExit(row)}>
                <LogOut size={13} />Sell
              </button>
            )}
            <button className="btn ghost sm" onClick={() => onEdit(row)}>
              <Pencil size={13} />Edit
            </button>
            <button className="btn ghost sm danger" onClick={() => onDelete(row)}>
              <Trash2 size={13} />Delete
            </button>
          </div>
          <div className="pd-nav">
            <button className="x" onClick={onPrev} disabled={!onPrev} aria-label="Previous position">
              <ChevronUp size={17} />
            </button>
            <button className="x" onClick={onNext} disabled={!onNext} aria-label="Next position">
              <ChevronDown size={17} />
            </button>
            <button className="x" onClick={onClose} aria-label="Close"><X size={19} /></button>
          </div>
        </div>

        <div className="pd-body">
          {/*
            THE FLAG, WHERE THERE IS ROOM TO SETTLE IT.

            The table can only carry a marker and a tooltip. This is the one
            place both positions can be described side by side, which is what
            the question actually needs: same stock, two entry dates, and only
            the trader knows whether that was one buy mistyped or two real
            purchases.

            Deliberately not a merge button. The app cannot tell these apart,
            and a one-click "same position" would rewrite an entry date on a
            guess — the same reason the /stops queue makes you retype a date
            rather than offering to accept the one it invented.
          */}
          {isFlagged(row) && (
            <div className="pd-dupe">
              <div className="pd-dupe-h">
                <Flag size={12} strokeWidth={2.5} /> Check this against a position you already had
              </div>
              <p>
                This came in from a broker file. {twin
                  ? <>You also have <b>{twin.symbol}</b> bought <b>{day(twin.entry_date)}</b>
                    {" "}({twin.quantity} shares{isOpen(twin) ? ", still open" : ""}), which the
                    import could not match to it because the entry dates differ.</>
                  : <>A position of the same name was already here under a different entry date.</>}
                {" "}If those are one position, the buy date on the older row is wrong — correct
                it there and delete whichever row is the copy. If you really did buy twice,
                nothing needs doing.
              </p>
              {onAcknowledgeDuplicate && (
                <button className="btn ghost sm" onClick={() => onAcknowledgeDuplicate(row.id)}>
                  <Check size={12} />I&apos;ve checked — these are two positions
                </button>
              )}
            </div>
          )}

          {/* Who, how long, and what it has come to */}
          <div className="pd-card">
            <div className="pd-name">
              <b className="disp">{row.symbol}</b>
              <span>{[row.company, row.exchange].filter(Boolean).join(" · ")}</span>
            </div>
            {/* When, how long, how much of it is gone — in words. "46.6% sold"
                made people work out a share count they already knew. */}
            <div className="pd-when mono">
              {closed
                ? `${day(row.entry_date)} → ${day(row.lastExit || row.exit_date)}`
                : `Bought ${day(row.entry_date)}`}
              {isFinite(row.heldDays) && ` · ${row.heldDays} days`}
              {!closed && row.qtyExited > 0 && ` · ${row.qtyExited} of ${qty} sold`}
              {closed && exits.length > 1 && ` · ${exits.length} sells`}
            </div>

            {/* ONE figure, with its R beside it. The percentage sat here too,
                in brackets, next to a different percentage under the price —
                two unexplained percentages on one card. It is in the hover. */}
            <div className={`pd-big mono ${row.pnl >= 0 ? "pos" : "neg"}`}
                 title={isFinite(row.pnl) && row.exposure > 0
                   ? `${signedPct((row.pnl / row.exposure) * 100)} of what the position cost` : undefined}>
              {isFinite(row.pnl) ? money(row.pnl) : "—"}
              {isFinite(row.r) && <i>{rfmt(row.r)}</i>}
            </div>

            {/* Muted on purpose: a result that did not happen is neither a
                gain nor a loss. Its size is the message. */}
            {isFinite(beforeMtf) && (
              <div className="pd-before mono">
                {money(beforeMtf)}
                {row.riskAmt > 0 && ` · ${rfmt(beforeMtf / row.riskAmt)}`} before financing
              </div>
            )}

            {/* What that figure is made of, as a sentence. "banked ₹−30.4k"
                asked the reader to decode a negative bank balance. */}
            <div className="pd-split">
              {closed
                ? `After ${money(row.charges)} of charges`
                  + (row.margin > 0 && row.marginInPnl !== false ? ` and ${money(row.margin)} MTF` : "")
                : [
                    row.qtyExited > 0 && isFinite(row.realisedPnl) &&
                      `${row.realisedPnl >= 0 ? "Made" : "Lost"} ${money(Math.abs(row.realisedPnl))} on the ${row.qtyExited} sold`,
                    row.qtyOpen > 0 && (isFinite(row.unrealisedPnl)
                      ? `${row.unrealisedPnl >= 0 ? "up" : "down"} ${money(Math.abs(row.unrealisedPnl))} on the ${row.qtyOpen} still held`
                      : `no price yet on the ${row.qtyOpen} still held`),
                  ].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase())}
            </div>
          </div>

          {/*
            * TWO ROWS, EACH ONE QUESTION. The eight boxes used to alternate
            * between what was decided at entry and what is true now — entry,
            * exit, price, charges, then stop, risk, size, open risk — so the eye
            * had to sort them. Now the first row is the trade as it was opened
            * and the second is where it stands, each with its heading.
            */}
          <div className="pd-grid" data-mtf={onMtf ? "" : undefined}>
            <div className="pd-row-l">When you bought</div>
            {stat("Bought at", entry.toFixed(2), `${qty} shares`)}
            {stat("Stop",
              isFinite(row.stop) ? row.stop.toFixed(2) : "—",
              row.stop_source === "assumed"
                ? "assumed, not set"
                : isFinite(row.slPct) ? `${pct(row.slPct)} ${dir > 0 ? "below" : "above"} entry` : "none recorded")}
            {stat("Risked",
              isFinite(row.riskAmt) ? money(row.riskAmt) : "—",
              isFinite(row.riskAmt)
                ? `${isFinite(row.riskPct) ? `${pct(row.riskPct, 2)} of account · ` : ""}this is 1R`
                : "needs a stop")}
            {stat("Position", isFinite(row.exposure) ? money(row.exposure) : "—", "what it cost")}

            <div className="pd-row-l">{closed ? "How it ended" : "Where it stands"}</div>
            {closed
              ? stat("Held",
                  isFinite(row.heldDays) ? `${row.heldDays} days` : "—",
                  exits.length > 1 ? `over ${exits.length} sells` : "one sell")
              : stat("Price now",
                  isFinite(row.mark) ? Number(row.mark).toFixed(2) : "—",
                  isFinite(row.mark) ? `${signedPct(gainPct(row.mark))} from entry` : "refresh prices on Holdings")}
            {stat("Sold at",
              row.qtyExited > 0 && isFinite(row.avgExitPrice) ? row.avgExitPrice.toFixed(2) : "—",
              row.qtyExited > 0 && isFinite(row.avgExitPrice)
                ? `${closed ? "" : `${row.qtyExited} shares · `}${signedPct(gainPct(row.avgExitPrice))} from entry`
                : "nothing sold yet")}
            {closed
              ? stat("Result",
                  isFinite(row.r) ? rfmt(row.r) : "—",
                  isFinite(row.pnl) && row.exposure > 0
                    ? `${signedPct((row.pnl / row.exposure) * 100)} of what it cost` : null)
              : atRiskNow()}
            {stat("Charges", isFinite(row.charges) ? money(row.charges) : "—",
              isFinite(row.exposure) && row.exposure > 0
                ? `${pct((row.charges / row.exposure) * 100, 2)} of position` : null)}
            {onMtf && mtfTile()}
          </div>

          {/* Every leg, in order */}
          <div className="card scroll pd-table">
            <table className="t">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Price</th>
                  <th className="num">Qty</th>
                  <th className="num">Charges</th>
                  <th className="num">P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <span className="mono">{day(row.entry_date)}</span>
                    <span className="pd-leg" data-kind="in">bought</span>
                  </td>
                  <td className="num">{entry.toFixed(2)}</td>
                  <td className="num">{qty}</td>
                  <td className="num pd-dim"><Money v={entryCharges} /></td>
                  <td className="num pd-dim">—</td>
                </tr>

                {legs.map(({ e, i, corp }) => {
                  if (corp) return (
                    <tr key={`corp-${i}`} className="pd-corp">
                      <td>
                        {/* Read by hand, not through day(): a stored date
                            parsed as UTC is the day before in New York. */}
                        <span className="mono">{longDay(corp.date).replace(/^(\d) /, "0$1 ")}</span>
                        <span className="pd-leg" data-kind="corp">split</span>
                      </td>
                      {corp.kind === "restated" ? (
                        /* Adjusted before 058: the date is all that was kept. */
                        <td colSpan={4} className="pd-corp-say">
                          Restated for a split on {longDay(corp.date)}
                        </td>
                      ) : (
                        <td colSpan={4} className="pd-corp-say">
                          {corp.label} split
                          {corp.figures?.quantity && (
                            <> · {shares(corp.figures.quantity[0])} → {shares(corp.figures.quantity[1])} shares</>
                          )}
                          {corp.figures && (corp.figures.entry || corp.figures.stop) && (
                            <span className="pd-corp-was">
                              {corp.together > 1 && <>{corp.together} splits applied together · </>}
                              {corp.figures.entry && <>entry {price(corp.figures.entry[0])} → {price(corp.figures.entry[1])}</>}
                              {corp.figures.entry && corp.figures.stop && " · "}
                              {corp.figures.stop && <>stop {price(corp.figures.stop[0])} → {price(corp.figures.stop[1])}</>}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                  const held = daysBetween(row.entry_date, e.exit_date);
                  const gross = (Number(e.price) - entry) * Number(e.quantity) * dir;
                  const net = gross - (Number(e.charges) || 0);
                  return (
                    <tr key={i}>
                      <td>
                        <span className="mono">{day(e.exit_date)}</span>
                        <span className="pd-leg" data-kind="out">sold</span>
                        {isFinite(held) && <i className="pd-dim"> {held}d in</i>}
                        {/* Why it went. The whole point of recording it. */}
                        {e.reason && <i className="pd-why"> {e.reason}</i>}
                      </td>
                      <td className="num">
                        {Number(e.price).toFixed(2)}
                        <i className="pd-dim">{signedPct(gainPct(Number(e.price)))}</i>
                      </td>
                      <td className="num">
                        −{e.quantity}
                        <i className="pd-dim">{qty > 0 ? `${pct((e.quantity / qty) * 100, 0)} of it` : ""}</i>
                      </td>
                      <td className="num pd-dim"><Money v={Number(e.charges) || 0} /></td>
                      <td className={`num ${net >= 0 ? "pos" : "neg"}`}>
                        <Money v={net} />
                        <i className="pd-dim">at {rfmt(atR(Number(e.price)))}</i>
                      </td>
                    </tr>
                  );
                })}

                {row.qtyOpen > 0 && (
                  <tr className="pd-openrow">
                    <td>
                      <span className="mono">today</span>
                      <span className="pd-leg" data-kind="hold">still held</span>
                    </td>
                    <td className="num">
                      {isFinite(row.mark) ? Number(row.mark).toFixed(2) : "—"}
                    </td>
                    <td className="num">
                      {row.qtyOpen}
                      <i className="pd-dim">{qty > 0 ? `${pct((row.qtyOpen / qty) * 100, 0)} of it` : ""}</i>
                    </td>
                    <td className="num pd-dim">—</td>
                    <td className={`num ${row.unrealisedPnl >= 0 ? "pos" : "neg"}`}>
                      {isFinite(row.unrealisedPnl) ? money(row.unrealisedPnl) : "—"}
                      {isFinite(row.mark) && (
                        <i className="pd-dim">at {rfmt(atR(Number(row.mark)))}</i>
                      )}

                    </td>
                  </tr>
                )}

              </tbody>
              <tfoot>
                <tr>
                  <td>Position</td>
                  <td className="num pd-dim">—</td>
                  <td className="num">{qty}</td>
                  <td className="num">{isFinite(row.charges) ? money(row.charges) : "—"}</td>
                  <td className={`num ${row.pnl >= 0 ? "pos" : "neg"}`}>
                    {isFinite(row.pnl) ? money(row.pnl) : "—"}
                    {isFinite(row.r) && <i className="pd-dim">{rfmt(row.r)} overall</i>}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/*
            * MARGIN, IN ONE LINE UNDER THE TABLE. It was a row of its own, with
            * dashes in four columns and a third line on the still-held row, and
            * the two together made the table wider than the panel. The table is
            * back to what was bought and sold. What margin cost is the MTF
            * tile's to say; this keeps the leverage and the rate, and whether
            * that cost is inside the P&L figures above.
            */}
          {onMtf && (
            <p className="pd-mtf">
              <b>MTF</b> {Number(row.mtf_leverage)}× at ₹{Number(row.mtf_rate)} per lakh a day
              {row.margin > 0 && (
                <> · {row.marginInPnl !== false
                  ? "deducted from the P&L above"
                  : "not deducted from the P&L above"}</>
              )}
              {row.interestUnknown && <> · interest not counted, the entry date was estimated</>}
            </p>
          )}

          {row.thesis && (
            <div className="pd-thesis">
              <div className="pd-stat-l">Why this trade</div>
              <p>{row.thesis}</p>
            </div>
          )}

          {/* What you decided afterwards. Only ever written on a trade that's
              finished, and the reason to open a closed one back up at all. */}
          {(row.mistakes || []).length > 0 && (
            <div className="pd-mistakes">
              <div className="pd-stat-l">Tagged on this trade</div>
              <div className="chips" style={{ marginTop: 6 }}>
                {row.mistakes.map((m) => <span key={m} className="chip">{m}</span>)}
              </div>
            </div>
          )}

          {row.notes && (
            <div className="pd-notes">
              <div className="pd-stat-l">Notes</div>
              <p>{row.notes}</p>
            </div>
          )}

          {/* The charts, last, because they are the thing worth arriving at.
              A diary entry with no image still shows — what you wrote at the
              time is the other half of the evidence. */}
          {(notes.length > 0 || onAttachChart) && (
            <div className="pd-charts">
              <div className="pd-charts-head">
                <div className="pd-stat-l">
                  {notes.length > 0
                    ? `From the diary · ${notes.length} ${notes.length === 1 ? "entry" : "entries"}`
                    : "No chart saved for this trade"}
                </div>
                {onAttachChart && !open && (
                  <button className="btn ghost sm" onClick={() => setOpen(true)}>
                    <ImagePlus size={13} />Attach chart
                  </button>
                )}
              </div>

              {open && (
                <div className="pd-attach">
                  <input
                    className="in" autoFocus value={link}
                    placeholder="Paste a TradingView snapshot link — tradingview.com/x/…"
                    onChange={(e) => setLink(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && resolved.ok) attach(); }}
                  />
                  {/* The preview is the validation. A link that resolves to a
                      real image proves itself by rendering; one that does not
                      cannot be talked into working, so the message says which
                      menu item to use instead. */}
                  {resolved.ok && (
                    <img className="pd-attach-preview" src={resolved.url}
                         alt="Chart to attach" data-bad={imgOk === false ? 1 : 0}
                         onLoad={() => setImgOk(true)}
                         onError={() => setImgOk(false)} />
                  )}
                  {resolved.ok && imgOk === false && (
                    <p className="pd-attach-help">
                      That link is the right shape but TradingView has no snapshot at it.
                      Check it was copied whole — or take a fresh one with the camera icon.
                    </p>
                  )}
                  {/* The message travels with the result now, so a new failure
                      case cannot be added without its explanation. */}
                  {!resolved.ok && !resolved.empty && (
                    <p className="pd-attach-help">{resolved.error}</p>
                  )}
                  <div className="pd-attach-row">
                    {/* Enabled only once the image has actually rendered — the
                        preview is the proof, not the parse. */}
                    <button className="btn sm"
                            disabled={!resolved.ok || imgOk !== true || saving}
                            onClick={attach}>
                      {saving ? "Attaching…" : "Attach"}
                    </button>
                    <button className="btn ghost sm"
                            onClick={() => { setLink(""); setOpen(false); }}>Cancel</button>
                    <span className="pd-attach-note">
                      Saved as a diary entry against this trade, dated {day(row.entry_date)}.
                    </span>
                  </div>
                </div>
              )}
              {notes.map((e) => (
                <figure key={e.id} className="pd-shot">
                  {e.image_path ? (
                    urls[e.id]
                      ? <button className="pd-shot-open"
                                onClick={() => setZoom(shots.findIndex((x) => x.id === e.id))}
                                title="Open full size">
                          <img src={urls[e.id]} alt={`Chart saved ${e.entry_date}`} />
                        </button>
                      : <div className="pd-shot-wait">loading chart…</div>
                  ) : null}
                  <figcaption>
                    <span className="mono">{day(e.entry_date)}</span>
                    {(e.emotions || []).length > 0 && (
                      <span className="pd-emo"> · {e.emotions.join(", ")}</span>
                    )}
                  </figcaption>
                  {e.body && <p>{e.body}</p>}
                </figure>
              ))}
            </div>
          )}

          <div className="pd-foot">
            The R beside each sell is where price stood against your 1R at that moment, not that
            leg&apos;s share of the result — sizes differ, so those don&apos;t add up to the
            position&apos;s figure at the bottom. P&amp;L is after charges throughout.
          </div>
        </div>

        <style jsx>{`
          .pd { max-width: 720px; }
          .pd-acts { display: flex; gap: 8px; }
          .pd-nav { display: flex; gap: 2px; align-items: center; }
          .pd-nav .x:disabled { opacity: 0.25; cursor: default; }
          .pd-body { padding: 18px 20px 20px; display: flex; flex-direction: column; gap: 14px; }

          /* Red, because it asks a question about whether this row should
             exist at all — a different register from the brass advisories
             elsewhere, which qualify a number rather than the row. */
          .pd-dupe {
            border: 1px solid var(--short); border-radius: 3px;
            background: #FBF0ED; padding: 11px 13px;
            display: flex; flex-direction: column; gap: 8px; align-items: flex-start;
          }
          .pd-dupe-h {
            display: flex; align-items: center; gap: 6px;
            font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
            text-transform: uppercase; color: #7A2E1C;
          }
          .pd-dupe p { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--ink2); }

          .pd-card {
            border: 1px solid var(--rule); border-radius: 3px;
            background: var(--card); padding: 14px 16px;
          }
          .pd-name { display: flex; align-items: baseline; gap: 9px; flex-wrap: wrap; }
          .pd-name b { font-size: 18px; }
          .pd-name span { font-size: 12px; color: var(--ink3); }
          .pd-when { font-size: 11.5px; color: var(--ink3); margin-top: 3px; }
          .pd-big {
            font-size: 26px; font-weight: 600; margin-top: 10px;
            font-variant-numeric: tabular-nums;
          }
          .pd-big i { font-style: normal; font-size: 15px; font-weight: 500; margin-left: 10px; }
          .pd-before { font-size: 12.5px; color: var(--ink3); margin-top: 4px; }
          .pd-split { font-size: 12.5px; color: var(--ink2); margin-top: 6px; }
          /* A heading across the grid, one per row of boxes. */
          .pd-row-l {
            grid-column: 1 / -1; background: var(--paper); padding: 7px 13px 6px;
            font-size: 9.5px; font-weight: 600; letter-spacing: 0.1em;
            text-transform: uppercase; color: var(--ink2);
          }
          .pd-warn { color: var(--short); }

          /* 1px gap over a ruled background draws the separators: with eight
             cells on two rows, borders on the cells themselves leave the wrap
             seam undrawn and need nth-child arithmetic that breaks the moment
             the column count changes. */
          .pd-grid {
            display: grid; grid-template-columns: repeat(4, 1fr);
            gap: 1px; background: var(--rule);
            border: 1px solid var(--rule); border-radius: 3px; overflow: hidden;
          }
          @media (max-width: 640px) { .pd-grid { grid-template-columns: repeat(2, 1fr); } }

          .pd-table { max-height: none; }
          .pd-leg {
            font-size: 8.5px; font-weight: 700; letter-spacing: 0.08em;
            text-transform: uppercase; margin-left: 7px;
            padding: 1px 4px; border-radius: 2px; border: 1px solid currentColor;
          }
          .pd-leg[data-kind="in"] { color: var(--ink3); }
          .pd-leg[data-kind="out"] { color: var(--long); }
          .pd-leg[data-kind="hold"] { color: var(--brass); }
          /* A corporate action inside the trade — not a leg, and not .pd-split,
             which is the P&L sentence on the card above. */
          .pd-leg[data-kind="corp"] { color: var(--ink2); }
          .pd-corp td { background: var(--paper); }
          .pd-corp-say { font-size: 12px; color: var(--ink2); line-height: 1.55; white-space: normal; }
          .pd-corp-was { display: block; color: var(--ink3); font-variant-numeric: tabular-nums; }
          .pd-mtf { margin: 8px 2px 0; font-size: 12px; color: var(--ink3); line-height: 1.6; }
          .pd-mtf b { color: var(--ink2); font-weight: 600; }
          .pd-openrow { background: #FAFBFA; }

          .pd-thesis {
            border-left: 2px solid var(--brass); background: #F5F8F6;
            padding: 10px 13px; border-radius: 2px;
          }
          .pd-thesis p { font-size: 12.5px; margin: 4px 0 0; line-height: 1.55; }
          .pd-charts { margin-top: 18px; }
          .pd-charts-head {
            display: flex; align-items: center; justify-content: space-between;
            gap: 12px; flex-wrap: wrap;
          }
          .pd-attach {
            margin-top: 10px; padding: 12px; border: 1px solid var(--rule);
            border-radius: 3px; background: var(--card);
          }
          .pd-attach .in { width: 100%; font-size: 12.5px; }
          .pd-attach-preview {
            width: 100%; height: auto; display: block; margin-top: 10px;
            border: 1px solid var(--rule); border-radius: 3px;
          }
          /* A broken image renders as an alt-text stub at whatever size the
             browser picks; collapsing it keeps the message below as the thing
             you read. */
          .pd-attach-preview[data-bad="1"] { display: none; }
          .pd-attach-help {
            font-size: 11.5px; color: var(--ink3); line-height: 1.55;
            margin: 8px 0 0; text-wrap: pretty;
          }
          .pd-attach-row {
            display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px;
          }
          .pd-attach-note { font-size: 11px; color: var(--ink3); }
          .pd-shot {
            margin: 10px 0 0; padding: 0 0 12px;
            border-bottom: 1px solid var(--rule);
          }
          .pd-shot:last-child { border-bottom: 0; }
          .pd-shot img {
            width: 100%; height: auto; display: block; border-radius: 3px;
            border: 1px solid var(--rule); background: var(--card);
          }
          .pd-shot-wait {
            height: 120px; display: flex; align-items: center; justify-content: center;
            font-size: 11.5px; color: var(--ink3);
            border: 1px dashed var(--rule); border-radius: 3px;
          }
          .pd-shot figcaption { font-size: 11.5px; color: var(--ink3); margin-top: 6px; }
          .pd-emo { color: var(--brass); }
          .pd-shot p { font-size: 12.5px; line-height: 1.55; margin: 5px 0 0; color: var(--ink2); }
          .pd-notes p {
            font-size: 12.5px; margin: 5px 0 0; line-height: 1.6;
            white-space: pre-wrap; color: var(--ink2);
          }
          .pd-foot {
            font-size: 11px; color: var(--ink3); line-height: 1.6; text-wrap: pretty;
          }
        `}</style>

        {/* Global: these sit inside markup this component builds through the
            `stat` helper and inside table cells, and scoped styled-jsx does
            not reach past the element it is attached to reliably here. */}
        <style jsx global>{`
          .pd-stat { padding: 11px 13px; background: var(--card); min-width: 0; }
          .pd-stat-l {
            font-size: 9px; font-weight: 600; letter-spacing: 0.1em;
            text-transform: uppercase; color: var(--ink3);
          }
          .pd-stat-v {
            font-size: 15px; margin-top: 4px; font-variant-numeric: tabular-nums;
          }
          /* On its own line: these read "0.90% of account" and "stop is at or
             past entry", which an ellipsis cuts to nothing useful. */
          .pd-stat-v i {
            display: block; font-style: normal; font-size: 10.5px;
            color: var(--ink3); margin-top: 2px; line-height: 1.4;
          }
          /* A margin trade's second row has five tiles and its first has four.
             Twenty columns divide evenly by both, so MTF sits beside Charges
             and neither row ends in a gap. On a phone's two columns the MTF
             tile takes the whole last row instead of sitting alone on it. */
          @media (min-width: 641px) {
            .pd .pd-grid[data-mtf] { grid-template-columns: repeat(20, minmax(0, 1fr)); }
            .pd-grid[data-mtf] > .pd-stat { grid-column: span 5; }
            .pd-grid[data-mtf] > .pd-row-l ~ .pd-row-l ~ .pd-stat { grid-column: span 4; }
          }
          @media (max-width: 640px) {
            .pd-grid > .pd-stat[data-tile="mtf"] { grid-column: 1 / -1; }
          }
          .pd-dim { color: var(--ink3); font-size: 10.5px; font-style: normal; }
          .pd-why {
            color: var(--brass); font-size: 10.5px; font-style: normal;
            display: inline; margin-left: 6px;
          }
          /* Suffixes go under the figure, not beside it. Inline, every "+12.0%"
             and "of it" shoved its own number left by a different amount, so a
             right-aligned column of prices came out ragged. */
          .pd-table td > i.pd-dim { display: block; margin-top: 2px; line-height: 1.3; }
          .pd-table td, .pd-table th { vertical-align: top; }
          .pd-table td:first-child i.pd-dim { display: inline; }
          .pd-table tfoot td {
            border-top: 1px solid var(--ink3); font-weight: 600; font-size: 12px;
          }
        `}</style>

      {/* Global, and not by preference. The lightbox renders in the other branch
          of this component's fragment from the scoped block above, and
          styled-jsx puts its scoping class on neither — the markup came out with
          no jsx- class at all and every rule silently missed, which is why a
          4215px chart ignored max-width and filled the screen. Same trap the
          block above this one describes. Prefixed so nothing leaks. */}
      <style jsx global>{`
          .pd-shot-open {
            display: block; width: 100%; padding: 0; border: 0; background: none;
            cursor: zoom-in;
          }
          `}</style>
      </div>
    </div>

    </>
  );
}
