"use client";

import CopyToTradingView from "./CopyToTradingView";
import { useEffect, useMemo, useState } from "react";
import { matchesEdgeFilter, describeEdgeFilter } from "@/lib/edge";
import Link from "next/link";
import { Plus, Pencil, Trash2, Download, Image as ImageIcon, X, Check, Flag, Upload, ArrowLeft } from "lucide-react";
import { money, rfmt, pct, signedPct, exportFilename, dmy } from "@/lib/format";
import { excursion } from "@/lib/path";
import { hasMtf, activeRegion } from "@/lib/regions";
import { COLUMN_HINTS } from "@/lib/columns";
import { useColumnPrefs } from "@/lib/useColumnPrefs";
import { useSectors } from "@/lib/sectors";
import { useMarketCap, hasMarketCaps } from "@/lib/marketCap";
import { useBreadth } from "@/lib/breadth";
import { useIndexTrend } from "@/lib/indexTrend";
import ColumnPicker from "./ColumnPicker";
import Money from "@/components/Money";
import { downloadCsv } from "@/lib/csv";
import PositionDetail from "./PositionDetail";
import { SETUP_FIELDS } from "@/lib/gaps";
import { noStopOnRecord, hasRealStop, canHaveStop } from "@/lib/stops";
import { isOpen, isClosed, isPartial, isFlagged, bankedEvents } from "@/lib/positions";
import { matches, describeFilter, seedFromTab, sortForFilter,
         realisedWindow } from "@/lib/filters";
import SavedViews from "./SavedViews";
import { SHOW_CHART_WALL, SHOW_MARKET_BREADTH, SHOW_PICTURES } from "@/lib/flags";
import ChartWall from "./ChartWall";
import { useViewChoice, TABLE } from "@/lib/useViewChoice";
import { useKept } from "@/lib/useKept";
import { TRADE_VIEWS } from "./pictures/views";
import ViewSwitch from "./pictures/ViewSwitch";
import PictureCard from "./pictures/PictureCard";


const num = (v) => (v === "" || v === null || v === undefined ? NaN : Number(v));

/**
 * WHAT IS ON SCREEN, NOT WHAT IS IN THE BOOK.
 *
 * This took `all` and exported the whole journal however the table was
 * filtered — so a view narrowed to twenty-seven trades handed back
 * ninety-seven, and nothing about the file said which. A download button
 * sitting inside a filtered table is a claim about that table.
 *
 * Rows arrive already filtered AND sorted, so the file opens in the order the
 * screen was in, which is the other half of the same promise.
 */
/* Field names, not labels — this header row is what it has always written and
   somebody may have a spreadsheet keyed on it. */
const TRADE_COLS = ["symbol", "exchange", "side", "entry_date", "entry_price", "quantity",
  "stop_loss", "exposure", "riskAmt", "riskPct", "pattern", "pivot_price", "distPivot",
  "vol_pct_avg", "weinstein_stage", "rs_rank",
  "exit_date", "exit_price", "avgExitPrice", "exitPct", "exit_reason", "charges", "pnl", "r",
  "heldDays", "mistakes", "notes",
  /* Last, so a spreadsheet keyed on the columns before it is undisturbed. On a
     trade bought on MTF, pnl is net of this as well as of charges, and without
     it the export would not reconcile: gross − charges ≠ pnl. */
  "margin",
  /* Looked up at download rather than stored on the trade: a company can
     be reclassified, and a figure the journal did not record should not
     be frozen into every old export. */
  "sector", "industry",
  /* AMFI's category on the day it was bought — the list in force then, so an
     old export says what the company was when the trade was taken. */
  "mcap"];

/* Named for THEIR journal, not for the app. A folder of exports from three
   people is three sets of "ledgerr-closed-…" otherwise, and the one thing
   that would tell them apart is the one thing the file does not say. */
const exportCsv = (rows, label, journalName, sectorOf, capOf) =>
  downloadCsv(rows.map((t) => ({ ...t, ...sectorOf(t.symbol), mcap: capOf(t.symbol, t.entry_date) })), TRADE_COLS,
              exportFilename(label, { prefix: journalName }));

/* MFE and MAE are not columns on the row under those names — they are read
   through excursion(), which also decides when there is no figure. Sorting
   through the same function keeps a dash from sorting as a number. */
const sortValue = (t, k, sectorOf, capOf) =>
  k === "mfe" ? excursion(t).mfe : k === "mae" ? excursion(t).mae
  : k === "sector" || k === "industry" ? sectorOf(t.symbol)[k]
  /* By the ladder, not the alphabet — "Large" before "Mid" before "Small" is
     the order of size, which alphabetical happens to scramble ("Micro"). */
  : k === "mcap" ? CAP_RANK[capOf(t.symbol, t.entry_date)] ?? 9
  : t[k];
const CAP_RANK = { "Large cap": 1, "Mid cap": 2, "Small cap": 3, "Micro cap": 4 };

const EXCURSION_NOTE = "on closing prices while the position was held, in R";

const REALISED_HERE_NOTE =
  "Money that actually arrived between these dates, counting every sell of "
  + "every position in the book — including positions this view is not "
  + "showing, whether because their last exit falls outside the window or "
  + "because a tab or filter hides them. So it is the same figure on Winners "
  + "as on Losers. The total beside it sums the rows on screen over their "
  + "whole lives instead, so it carries money realised before or after. This "
  + "figure matches Performance by period for the same dates.";

/* The picker's list, in table order, with the labels the headers use. Symbol
   is not in it: a row with no name is not a row anybody can read. */
const TRADE_COLUMNS = [
  { k: "sector", label: "Sector" }, { k: "industry", label: "Industry" },
  { k: "mcap", label: "Market cap" },
  { k: "entry_date", label: "In" }, { k: "exit_date", label: "Out" },
  { k: "heldDays", label: "Held" }, { k: "entry_price", label: "Entry" },
  { k: "stop_loss", label: "Stop" }, { k: "slPct", label: "SL %" },
  { k: "quantity", label: "Qty" }, { k: "exposure", label: "Size" },
  { k: "avgExitPrice", label: "Exit" }, { k: "exitPct", label: "Exit %" },
  { k: "pnl", label: "P&L" }, { k: "r", label: "R" },
  { k: "margin", label: "MTF cost" }, { k: "charges", label: "Charges" },
  { k: "riskAmt", label: "Risk" },
  { k: "chart", label: "Chart" }, { k: "pattern", label: "Pattern" },
  { k: "distPivot", label: "Δ pivot" }, { k: "vol_pct_avg", label: "Vol %" },
  { k: "weinstein_stage", label: "Stg" }, { k: "rs_rank", label: "RS" },
  { k: "mfe", label: "MFE" }, { k: "mae", label: "MAE" },
];
/* Where the totals row splits. Symbol is first in BEFORE_PNL and never hidden,
   so the lead span is always at least one. */
const BEFORE_PNL = ["symbol", "sector", "industry", "mcap", "entry_date", "exit_date", "heldDays", "entry_price", "stop_loss",
                    "slPct", "quantity", "exposure", "avgExitPrice", "exitPct"];
/* Between R and these sit the two cost columns, which have totals of their
   own in the footer rather than falling inside the trailing span. */
const COSTS = ["margin", "charges"];   // MTF first, then charges — the order on screen
const AFTER_COSTS = ["riskAmt", "chart", "pattern", "distPivot", "vol_pct_avg",
                 "weinstein_stage", "rs_rank", "mfe", "mae"];

/* Names for the tabs, for the banner that says one is narrowing a view. */
const TAB_LABEL = { open: "Open", closed: "Closed", winners: "Winners", losers: "Losers",
                    nostop: "No stop", flagged: "Flagged" };

/* The tabs alone, exactly as they were, when there is nothing beside them. */
const TabsAnd = ({ extra, children }) => (extra
  ? <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 6px", alignItems: "center" }}>{children}{extra}</div>
  : children);

const TRADE_IDS = TRADE_VIEWS.map(([id]) => id);

export default function Trades({ all, diary = [], onEdit, onExit, onDelete, onNew,
                                 onAttachChart, onRemoveChart, onSaveStop,
                                 filters = [], onSaveView, onDeleteView, journalName = "",
                                 mistake = "", missing = "", edge = null, kept = null, onKept, onClearFilter,
                                 onAcknowledgeDuplicate, say, onMeasured }) {
  /* Table unless a picture was chosen here before, and always Table with the
     flag off. */
  const [chosenView, setPicView] = useViewChoice("trades", TRADE_IDS);
  /* A count clicked under Exits shows its trades in the table without changing
     the choice, so going back lands on the picture it came from. */
  const pictured = SHOW_PICTURES && chosenView !== TABLE && !kept;
  const keptOnly = useKept(kept);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState({ k: "entry_date", dir: -1 });

  /**
   * WHICH COLUMNS. Every column shows by default, as it always has; the picker
   * takes away what you do not use. Remembered per browser — see
   * useColumnPrefs.
   *
   * The totals row spans are derived from the same choice. It used to be two
   * hard-coded numbers, 11 and 10, and a column hidden without them changing
   * slides the whole row out from under its headings with nothing erroring.
   */
  /* Everything shows by default, except MTF cost for someone who has never
     bought on margin — a column of dashes on every row would be noise. Only
     the default: a saved choice, or a first MTF trade, shows it. */
  const colPrefs = useColumnPrefs("trades", {
    /* Industry sits under Sector and mostly repeats it in more words, so
       it waits to be asked for. Sector itself shows. */
    defaults: ["industry", ...(all.some((t) => Number(t.mtf_leverage) > 1) ? [] : ["margin"])],
  });
  /**
   * MTF DOES NOT EXIST IN EVERY MARKET, so its column does not either.
   *
   * Hidden through `show` rather than by deleting the cells: the header, the
   * cell, the footer total and the span arithmetic all ask the same question,
   * and a column removed in four places is a column removed in three of them
   * eventually.
   */
  const mtfHere = hasMtf(activeRegion());
  /* Market cap is India's classification — a US book has no such column. */
  const capHere = hasMarketCaps(activeRegion());
  const show = (k) => ((k === "margin" && !mtfHere) || (k === "mcap" && !capHere)
    ? false : colPrefs.show(k));
  /* Nothing is fetched unless one of the two columns is on — see
     lib/sectors.js. */
  /* Either column showing, or a filter arriving from the sector breakdown
     on Analysis — otherwise nothing here needs the file. */
  const sectorOf = useSectors(show("sector") || show("industry") || edge?.dim === "sector");
  /* The same bargain for market cap, which is also how a row clicked on the
     Market cap breakdown finds its trades. */
  const capOf = useMarketCap(show("mcap") || edge?.dim === "mcap");
  /* Only for a row clicked on Breadth at entry — there is no column. */
  const breadth = useBreadth(SHOW_MARKET_BREADTH && edge?.dim === "breadth");
  /* Likewise for a row clicked on Index vs its 20 SMA at entry. */
  const trend = useIndexTrend(edge?.dim === "idx20");
  const leadSpan = BEFORE_PNL.filter(show).length;
  const trailSpan = AFTER_COSTS.filter(show).length + 1;   // + the edit/delete column

  const [view, setView] = useState(null);

  /**
   * Table or wall — two ways of reading the same rows, not two screens.
   *
   * The wall renders `rows`, so every filter, saved view and search that
   * narrows the table narrows it too. That was the point: a view for "R above
   * 5" becomes a wall of exactly those trades, which is what makes it worth
   * having over scrolling a broker's chart list.
   */
  const [asCharts, setAsCharts] = useState(false);

  /**
   * Each tab opens in the order that suits what it holds.
   *
   * Newest first either way — the question is which date. A closed trade is
   * read by when it FINISHED: a position opened last January and sold last
   * week is recent news, and entry order buried it eleven rows down among
   * trades that closed months earlier. An open one has no exit to sort by, so
   * it stays on entry.
   *
   * All and No stop mix the two and keep entry order, because an open
   * position sorted on a date it does not have collects at one end whichever
   * way the arrow points — which is not an ordering, just a partition.
   *
   * Clicking a column still wins, until the next tab change.
   */
  const OPENING_SORT = { closed: { k: "exit_date", dir: -1 } };
  /* A tab narrows WITHIN a saved view now, rather than clearing it — see
     applyView. The order follows the tab where it has one of its own, and
     otherwise stays the view's. */
  const chooseFilter = (id) => {
    setFilter(id);
    setSort(OPENING_SORT[id] || (view && sortForFilter(view)) || { k: "entry_date", dir: -1 });
  };

  /**
   * A saved view and a tab are LAYERS: the view picks the trades, the tabs
   * narrow within them until Clear.
   *
   * They used to be alternatives — picking a tab threw the view away — on the
   * worry that an intersection would be silent: apply "Everything over 2R",
   * see nine trades, and not know Losers was narrowing it. The user asked for
   * the layering, filtering big positions and then wanting their winners, and
   * the worry is answered by saying it: the banner names the tab beside the
   * view whenever one is narrowing it.
   *
   * Applying a view starts it on All, so a view always opens showing all of
   * what it asks for.
   *
   * A view also brings its own opening order, since a view that asks about the
   * big R multiples is not answered by entry-date order. Clearing one restores
   * the order the current tab would have opened in, so leaving a view leaves
   * the table where picking that tab would have put it.
   */
  const applyView = (v) => {
    setView(v);
    if (v) {
      setFilter("all");
      setSort(sortForFilter(v) || { k: "entry_date", dir: -1 });
    } else {
      setSort(OPENING_SORT[filter] || { k: "entry_date", dir: -1 });
    }
  };
  const noStopCount = useMemo(() => (all || []).filter(noStopOnRecord).length, [all]);

  /**
   * THE PENCIL BELONGS TO ONE VIEW, NOT TO EVERY VIEW.
   *
   * It was on every row on every tab, which left the No stop tab with no job
   * of its own: if you could fix a stop from All or Closed, the tab was only
   * a filter you could approximate by sorting on SL %. Two things doing
   * almost the same work is how a screen stops being explainable.
   *
   * So the tabs read and this one edits. All / Open / Closed / Winners /
   * Losers are views of the book; No stop is the worklist, it carries the
   * count, and it is the only place a stop can be typed into a row. That is
   * a rule somebody can hold in their head, which the previous arrangement
   * was not.
   */
  const onNoStopView = filter === "nostop" || missing === "stop";

  /**
   * ONE PENCIL, TWO LINKED BOXES.
   *
   * The full form stays for pattern, chart, exit reason and emotion — those
   * want a chart open beside you and a modal is the right shape for them. A
   * stop usually needs neither, so charging a modal for the commonest edit on
   * this screen was the wrong price.
   *
   * "746.42" is what the broker shows; "seven percent" is what a rule says
   * and what somebody actually recalls about a trade from two years ago.
   * Two separate editors would have made you decide which you were about to
   * remember before you started typing.
   *
   * So the pencil sits between the two columns and opens both. Type a price
   * and the percent fills in; type a percent and the price does. Whichever
   * you used, ONE number is stored — the price — because that is what 1R is
   * measured from. The percent is a way in, not a second fact.
   */
  const [editStop, setEditStop] = useState(null);   // trade id
  const [priceDraft, setPriceDraft] = useState("");
  const [pctDraft, setPctDraft] = useState("");
  const [savingStop, setSavingStop] = useState(false);
  const [stopErr, setStopErr] = useState("");

  /* A short's stop sits ABOVE entry, so the sign follows the side rather than
     assuming long — the same rule the bulk fill uses. */
  const dirOf = (t) => (t.side === "short" ? -1 : 1);
  const priceFromPct = (t, pct) => {
    const entry = Number(t.entry_price);
    if (!(entry > 0) || !isFinite(pct) || !(pct > 0) || pct >= 100) return NaN;
    return Math.round(entry * (1 - (dirOf(t) * pct) / 100) * 100) / 100;
  };
  const pctFromPrice = (t, price) => {
    const entry = Number(t.entry_price);
    if (!(entry > 0) || !isFinite(price) || !(price > 0)) return NaN;
    return Math.round(((entry - price) / entry) * dirOf(t) * 1000) / 10;
  };

  const beginStop = (t) => {
    setEditStop(t.id);
    /* Empty on a trade with no stop on record — there is nothing to correct.
       On an assumed one the guess is carried in, exactly as the stops queue
       does it: you are editing a number somebody invented, and an empty box
       would make you reconstruct it from nothing. Either way a value has to
       be TYPED before anything saves, so the one-click "the guess was right"
       that the stops queue deliberately lacks is absent here too. */
    const p = noStopOnRecord(t) ? NaN : Number(t.stop_loss);
    setPriceDraft(isFinite(p) ? String(p) : "");
    const pc = pctFromPrice(t, p);
    setPctDraft(isFinite(pc) ? String(pc) : "");
  };
  const cancelStop = () => { setEditStop(null); setPriceDraft(""); setPctDraft(""); setStopErr(""); };

  const typePrice = (t, v) => {
    setPriceDraft(v);
    const pc = pctFromPrice(t, Number(v));
    setPctDraft(v === "" || !isFinite(pc) ? "" : String(pc));
  };
  const typePct = (t, v) => {
    setPctDraft(v);
    const p = priceFromPct(t, Number(v));
    setPriceDraft(v === "" || !isFinite(p) ? "" : String(p));
  };

  const commitStop = async (t) => {
    const price = Number(priceDraft);
    const entry = Number(t.entry_price);
    /* The same guards the stops queue applies: a stop on the wrong side of
       entry produces a negative 1R and poisons every R that follows from it. */
    if (!(price > 0) || !(entry > 0) || price === entry) {
      setStopErr("Type a stop price, or a percent from entry.");
      return;
    }
    if (t.side === "short" ? price <= entry : price >= entry) {
      setStopErr(t.side === "short"
        ? "A short's stop sits above entry."
        : "A stop has to sit below entry.");
      return;
    }
    setSavingStop(true); setStopErr("");
    try {
      await onSaveStop?.(t.id, Math.round(price * 100) / 100);
      cancelStop();
    } catch (e) {
      /**
       * A SAVE THAT FAILS HAS TO SAY SO.
       *
       * There was no catch here, so when the handler threw — the page called
       * saveStops without importing it, a plain ReferenceError — the promise
       * rejected into nothing. The editor stayed open with the typed numbers
       * in it and no message, which reads as a button that does not work
       * rather than as a save that failed. Silence is the worst outcome
       * available to a write.
       *
       * The editor deliberately stays open on failure: the typed value is
       * still the best thing on screen and closing would throw it away.
       */
      setStopErr(e?.message || "Could not save that stop.");
    } finally {
      setSavingStop(false);
    }
  };

  /* Moving between the two boxes must not close the editor, and they live in
     different cells — so the marker travels with them and blur checks where
     focus actually went. */
  const stopKeys = (t) => ({
    "data-stopedit": t.id,
    disabled: savingStop,
    onKeyDown: (e) => {
      if (e.key === "Enter") { e.preventDefault(); commitStop(t); }
      if (e.key === "Escape") { e.preventDefault(); cancelStop(); }
    },
    onBlur: (e) => {
      if (e.relatedTarget?.dataset?.stopedit === String(t.id)) return;
      cancelStop();
    },
  });

  const [detailId, setDetailId] = useState(null);

  /**
   * Trades that have a chart, by trade id.
   *
   * Charts are not attached to trades — they hang off diary entries, which
   * point back at a trade through trade_id. That link is real in the data and
   * was surfaced nowhere, so "did I save a chart for this one" could only be
   * answered by scrolling the diary. A Set of ids is enough for the column;
   * the images themselves are fetched only when a row is opened.
   */
  const charted = useMemo(() => {
    const m = new Map();
    for (const d of diary || []) {
      if (!d.trade_id || !d.image_path) continue;
      m.set(d.trade_id, (m.get(d.trade_id) || 0) + 1);
    }
    return m;
  }, [diary]);

  /**
   * `?missing=stop` reaches the trades marked as having no stop on record.
   *
   * Deliberately NOT added to SETUP_FIELDS: those are the chart-read fields
   * the Edge screen needs, and putting a stop among them would add a sixth
   * row to the Review data-gaps card duplicating the /stops queue. This is a
   * different question with a different home.
   *
   * It exists because those trades leave /stops once resolved — correctly,
   * they are answered — and there was then no list of them anywhere. One at
   * a time through this table always worked; finding them did not.
   */
  const NO_STOP_FIELD = { key: "stop", label: "stop", has: hasRealStop };
  const missingField = SETUP_FIELDS.find((f) => f.key === missing)
    || (missing === "stop" ? NO_STOP_FIELD : null);
  const edgeDesc = useMemo(() => (edge ? describeEdgeFilter(edge) : null), [edge]);

  /* Switching tabs mid-edit would leave an editor open on a row that is no
     longer on screen, and its state pointing at a trade nobody can see. */
  useEffect(() => { if (!onNoStopView) cancelStop(); }, [onNoStopView]);   // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    let r = all;
    /*
      Arrives from the mistake table and the outcome tiles on What works.
      Exact match, not a substring — "Sold too early" and "Sold a little late"
      both contain "Sold", and a fuzzy filter would quietly mix two different
      errors.

      CLOSED ONLY, because every count that links here was computed on closed
      trades: What works reads `closed`, and an open position tagged with the
      same mistake has no result to have cost anything yet. Without this the
      tile said 32 and the page it opened said 33, which is the kind of gap a
      reader finds and then stops trusting both numbers. The edge-dimension
      links a few lines below have always constrained this way.
    */
    if (mistake) {
      r = r.filter((t) => t.status === "closed" && (t.mistakes || []).includes(mistake));
    }

    // Arrives from the gaps prompt on Review. Closed only, matching how the
    // count was made — offering to fix a hundred and then listing a hundred
    // and forty is how a prompt stops being trusted.
    if (missingField) {
      r = r.filter((t) => t.status === "closed" && !missingField.has(t));
    }

    /*
      Arrives from a row on "Where the edge is". CLOSED ONLY, because that
      table is built from closed trades — an open position has no R and was
      never in the bucket, so including it here would show more trades than
      the row said and make the count look wrong.

      The membership test is edge.js's own, the same function that put the
      trade in the bucket. Writing a second one here would eventually disagree
      with the first, and the disagreement would surface as a row claiming 26
      trades and this list showing 24.
    */
    if (edge) {
      /* Sector is looked up rather than stored, so the trade handed to the
         membership test carries it — otherwise arriving from the sector
         breakdown would filter to nothing while the banner named a group
         with trades in it. */
      r = r.filter((t) => t.status === "closed"
        && matchesEdgeFilter({ ...t, ...sectorOf(t.symbol), mcap: capOf(t.symbol, t.entry_date),
                               breadthBand: breadth.bandAt(t.entry_date),
                               idx20: trend.distanceAt(t.entry_date) }, edge));
    }
    /* Arrives from a count under Exits: the test that coloured its dots. */
    if (keptOnly) r = r.filter(keptOnly.has);
    /* isOpen, not status === "open" — a part-sold position is open, and
       testing the string alone dropped it out of BOTH tabs. See positions.js. */
    if (filter === "open") r = r.filter(isOpen);
    if (filter === "closed") r = r.filter(isClosed);
    /**
     * WON OR LOST IS A QUESTION ABOUT MONEY, NOT ABOUT R.
     *
     * These filtered on `r`, which is NaN wherever there is no stop to divide
     * by — so on a book with ninety-six stopless trades both tabs were nearly
     * empty while Closed listed the same trades with their profits and losses
     * printed beside them. A trade that made forty-five thousand rupees is a
     * winner whether or not anybody wrote down a stop.
     *
     * Nothing is reclassified by this. For any trade that HAS a stop,
     * r = pnl / riskAmt with riskAmt positive, so `r > 0` and `pnl > 0` pick
     * out exactly the same trades. The only difference is that the ones R
     * could never see stop being dropped in silence.
     */
    if (filter === "winners") r = r.filter((t) => isFinite(t.pnl) && t.pnl > 0);
    if (filter === "losers") r = r.filter((t) => isFinite(t.pnl) && t.pnl <= 0);
    if (filter === "nostop") r = r.filter(noStopOnRecord);
    if (filter === "flagged") r = r.filter(isFlagged);
    /* Applied to the same derived rows the table draws, which is what makes a
       rule on pnl, r, slPct or heldDays possible at all — none of those are
       columns, they come out of derivePosition. */
    if (view) r = r.filter((t) => matches(t, view));
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      r = r.filter((t) => (t.symbol || "").toLowerCase().includes(s) ||
        (t.pattern || "").toLowerCase().includes(s) || (t.notes || "").toLowerCase().includes(s));
    }
    return [...r].sort((a, b) => {
      const av = sortValue(a, sort.k, sectorOf, capOf), bv = sortValue(b, sort.k, sectorOf, capOf);
      if (typeof av === "number" || typeof bv === "number")
        return ((isFinite(av) ? av : -1e12) - (isFinite(bv) ? bv : -1e12)) * sort.dir;
      return String(av || "").localeCompare(String(bv || "")) * sort.dir;
    });
  }, [all, mistake, missingField, edge, keptOnly, filter, view, q, sort, sectorOf, capOf, breadth, trend]);

  // Resolved by id against the filtered list, not held as an object: change
  // the filter or the sort while it's open and the panel follows the row,
  // or closes if that row is no longer on screen.
  /**
   * What is on screen, added up.
   *
   * Only worth having because the list filters: eight GARFIBRES rows raise
   * "so what did this stock cost me altogether", and nothing answered it.
   *
   * R is counted separately from money and says how many trades it covers. A
   * trade with no stop has a P&L and no R, so the two totals are drawn from
   * different sets of rows — printing them side by side without saying so
   * invites reading one as the other's explanation.
   */
  /**
   * What the table is currently showing, in a few words, for the filename.
   *
   * Ordered by how specific each control is rather than by how it is reached:
   * a saved view is the narrowest thing on screen and a tab the broadest, so
   * a view wins even though both are active. Search is appended rather than
   * substituted, because "closed" and "closed, matching GODREJ" are different
   * files and a name that called them both "closed" would be the same problem
   * this replaces.
   */
  const viewLabel = useMemo(() => {
    const parts = [];
    /* The tab too when it narrows a view, so the file says what is in it. */
    if (view) {
      parts.push(view.name);
      if (filter !== "all") parts.push(filter === "nostop" ? "no stop" : filter);
    } else if (mistake) parts.push(`tagged ${mistake}`);
    else if (missingField) parts.push(`missing ${missingField.label}`);
    else if (edgeDesc) parts.push(`${edgeDesc.label} ${edgeDesc.value}`);
    else if (filter !== "all") parts.push(filter === "nostop" ? "no stop" : filter);
    if (keptOnly) parts.push(keptOnly.text);
    if (q.trim()) parts.push(`matching ${q.trim()}`);
    return parts.join(" ") || "all trades";
  }, [view, mistake, missingField, edgeDesc, keptOnly, filter, q]);

  /**
   * HOW MUCH OF WHAT IS ON SCREEN ACTUALLY LANDED IN THE WINDOW.
   *
   * A row is a POSITION and a position has one P&L, so filtering by a date
   * range cannot make the rows partial — PGEL sold across two financial years
   * still shows its whole result, because that is what the position made. The
   * footer therefore totals more than the window contains: on one book,
   * ₹15.67 L against the ₹10.50 L the period table reports for the same year.
   *
   * Neither figure is wrong. They answer different questions — "what did the
   * positions I closed in this window make, over their whole lives" versus
   * "how much money arrived in this window" — and only the second is what
   * somebody filtering by a financial year is usually after.
   *
   * So the number they wanted sits under the one the table can honestly
   * produce, and it matches Performance by period to the rupee because it is
   * built from the same realisation events.
   */
  /**
   * The duplicate flag, and what it points at.
   *
   * Looked up out of `all` rather than joined in the query: the pair is two
   * rows of the same table and both are already here, so a join would be a
   * second trip for something the screen is holding.
   */
  const byId = useMemo(() => new Map(all.map((t) => [t.id, t])), [all]);
  const flaggedCount = useMemo(() => all.filter(isFlagged).length, [all]);
  const dupeNote = (t) => {
    const other = byId.get(t.possible_duplicate_of);
    if (!other) {
      return "This may be a second copy of a position you already had. "
        + "Open it to check, then clear the flag.";
    }
    return `Possibly the same position as your ${isOpen(other) ? "open " : ""}`
      + `${other.symbol} bought ${other.entry_date} (${other.quantity} shares). `
      + "Open this trade to compare them and clear the flag.";
  };

  const dateWindow = useMemo(() => (view ? realisedWindow(view) : null), [view]);
  const realisedHere = useMemo(() => {
    if (!dateWindow) return NaN;
    /**
     * THE WHOLE BOOK, NOT THE ROWS ON SCREEN.
     *
     * This walked `rows`, and `rows` is filtered on exit_date — a position's
     * LAST sell. So a position that sold half inside the window and finished
     * after it is not in the table at all, and the money it paid out inside
     * the window went uncounted. Measured on a real book, the financial year
     * came out ₹4.8 L short of what Performance reported for the same year.
     *
     * The figure answers "how much money arrived in this window", which does
     * not depend on which rows a filter happened to show. It now matches the
     * period table to the money, because both walk every sell of every
     * position.
     *
     * And bankedEvents rather than a local fallback: on a part-sold position
     * `pnl` is realised PLUS the open mark, so a position whose tranches
     * could not be split was contributing its unrealised profit here as
     * money realised. One partial marked well up turned ₹2,000 banked into
     * ₹32,000.
     */
    let sum = 0;
    for (const t of all) {
      for (const e of bankedEvents(t)) {
        if (e.placedByEntry) continue;      // a stand-in date, not a sell
        if (e.date >= dateWindow.from && e.date <= dateWindow.to) sum += e.pnl;
      }
    }
    return sum;
  }, [all, dateWindow]);

  const totals = useMemo(() => {
    const pnl = rows.map((t) => t.pnl).filter(isFinite);
    const rs = rows.map((t) => t.r).filter(isFinite);
    const money = pnl.reduce((a, b) => a + b, 0);
    return {
      n: rows.length,
      pnl: money,
      r: rs.reduce((a, b) => a + b, 0),
      /* What the trades on screen paid, the same rows the P&L above sums. */
      charges: rows.reduce((a, t) => a + (Number(t.charges) || 0), 0),
      margin: rows.reduce((a, t) => a + (Number(t.margin) || 0), 0),
      withR: rs.length,
      /**
       * DIVIDED BY WHAT WENT INTO THE SUM, NOT BY WHAT IS ON SCREEN.
       *
       * `n` counts rows; the total counts rows with a finite P&L, and those
       * are not the same list — a position with no mark yet has no number to
       * add. Dividing the total by `n` would quietly shrink the average by
       * however many of those are in view, which is worst on the Open tab
       * where there are most of them.
       */
      withPnl: pnl.length,
      avg: pnl.length ? money / pnl.length : NaN,
    };
  }, [rows]);

  /* Said in three places now — on the cell, and on each of the two figures in
     it, which carry hovers of their own. One name so they cannot drift. */
  const unmarkedNote = totals.withPnl < totals.n
    ? `${totals.n - totals.withPnl} of these have no P&L yet — an open position with no mark`
    : undefined;

  const detailAt = detailId == null ? -1 : rows.findIndex((t) => t.id === detailId);

  const th = (k, label, cls, title) => {
    const active = sort.k === k;
    return (
      <th className={cls} data-sortable title={title ?? COLUMN_HINTS[k]}
          onClick={() => setSort((s) => ({ k, dir: s.k === k ? -s.dir : -1 }))}>
        {label}
        <span className="arrow">{active ? (sort.dir === 1 ? "↑" : "↓") : ""}</span>
      </th>
    );
  };

  /* Where Back goes: the same tab for a row of the edge
     table, the mistakes section for a mistake. */
  const backTo = edge?.dim ? `/analysis/edge?dim=${encodeURIComponent(edge.dim)}`
    : mistake ? "/analysis/edge#mistakes"
    : null;

  return (
    <div className="sec">
      {onNoStopView && !missingField && (
        <div className="tr-chip">
          <span>
            No stop on record, so no R — they still count in every money figure.
            Click the pencil to type one, as a price or a percent.
          </span>
          <span className="tr-chip-n">{rows.length} of {all.length}</span>
        </div>
      )}
      {view && (
        <div className="tr-chip">
          {/* The rules spelled out, not just the name. A view called "Q3 pain"
              is a label somebody chose months ago; this is what it actually
              asks, so the list never narrows for a reason you cannot read. */}
          {/* The tab named first when it narrows the view, so the count beside
              it is always explained. The rules are said once: a view named
              after its own rules printed them twice. */}
          <span>
            Showing{" "}
            {filter !== "all" && <><b>{TAB_LABEL[filter] || filter}</b> within </>}
            <b>{view.name}</b>
            {view.name.trim().toLowerCase() !== describeFilter(view).trim().toLowerCase() &&
              <> — {describeFilter(view).toLowerCase()}</>}
          </span>
          <span className="tr-chip-n">{rows.length} of {all.length}</span>
          <button className="btn ghost sm" onClick={() => applyView(null)}>
            <X size={12} />Clear
          </button>
        </div>
      )}
      {(mistake || missingField || edgeDesc) && (
        <div className="tr-chip">
          <span>
            {mistake
              ? <>Showing trades tagged <b>{mistake}</b></>
              : missingField
              ? <>Closed trades with no <b>{missingField.label}</b> recorded — open each and add it</>
              /* The band label is the row's own string, carried in the URL and
                 printed verbatim — so this can never describe a slightly
                 different slice than the row that sent you here. */
              : <>Closed trades where <b>{edgeDesc.label}</b> is <b>{edgeDesc.value}</b></>}
          </span>
          <span className="tr-chip-n">{rows.length} of {all.length}</span>
          {/* Back to the analysis that sent you here, on the same cut — one
              word, at the user's request; the place it goes is the place you
              just came from. Clear
              keeps you on Trades; this returns you to what you were reading.
              Only where the arrival came from What works — a missing-field
              list is reached from two screens, and the browser's Back covers
              it. */}
          {backTo && (
            <Link className="btn ghost sm" href={backTo}>
              <ArrowLeft size={12} />Back
            </Link>
          )}
          <button className="btn ghost sm" onClick={onClearFilter}>
            <X size={12} />Clear
          </button>
        </div>
      )}
      {keptOnly && (
        <div className="tr-chip">
          <span>
            Closed trades that <b>{keptOnly.text}</b>
            {keptOnly.group && <>, of those that {keptOnly.group}</>}
            {keptOnly.between && <>, sold {dmy(keptOnly.between[0])} to {dmy(keptOnly.between[1])}</>}
          </span>
          <span className="tr-chip-n">{rows.length} of {all.length}</span>
          {chosenView !== TABLE && (
            <button className="btn ghost sm" onClick={() => onKept?.(null)}>
              <ArrowLeft size={12} />Back
            </button>
          )}
          <button className="btn ghost sm" onClick={() => { setPicView(TABLE); onKept?.(null); }}>
            <X size={12} />Clear
          </button>
        </div>
      )}
      <div className="sechead">
        {/* Ahead of the tabs, because it changes what a row LOOKS like rather
            than which rows there are — a different kind of control from the
            five beside it, and mixing the two into one strip is what would
            make the row read as ten equal choices. */}
        {SHOW_CHART_WALL && (
          <div className="seg" style={{ marginRight: 10 }}>
            <button data-on={asCharts ? 0 : 1} onClick={() => setAsCharts(false)}>Table</button>
            <button data-on={asCharts ? 1 : 0} onClick={() => setAsCharts(true)}>Charts</button>
          </div>
        )}
        {/* Beside the tabs and after them: which trades, then how they are
            drawn. The two share a wrapper so the row still has two ends. */}
        <TabsAnd extra={SHOW_PICTURES && (
          <ViewSwitch label="Show trades as" views={TRADE_VIEWS}
                      value={pictured ? chosenView : TABLE} onChange={(id) => { setPicView(id); if (kept) onKept?.(null); }} />
        )}>
        <div className="seg">
          {/**
            * "No stop" appears only when there are some, because a chip for an
            * empty set is a question nobody asked.
            *
            * It lives here rather than only on the stops queue, which is where
            * the link to these trades was. That screen is reachable while it
            * has work in it and through Settings afterwards — so the one list
            * somebody might want months later sat behind a route they would
            * have to already know about. A filter over trades belongs with the
            * other filters over trades.
            */}
          {[["all","All"],["open","Open"],["closed","Closed"],["winners","Winners"],["losers","Losers"],
            ...(flaggedCount > 0 ? [["flagged", `Flagged · ${flaggedCount}`]] : []),
            ...(noStopCount > 0 ? [["nostop", `No stop · ${noStopCount}`]] : [])].map(([id,l]) => (
            <button key={id} data-on={filter === id ? 1 : 0}
                    onClick={() => chooseFilter(id)}>{l}</button>
          ))}
        </div>
        </TabsAnd>
        {/* Wraps only over a picture: a picture must fit a phone, and the
            table's own row stays as it always was. */}
        <div style={{ display: "flex", gap: 6, alignItems: "center", ...(pictured ? { flexWrap: "wrap" } : null) }}>
          {/**
            * THE TABS STAY VISIBLE; ONLY THE SAVED ONES GO IN A MENU.
            *
            * The obvious move is to sweep All / Open / Closed / Winners /
            * Losers into this dropdown too, under a "Quick filters" heading.
            * That trades one click for two on the five filters used most, and
            * hides which one is active behind a closed menu. Six buttons is
            * not enough to be worth a menu; a growing list of saved views is.
            */}
          <SavedViews
            all={all}
            filters={filters}
            activeId={view?.id || null}
            onApply={applyView}
            onSave={onSaveView}
            onDelete={async (id) => {
              await onDeleteView(id);
              setView((v) => (v && v.id === id ? null : v));
            }}
            seed={{ rules: seedFromTab(filter), conjunction: "and" }}
          />
          {/*
            The clear button lives INSIDE the field, which is why the wrapper
            exists. Extra right padding on the input keeps a long symbol from
            running underneath it.

            It renders only when there is something to clear — a permanent X
            beside an empty box is a control that does nothing most of the time,
            and it would sit there competing with the placeholder.
          */}
          <div className="tr-search">
            <input className="in" placeholder="Search" value={q}
                   onChange={(e) => setQ(e.target.value)} />
            {q && (
              <button type="button" className="tr-clear" aria-label="Clear search"
                      onClick={() => setQ("")}>
                <X size={13} />
              </button>
            )}
          </div>
          {/* `rows`, not `all` — see the note on exportCsv. The count lives in
              the tooltip rather than on the button: "CSV · 27" reads as a
              debug readout next to a row of plain word buttons, and the count
              is already stated twice on this screen. */}
          {!pictured && (
          <ColumnPicker columns={TRADE_COLUMNS.filter((c) => (mtfHere || c.k !== "margin")
                                                       && (capHere || c.k !== "mcap"))}
                        prefs={colPrefs} />
          )}
          <button className="btn ghost sm" title={`Download the ${rows.length} trade${
                    rows.length === 1 ? "" : "s"} shown, as ${exportFilename(viewLabel, { prefix: journalName })}`}
                  onClick={() => exportCsv(rows, viewLabel, journalName, sectorOf, capOf)}>
            <Download size={13} />CSV
          </button>
          {/* `rows` again, and only `rows`: on the Closed tab, closed trades
              — never the whole book. That is the feature. */}
          <CopyToTradingView rows={rows} say={say} />
        </div>
      </div>

      {SHOW_CHART_WALL && asCharts ? (
        <ChartWall rows={rows} />
      ) : pictured && rows.length > 0 ? (
        /* `rows`: whatever the tabs, the search, a saved view or an arrival
           from Analysis left. With none left the table card below says so. */
        <PictureCard view={chosenView} rows={rows} onOpen={setDetailId} onKept={onKept} onMeasured={onMeasured} />
      ) : (
      <div className="card scroll">
        {rows.length === 0 ? (
          all.length === 0 ? (
            <div className="empty">
              <div className="eyebrow">Nothing here yet</div>
              <p>Every trade you log becomes a row here and a bar on the plot. Start with
                one — even an old trade you still remember clearly.</p>
              {/* The second way in, and for most people the faster one. */}
              <p>Already traded this year? Import your broker&apos;s tax P&amp;L and the
                whole year arrives at once, with charges to the paisa.</p>
              <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
                <button className="btn" onClick={onNew}><Plus size={14} />Log a trade</button>
                <Link href="/import" className="btn ghost"><Upload size={14} />Import from a broker file</Link>
              </div>
            </div>
          ) : (
            /* A filter that matches nothing is not an empty journal. This used
               to say "Nothing here yet" to somebody with a hundred trades who
               had clicked Losers on a winning month. */
            <div className="empty">
              <div className="eyebrow">No trades match</div>
              <p>Nothing in your journal fits this view. Try another tab, or clear the search.</p>
            </div>
          )
        ) : (
          <table className="t">
            <thead><tr>
              {th("symbol", "Symbol", "fz fz-last")}
              {show("sector") && th("sector", "Sector")}
              {show("industry") && th("industry", "Industry")}
              {show("mcap") && th("mcap", "Market cap")}
              {show("entry_date") && th("entry_date", "In")}
              {show("exit_date") && th("exit_date", "Out")}
              {show("heldDays") && th("heldDays", "Held", "num")}
              {/* Left to right, the life of the trade: what went on, how it
                  came off, what it came to. Risk sits after R because it is
                  the denominator R was measured against — useful once you
                  have seen the multiple, noise before it. */}
              {show("entry_price") && th("entry_price", "Entry", "num")}
              {show("stop_loss") && th("stop_loss", "Stop", "num")}
              {show("slPct") && th("slPct", "SL %", "num")}
              {show("quantity") && th("quantity", "Qty", "num")}
              {show("exposure") && th("exposure", "Size", "num")}
              {show("avgExitPrice") && th("avgExitPrice", "Exit", "num")}
              {show("exitPct") && th("exitPct", "Exit %", "num")}
              {show("pnl") && th("pnl", "P&L", "num")}
              {show("r") && th("r", "R", "num")}
              {/* What came out of P&L on the way to that R: the trading charges
                  and, on a margin trade, what the margin cost. Both are already
                  inside the P&L beside them — these say how much of it. */}
              {show("margin") && th("margin", "MTF cost", "num")}
              {show("charges") && th("charges", "Charges", "num")}
              {show("riskAmt") && th("riskAmt", "Risk", "num")}
              {/* The setup — what the chart looked like going in. Behind the
                  outcome because most rows have none of it recorded, and a
                  block of dashes shouldn't sit between a symbol and its P&L. */}
              {show("chart") && <th title="Charts saved against this trade in the diary">Chart</th>}
              {show("pattern") && th("pattern", "Pattern")}
              {show("distPivot") && th("distPivot", "Δ pivot", "num")}
              {show("vol_pct_avg") && th("vol_pct_avg", "Vol %", "num")}
              {show("weinstein_stage") && th("weinstein_stage", "Stg", "num")}
              {show("rs_rank") && th("rs_rank", "RS", "num")}
              {/* After RS, at the end of the setup block, as asked. They are
                  outcomes rather than setup, but they describe the PATH, and
                  sit better beside the chart column's cousins than wedged
                  between P&L and R, which already say where it ended. */}
              {show("mfe") && th("mfe", "MFE", "num")}
              {show("mae") && th("mae", "MAE", "num")}
              <th></th>
            </tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td className="fz fz-last">
                    <button className="tr-sym" onClick={() => setDetailId(t.id)}
                            title={`Open ${t.symbol}`}>
                      <b className="disp">{t.symbol}</b>
                    </button>
                    <span style={{ color: "var(--ink3)", fontSize: 11 }}> {t.exchange}</span>
                    {t.side === "short" && <span style={{ color: "var(--short)", fontSize: 10 }}> ▾</span>}
                    {/* No mark for a tagged mistake. It was an amber ▲ on nearly
                        every closed row, read as a warning, and explained only by
                        a line under the table. Mistakes are counted on Review and
                        Performance, and the tags are in each trade's panel. */}
                    {/* Red, and next to the name rather than in a column of its
                        own: this is a question about which row you are looking
                        at, so it belongs on the row's identity. Clicking the
                        symbol opens the panel that can settle it. */}
                    {isFlagged(t) && (
                      <span title={dupeNote(t)} style={{ color: "var(--short)", fontSize: 11,
                                                         marginLeft: 4, cursor: "help" }}>
                        <Flag size={10} strokeWidth={2.5} style={{ verticalAlign: "-1px" }} />
                      </span>)}
                  </td>
                  {show("sector") && (
                  <td className="tr-sect" title={sectorOf(t.symbol).sector}>
                    {sectorOf(t.symbol).sector || "—"}</td>
                  )}
                  {show("industry") && (
                  <td className="tr-sect" style={{ color: "var(--ink3)" }}
                      title={sectorOf(t.symbol).industry}>
                    {sectorOf(t.symbol).industry || "—"}</td>
                  )}
                  {show("mcap") && (
                  <td className="tr-cap" title={capOf.hint(t.symbol, t.entry_date) || undefined}>
                    {capOf(t.symbol, t.entry_date) || "—"}</td>
                  )}
                  {show("entry_date") && (
                  <td className="mono" style={{ fontSize: 12 }}>{t.entry_date}</td>
                  )}
                  {show("exit_date") && (
                  <td className="mono" style={{ fontSize: 12, color: t.exit_date ? "inherit" : "var(--ink3)" }}>
                    {t.exit_date || "open"}</td>
                  )}
                  {show("heldDays") && (
                  <td className="num" style={{ fontSize: 12, color: "var(--ink2)" }}
                      title={t.exit_date ? undefined : "Still open — counted to today"}>
                    {isFinite(t.heldDays) ? `${t.heldDays}d` : "—"}</td>
                  )}
                  {show("entry_price") && (
                  <td className="num" title={t.acquisition === "bonus"
                        ? "Bonus, split or allotment — these shares cost nothing, "
                          + "so the sale is all profit and there is no R to compute"
                        : undefined}>
                    {t.acquisition === "bonus"
                      ? <span className="tr-free">free</span>
                      : Number(t.entry_price).toFixed(2)}</td>
                  )}
                  {show("stop_loss") && (
                  <td className="num" title={t.stop_source === "assumed"
                        ? "Assumed at import, not a stop you set — every R on this row follows from it"
                        : undefined}>
                    {editStop === t.id ? (
                      <span className="tr-stopedit">
                        <input className="in" inputMode="decimal" autoFocus
                               aria-label={`Stop price for ${t.symbol}`}
                               value={priceDraft}
                               onChange={(e) => typePrice(t, e.target.value)}
                               {...stopKeys(t)} />
                        {/* onMouseDown, not onClick: blur fires first and would
                            close the editor before a click could land. */}
                        <button className="tr-stopok" data-stopedit={t.id}
                                disabled={savingStop}
                                onMouseDown={(e) => { e.preventDefault(); commitStop(t); }}
                                title="Save this stop">
                          <Check size={12} />
                        </button>
                        {stopErr && <i className="tr-stoperr">{stopErr}</i>}
                      </span>
                    ) : (
                      <>
                        {isFinite(num(t.stop_loss)) ? Number(t.stop_loss).toFixed(2) : "—"}
                        {/* Sits at the right edge of this cell, which puts it
                            between the two numbers it edits. */}
                        {onNoStopView && !hasRealStop(t) && canHaveStop(t) && onSaveStop && (
                          <button className="tr-stoppen"
                                  title="Type the stop — as a price or a percent"
                                  onClick={(e) => { e.stopPropagation(); beginStop(t); }}>
                            <Pencil size={11} />
                          </button>
                        )}
                      </>
                    )}
                    {t.stop_source === "assumed" && <i className="tr-assumed">assumed</i>}
                    {noStopOnRecord(t) && <i className="tr-assumed">no stop</i>}</td>
                  )}
                  {show("slPct") && (
                  <td className="num" style={{ fontSize: 12 }}>
                    {editStop === t.id ? (
                      <span className="tr-stopedit">
                        <input className="in tr-pctin" inputMode="decimal"
                               aria-label={`Stop percent for ${t.symbol}`}
                               value={pctDraft}
                               onChange={(e) => typePct(t, e.target.value)}
                               {...stopKeys(t)} />
                        <i className="tr-stophint">%</i>
                      </span>
                    ) : (
                      isFinite(t.slPct) ? pct(t.slPct, 1) : "—"
                    )}</td>
                  )}
                  {show("quantity") && (
                  <td className="num">{t.quantity}</td>
                  )}
                  {show("exposure") && (
                  <td className="num" style={{ fontSize: 12 }}
                      title="Entry price × quantity — what the position cost">
                    {isFinite(t.exposure) ? <Money v={t.exposure} note="Entry price × quantity — what the position cost" /> : "—"}</td>
                  )}
                  {show("avgExitPrice") && (
                  <td className="num" title={isPartial(t)
                        ? "Average of the sells so far — the rest is still open"
                        : undefined}>
                    {isFinite(t.avgExitPrice) ? t.avgExitPrice.toFixed(2) : "—"}
                    {isPartial(t) && <i className="tr-part">part</i>}</td>
                  )}
                  {show("exitPct") && (
                  <td className={`num ${isFinite(t.exitPct) ? (t.exitPct >= 0 ? "pos" : "neg") : ""}`}
                      style={{ fontSize: 12 }}
                      title="Price move from entry to the average exit, before charges">
                    {isFinite(t.exitPct) ? signedPct(t.exitPct) : "—"}</td>
                  )}
                  {show("pnl") && (
                  <td className={`num ${isFinite(t.pnl) ? (t.pnl >= 0 ? "pos" : "neg") : ""}`}>
                    {isFinite(t.pnl) ? <Money v={t.pnl} /> : "—"}</td>
                  )}
                  {show("r") && (
                  <td className={`num ${isFinite(t.r) ? (t.r >= 0 ? "pos" : "neg") : ""}`}
                      style={{ fontWeight: 500 }}>{isFinite(t.r) ? rfmt(t.r) : "—"}</td>
                  )}
                  {show("margin") && (
                  <td className="num" style={{ fontSize: 12, color: "var(--ink2)" }}>
                    {Number(t.margin) > 0
                      ? <Money v={t.margin} />
                      : t.interestUnknown ? <span title="Interest not counted — the entry date was estimated">—</span>
                      : "—"}</td>
                  )}
                  {show("charges") && (
                  <td className="num" style={{ fontSize: 12, color: "var(--ink2)" }}>
                    {Number(t.charges) > 0 ? <Money v={t.charges} /> : "—"}</td>
                  )}
                  {show("riskAmt") && (
                  <td className="num" style={{ fontSize: 12 }}
                      title={isFinite(t.riskPct)
                        ? `${pct(t.riskPct, 2)} of the account — the 1R every R above divides by`
                        : "No stop, so no 1R to divide by"}>
                    {isFinite(t.riskAmt) ? <Money v={t.riskAmt} note={isFinite(t.riskPct)
                      ? `${pct(t.riskPct, 2)} of the account — the 1R every R above divides by`
                      : undefined} /> : "—"}</td>
                  )}
                  {/* Clickable when there is one: opens the trade, where the
                      chart is actually rendered. A count only shows past one,
                      since "1" beside every charted row is noise. */}
                  {show("chart") && (
                  <td style={{ textAlign: "center" }}>
                    {charted.has(t.id) ? (
                      <button className="tr-chart" onClick={() => setDetailId(t.id)}
                              title={`${charted.get(t.id)} chart${charted.get(t.id) === 1 ? "" : "s"} — open ${t.symbol}`}>
                        <ImageIcon size={13} />
                        {charted.get(t.id) > 1 && <span>{charted.get(t.id)}</span>}
                      </button>
                    ) : (
                      <span style={{ color: "var(--rule)", fontSize: 11 }}>—</span>
                    )}
                  </td>
                  )}
                  {show("pattern") && (
                  <td style={{ fontSize: 12, color: "var(--ink2)" }}>{t.pattern || "—"}</td>
                  )}
                  {show("distPivot") && (
                  <td className="num" style={{ fontSize: 12,
                        color: t.distPivot > 5 ? "var(--short)" : "inherit" }}>
                    {isFinite(t.distPivot) ? `${t.distPivot >= 0 ? "+" : ""}${t.distPivot.toFixed(1)}%` : "—"}</td>
                  )}
                  {show("vol_pct_avg") && (
                  <td className="num" style={{ fontSize: 12,
                        color: isFinite(num(t.vol_pct_avg)) && num(t.vol_pct_avg) < 100 ? "var(--short)" : "inherit" }}>
                    {t.vol_pct_avg ? `${t.vol_pct_avg}%` : "—"}</td>
                  )}
                  {show("weinstein_stage") && (
                  <td className="num" style={{ fontSize: 12 }}>{t.weinstein_stage || "—"}</td>
                  )}
                  {show("rs_rank") && (
                  <td className="num" style={{ fontSize: 12 }}>{t.rs_rank || "—"}</td>
                  )}
                  {(() => {
                    const x = excursion(t);
                    const cell = (v, label) => {
                      if (x.state !== "measured" || !Number.isFinite(v)) {
                        return (
                          <td className="num" style={{ fontSize: 12, color: "var(--ink3)" }}
                              title={x.why || `No ${label} recorded`}>—</td>
                        );
                      }
                      return (
                        <td className={`num ${v > 0 ? "pos" : v < 0 ? "neg" : ""}`}
                            style={{ fontSize: 12 }}
                            title={`${label} ${rfmt(v)} — ${EXCURSION_NOTE}, through ${dmy(x.through)}`
                              + (x.stale ? ". Measured before this trade closed, so the end is missing" : "")}>
                          {rfmt(v)}{x.stale && <span style={{ color: "var(--ink3)" }}>*</span>}
                        </td>
                      );
                    };
                    return <>{show("mfe") && cell(x.mfe, "Best")}{show("mae") && cell(x.mae, "Worst")}</>;
                  })()}
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="x" onClick={() => onEdit(t)} aria-label="Edit"><Pencil size={13} /></button>
                    <button className="x" onClick={() => onDelete(t.id)} aria-label="Delete"><Trash2 size={13} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
            {/* Spanned to match whatever the column picker leaves showing: the
                columns before P&L, P&L, R, then the rest including the actions.
                Get that sum wrong and the whole row slides out of line under
                the headers without anything erroring. */}
            <tfoot className="stick">
              <tr className="tr-tot">
                <td colSpan={leadSpan}>
                  <b>{totals.n}</b> {totals.n === 1 ? "trade" : "trades"} shown
                  {/* Only when it differs ON SCREEN — the same string as the
                      total cell renders, not the raw value.

                      Testing the numbers instead was wrong by three orders of
                      magnitude: a book whose positions barely straddle 1 April
                      differed by a few hundred rupees, cleared a ₹1 threshold,
                      and then printed "₹15.26 L of it was realised inside this
                      window" beside a total of ₹15.26 L. A sentence drawing a
                      distinction the reader cannot see reads as a bug, and
                      there is no figure here it could usefully add. */}
                  {/* Not "of it" any more: it is no longer a share of the total
                      beside it. It counts every sell in the window across the
                      whole book, including positions this filter does not show
                      because their last exit falls outside it.

                      AND THE SCREEN HAS TO SAY SO, not only the hover. The
                      scope was in the title attribute and nowhere a reader
                      would find it, so on the Winners tab the line read as a
                      fact about the winners: three positions that banked
                      ₹2.47 L in the window sat under "₹77.1k realised
                      between these dates", the difference being losers the
                      tab was hiding. The proof it is not about the rows is
                      that Winners and Losers printed the same ₹77.1k. A
                      figure whose scope differs from the table it sits in
                      must name that scope where the figure is. */}
                  {isFinite(realisedHere) && money(realisedHere) !== money(totals.pnl) && (
                    <span className="tr-tot-win" title={REALISED_HERE_NOTE}>
                      {/* The note is on the figure as well as the phrase: the
                          figure carries its own hover now, and the inner title
                          is the one the pointer lands on over the digits. */}
                      <Money v={realisedHere} note={REALISED_HERE_NOTE} /> realised across the whole book
                      {" "}between these dates
                      {/*
                        THE REASON THEY DIFFER, ON SCREEN.

                        Two totals a quarter apart with nothing between them
                        reads as a broken report, however correct both are.
                        One sums the rows shown over their whole lives; the
                        other is the money that arrived in the window. Saying
                        so costs a line and removes the only reading a user
                        can otherwise reach — that the page is wrong.
                      */}
                      <i className="tr-tot-why">
                        every sell in the window, including positions this view hides —
                        while the P&amp;L beside it totals these rows over their whole lives
                      </i>
                    </span>
                  )}
                </td>
                {/* The cell's caveat rides on the two figures as well as the
                    cell, because each figure carries a hover of its own now
                    and the inner title is the one the pointer finds over the
                    digits. The "—" case still needs it on the td. */}
                {show("pnl") && (
                <td className={`num ${totals.withPnl === 0 ? "" : totals.pnl >= 0 ? "pos" : "neg"}`}
                    title={unmarkedNote}>
                  {/* A dash, not ₹0, when nothing in view has a P&L. Summing an
                      empty list gives zero, and zero here reads as "you made
                      nothing" rather than "there is nothing to add up" — which
                      is what the Open tab shows before any price is fetched.
                      The R column beside it has always said "—" for exactly
                      this, and the two disagreeing was the tell. */}
                  {totals.withPnl ? <Money v={totals.pnl} note={unmarkedNote} /> : "—"}
                  {/* The average under the total, in the same place the R
                      column puts its own caveat, so the footer reads as two
                      columns each explaining itself rather than as a row of
                      numbers with a note tacked on. Said "per trade" out loud
                      because this table has repeat symbols in it, and an
                      unlabelled average invites reading it per stock. */}
                  {isFinite(totals.avg) && totals.withPnl > 1 && (
                    <i className="tr-tot-sub"><Money v={totals.avg} note={unmarkedNote} /> per trade</i>
                  )}
                </td>
                )}
                {show("r") && (
                <td className={`num ${totals.r >= 0 ? "pos" : "neg"}`}
                    title={totals.withR < totals.n
                      ? `${totals.n - totals.withR} of these have no stop recorded, so no R`
                      : undefined}>
                  {totals.withR ? rfmt(totals.r, 1) : "—"}
                  {totals.withR > 0 && totals.withR < totals.n && (
                    <i className="tr-tot-sub">of {totals.withR}</i>
                  )}
                </td>
                )}
                {show("margin") && (
                <td className="num" style={{ color: "var(--ink2)" }}>
                  {totals.margin > 0 ? <Money v={totals.margin} /> : "—"}
                </td>
                )}
                {show("charges") && (
                <td className="num" style={{ color: "var(--ink2)" }}>
                  {totals.charges > 0 ? <Money v={totals.charges} /> : "—"}
                </td>
                )}
                <td colSpan={trailSpan}></td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
      )}
      {!(SHOW_CHART_WALL && asCharts) && !pictured && rows.length > 0 && (
        <div className="hint" style={{ marginTop: 8 }}>
          ▾ marks a short · click a symbol to open it · click any column to sort
        </div>
      )}

      {detailAt >= 0 && (
        <PositionDetail
          row={rows[detailAt]}
          diary={diary}
          /* The position the flag points at, which may well be filtered out of
             `rows` — it is looked up in `all` for exactly that reason. */
          twin={byId.get(rows[detailAt]?.possible_duplicate_of) || null}
          onAcknowledgeDuplicate={onAcknowledgeDuplicate}
          onAttachChart={onAttachChart}
          onRemoveChart={onRemoveChart}
          onClose={() => setDetailId(null)}
          onEdit={(t) => { setDetailId(null); onEdit(t); }}
          onExit={onExit ? (t) => { setDetailId(null); onExit(t); } : undefined}
          onDelete={async (t) => { setDetailId(null); await onDelete(t.id); }}
          // Steps through the list as filtered and sorted on screen, so the
          // order under the arrows is the order being looked at.
          onPrev={detailAt > 0 ? () => setDetailId(rows[detailAt - 1].id) : undefined}
          onNext={detailAt < rows.length - 1 ? () => setDetailId(rows[detailAt + 1].id) : undefined}
        />
      )}

      <style jsx>{`
        /* Cut with the whole name in the hover, so one long industry does
           not set the width of the column on every other row. */
        .tr-cap { font-size: 12px; white-space: nowrap; }
        .tr-sect { font-size: 12px; min-width: 104px; max-width: 150px;
                   overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        /* 130 keeps every tab and this whole row on one line at 1440. */
        .tr-search { position: relative; width: 130px; }
        .tr-search .in {
          padding: 6px 28px 6px 10px; font-size: 13px;
        }
        /*
          Centred on the field rather than the text, and sized to the tap
          target rather than to the glyph — so it stays comfortable to hit
          while the mark itself stays small enough to read as punctuation
          instead of as a second control competing with CSV beside it.
        */
        .tr-clear {
          position: absolute; top: 50%; right: 4px; transform: translateY(-50%);
          display: flex; align-items: center; justify-content: center;
          width: 20px; height: 20px; padding: 0;
          background: none; border: 0; border-radius: 50%;
          color: var(--ink3); cursor: pointer;
          transition: color 120ms ease, background 120ms ease;
        }
        .tr-clear:hover { color: var(--ink); background: var(--rule); }
        .tr-clear:active { transform: translateY(-50%) scale(0.92); }
        .tr-chip {
          display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
          border-left: 2px solid var(--brass); padding: 7px 0 7px 10px;
          margin-bottom: 12px; font-size: 12.5px; color: var(--ink2);
        }
        .tr-chip b { font-weight: 500; color: var(--ink); }
        .tr-chip-n { color: var(--ink3); font-size: 11.5px; }
        .tr-tot td {
          border-top: 1px solid var(--ink3); border-bottom: 0;
          font-size: 12px; padding-top: 8px;
        }
        .tr-tot b { font-weight: 500; }
        /* Beside the count rather than under the money: the cell it explains
           is right-aligned and narrow, and the count's cell is eleven columns
           of empty space that already carries the sentence about what is on
           screen. */
        .tr-tot-win { margin-left: 10px; color: var(--ink3); font-size: 11px; }
        /* Its own line under the figure it explains, not a parenthesis after
           it — the sentence is longer than the figure and would otherwise
           push the row's height around as the filter changes. */
        .tr-tot-why {
          display: block; font-style: normal; font-size: 10px;
          color: var(--ink3); opacity: 0.85; margin-top: 2px;
        }
        /* Under the figure, not beside it — inline, it pushed a right-aligned
           column out of true with the R values above it. */
        .tr-tot-sub {
          display: block; font-style: normal; font-size: 10px;
          color: var(--ink3); margin-top: 1px;
        }
        .tr-chart {
          background: none; border: 0; padding: 2px 4px; cursor: pointer;
          color: var(--brass); display: inline-flex; align-items: center; gap: 3px;
          font: inherit; font-size: 11px;
        }
        .tr-chart:hover { color: var(--ink); }
        /* Reads as text until you go near it — a sheet of rows, not a list
           of links. Same affordance as the Holdings table. */
        .tr-sym {
          background: none; border: 0; padding: 0; cursor: pointer;
          font: inherit; color: inherit; text-align: left;
          border-bottom: 1px solid transparent;
        }
        .tr-sym:hover { border-bottom-color: var(--brass); }
        /* Small, but never absent. Reading an R off a stop this app invented
           without knowing that is the one mistake this column can cause. */
        .tr-stopedit { display: inline-flex; align-items: center; gap: 4px; }
        .tr-stopedit .in { width: 78px; padding: 3px 6px; font-size: 12px; text-align: right; }
        .tr-stopedit .tr-pctin { width: 52px; }
        .tr-stophint { font-style: normal; font-size: 11px; color: var(--ink3); }
        .tr-stoperr {
          display: block; font-style: normal; font-size: 10px;
          color: var(--short); text-align: right; margin-top: 2px;
          white-space: normal; max-width: 150px;
        }
        .tr-stopok {
          display: inline-flex; align-items: center; justify-content: center;
          width: 20px; height: 20px; padding: 0; border-radius: 3px;
          border: 1px solid var(--long); background: var(--long);
          color: var(--paper); cursor: pointer;
        }
        /* Quiet until the row is hovered: it sits on ninety-seven rows at
           once, and a full column of icons reads as a column of buttons
           rather than as an offer. Always visible where there is no hover. */
        .tr-stoppen {
          margin-left: 5px; padding: 0; border: 0; background: none;
          color: var(--ink3); cursor: pointer; vertical-align: middle;
          opacity: 0; transition: opacity 120ms;
        }
        tr:hover .tr-stoppen, .tr-stoppen:focus-visible { opacity: 1; }
        .tr-stoppen:hover { color: var(--brass); }
        @media (hover: none) { .tr-stoppen { opacity: 1; } }
        .tr-assumed {
          display: block; font-style: normal; font-size: 9px;
          letter-spacing: 0.06em; text-transform: uppercase; color: var(--brass);
        }
        /* Reads as a word rather than a price, because 0.00 in this column
           looks like a broken row and that is exactly the confusion that
           started all this. */
        /* An average of the sells so far reads as a final price unless it
           says otherwise, and a half-sold position's average is not where
           the trade ended. */
        .tr-part {
          display: block; font-style: normal; font-size: 9px;
          letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink3);
        }
        .tr-free {
          font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase;
          color: var(--ink3);
        }
      `}</style>
    </div>
  );
}
