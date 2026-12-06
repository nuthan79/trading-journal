import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { tradingViewTicker, yahooTicker } from "@/lib/quotes";
import { watchlistFrom, watchlistTickers } from "@/lib/watchlist";

const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const read = (p) => readFileSync(path.join(SRC, p), "utf8");

/**
 * COPY WHAT IS ON SCREEN TO A TRADINGVIEW WATCHLIST — AND ONLY THAT.
 *
 * Looking at closed trades, copy those closed trades, never the whole book.
 * Spellings checked against TradingView's own symbol search, 6 Dec 2026.
 */

test("India: the exchange as a prefix, the symbol as TradingView spells it", () => {
  eq(tradingViewTicker("RELIANCE", "NSE"), "NSE:RELIANCE");
  eq(tradingViewTicker("reliance", "bse"), "BSE:RELIANCE");
  eq(tradingViewTicker("BAJAJ-AUTO", "NSE"), "NSE:BAJAJ_AUTO", "a hyphen is an underscore there");
  eq(tradingViewTicker("BAJAJ-AUTO", "BSE"), "BSE:BAJAJ_AUTO");
  eq(tradingViewTicker("M&M", "NSE"), "NSE:M&M", "and & stays");
});

test("BSE takes the symbol, never the scrip code", () => {
  /* A BSE row carries both; only the symbol is a ticker. */
  const row = { symbol: "ABB", exchange: "BSE", c: "500002" };
  eq(tradingViewTicker(row.symbol, row.exchange), "BSE:ABB");
  ok(!watchlistFrom([row]).includes("500002"));
});

test("US venues, including the two TradingView files under other names", () => {
  eq(tradingViewTicker("AAPL", "NASDAQ"), "NASDAQ:AAPL");
  eq(tradingViewTicker("KO", "NYSE"), "NYSE:KO");
  eq(tradingViewTicker("ACU", "AMEX"), "AMEX:ACU");
  eq(tradingViewTicker("SPY", "ARCA"), "AMEX:SPY", "NYSE Arca is AMEX on TradingView, not NSE:SPY");
  eq(tradingViewTicker("AAAU", "BATS"), "CBOE:AAAU", "Cboe BZX is CBOE");
});

test("a US share class keeps its dot — this is not yahooTicker in disguise", () => {
  eq(tradingViewTicker("BRK.B", "NYSE"), "NYSE:BRK.B");
  eq(yahooTicker("BRK.B", "NYSE"), "BRK-B", "and Yahoo's own rule is untouched");
});

test("an unknown or missing exchange is India", () => {
  eq(tradingViewTicker("TCS", ""), "NSE:TCS");
  eq(tradingViewTicker("TCS", undefined), "NSE:TCS");
  eq(tradingViewTicker("TCS", "MCX"), "NSE:TCS");
  eq(tradingViewTicker("", "NSE"), null, "no symbol, no ticker");
  eq(tradingViewTicker("  ", "NSE"), null);
});

test("three trades on one stock are one line, in first-seen order", () => {
  const rows = [
    { symbol: "TCS", exchange: "NSE" }, { symbol: "INFY", exchange: "NSE" },
    { symbol: "TCS", exchange: "NSE" }, { symbol: "TCS", exchange: "NSE" },
    { symbol: "INFY", exchange: "BSE" },
  ];
  eq(watchlistFrom(rows), "NSE:TCS, NSE:INFY, BSE:INFY", "the BSE listing is its own line");
  eq(watchlistTickers(rows).length, 3, "and the count on the button says so");
});

test("a row with no symbol is dropped, not written as NSE:", () => {
  eq(watchlistFrom([{ symbol: "", exchange: "NSE" }, { exchange: "NSE" }, { symbol: "TCS" }]), "NSE:TCS");
  ok(!/NSE:(,|$)/.test(watchlistFrom([{ symbol: null }, { symbol: "A" }])));
});

test("nothing on screen is an empty string, not a throw", () => {
  eq(watchlistFrom([]), "");
  eq(watchlistFrom(undefined), "");
  eq(watchlistFrom(null), "");
});

/* ---- wiring: the screen's visible rows, never the book --------------- */

test("Trades copies its visible rows — never all, closed or open", () => {
  const src = read("components/journal/Trades.jsx");
  const tags = src.match(/<CopyToTradingView\b[^>]*\/>/g) || [];
  eq(tags.length, 1, "one button");
  ok(/\srows=\{rows\}/.test(tags[0]), `hands over rows: ${tags[0]}`);
  ok(!/=\{(all|closed|open)\b/.test(tags[0]), "not the whole book");
});

test("Holdings copies its visible rows — never open or closed", () => {
  const src = read("components/journal/Holdings.jsx");
  const tags = src.match(/<CopyToTradingView\b[^>]*\/>/g) || [];
  eq(tags.length, 1, "one button");
  ok(/\srows=\{rows\}/.test(tags[0]), `hands over rows: ${tags[0]}`);
  ok(!/=\{(all|closed|open)\b/.test(tags[0]), "not the book");
});

test("the button copies only what it was handed, says the count, and catches a refusal", () => {
  const src = read("components/journal/CopyToTradingView.jsx");
  ok(!/useJournal|\ball\b\s*[,)}]|\bclosed\b\s*[,)}]/.test(src), "it never reaches past its rows");
  ok(/const tickers = watchlistTickers\(rows\);/.test(src));
  ok(/Copy \{n\} to TradingView/.test(src), "the count is in the label");
  ok(/disabled=\{!n\}/.test(src), "and nothing to copy is a disabled button");
  const handler = src.slice(src.indexOf("const copy = async"), src.indexOf("return (", src.indexOf("const copy = async")));
  ok(/try \{\s*await navigator\.clipboard\.writeText\(text\);/.test(handler), "the clipboard call is inside a try");
  ok(/\} catch \{\s*setManual\(text\);/.test(handler), "a refusal puts the list in a box to copy by hand");
  ok(/copied — paste into a TradingView watchlist\./.test(handler));
  ok(!/download|Blob|createObjectURL/i.test(src), "clipboard only");
});
