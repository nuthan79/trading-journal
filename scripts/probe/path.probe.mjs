import { test, eq, ok } from "./harness.mjs";
import { tradePath, pathOutcomes, FREE_AT_R, POWER_R, POWER_DAYS, STALL_SESSIONS, STALL_BAND_R } from "@/lib/path";
import { readFileSync } from "node:fs";

/* Entry 100, stop 90 — 1R is ten points. Sessions skip a weekend on purpose,
   so anything counting calendar days instead of bars gets it wrong. */
const DAYS = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09",
              "2026-01-12", "2026-01-13", "2026-01-14", "2026-01-15", "2026-01-16"];
const T = (o = {}) => ({
  entry_price: 100, stop_loss: 90, side: "long", stop_source: "recorded",
  entry_date: "2026-01-05", exit_date: "2026-01-16", ...o,
});
const bars = (closes, opens) =>
  closes.map((c, i) => ({
    d: DAYS[i], c,
    o: opens ? opens[i] : c,
    h: Math.max(c, opens ? opens[i] : c) + 1,
    l: Math.min(c, opens ? opens[i] : c) - 1,
  }));

test("MFE and MAE come off the closes", () => {
  const p = tradePath(T({ r: 2.5 }), bars([100, 105, 118, 112, 96, 104, 110, 108, 122, 125]));
  eq(p.mfeR, 2.5, "best close 125 is +2.5R");
  eq(p.maeR, -0.4, "worst close 96 is −0.4R");
});

test("the entry day is excluded", () => {
  /* That bar holds the move before the position existed; counting it makes a
     gap-up on the entry date read as favourable excursion. */
  const p = tradePath(T({ exit_date: "2026-01-07", r: 0.1 }), bars([140, 101, 101]));
  eq(p.mfeR, 0.1, "the 140 open-day bar must not count");
});

test("days to MFE are counted in sessions, not dates", () => {
  const p = tradePath(T({ r: 2.5 }), bars([100, 105, 112, 118, 130, 128, 126, 124, 122, 125]));
  eq(p.daysToMfe, 4, "2026-01-09 is the fourth session after entry, not the fifth day");
});

test(`power needs ${POWER_R}R inside ${POWER_DAYS} sessions`, () => {
  const fast = tradePath(T({ r: 2.5 }), bars([100, 105, 112, 118, 130, 128, 126, 124, 122, 125]));
  ok(fast.isPower, "3R on session four is a power trade");
  const slow = tradePath(T({ r: 2.5 }), bars([100, 101, 103, 105, 108, 112, 130, 124, 122, 125]));
  ok(!slow.isPower, "3R on session six is not");
});

test("an assumed stop is refused outright", () => {
  eq(tradePath(T({ stop_source: "assumed", r: 2 }), bars([100, 130, 130])), null,
     "R against a stop nobody set is not R");
});

/* ---- the gap check, which was backwards on the first attempt ----------- */

test("drifting down through breakeven is NOT a gap", () => {
  /* The session closing below entry OPENED above it, so breakeven traded that
     day and was there to be taken. */
  const t = T({ r: -0.8, breakeven_ack_at: "2026-01-08T05:00:00Z" });
  const p = tradePath(t, bars([100, 108, 118, 116, 110, 104, 99, 96, 93, 92],
                              [100, 107, 117, 117, 111, 105, 103, 98, 95, 93]));
  eq(p.gappedThroughBreakeven, false);
  eq(pathOutcomes(t, p).brokeAcked, true, "acked, drifted, closed below — the one judgement");
});

test("gapping over breakeven must not accuse anybody", () => {
  const t = T({ r: -0.8, breakeven_ack_at: "2026-01-08T05:00:00Z" });
  const p = tradePath(t, bars([100, 108, 118, 116, 110, 104, 88, 86, 84, 92],
                              [100, 107, 117, 117, 111, 105, 89, 87, 85, 90]));
  eq(p.gappedThroughBreakeven, true, "prev close above, this open below — price jumped the level");
  eq(pathOutcomes(t, p).brokeAcked, false);
});

test("no opens in the data leaves the gap question unanswered", () => {
  /* Undecidable must stay null and never read as false — false is the value
     that accuses somebody of something the data cannot show. */
  const t = T({ r: -0.8, breakeven_ack_at: "2026-01-08T05:00:00Z" });
  const noOpens = DAYS.map((d, i) => ({ d, c: [100, 108, 118, 116, 110, 104, 99, 96, 93, 92][i] }));
  const p = tradePath(t, noOpens);
  eq(p.gappedThroughBreakeven, null);
  eq(pathOutcomes(t, p).brokeAcked, false);
});

test("never acked means no verdict either way", () => {
  const t = T({ r: -0.8 });
  const p = tradePath(t, bars([100, 108, 118, 116, 110, 104, 99, 96, 93, 92],
                              [100, 107, 117, 117, 111, 105, 103, 98, 95, 93]));
  const o = pathOutcomes(t, p);
  eq(o.brokeAcked, false, "the app suggested it; they never said they did it");
  eq(o.roundTripped, true, `reached ${FREE_AT_R}R and finished at or below entry`);
});

/* ---- no move: fifteen sessions inside ±1R ------------------------------ */

/* Weekday sessions from Mon 5 Jan 2026, as many as asked; an OPEN position
   entered the Friday before, so session one is the first bar. Entry 100,
   stop 90 — 1R is ten points, so ±1R is 110 / 90 on the close. Highs and
   lows sit one point either side unless a spike is asked for. */
const sessions = (n) => {
  const out = [];
  for (let d = new Date(Date.UTC(2026, 0, 5)); out.length < n; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
};
const openT = (o = {}) => T({ entry_date: "2026-01-02", exit_date: null, ...o });
const run = (closes, spike = {}) => {
  const ds = sessions(closes.length);
  return closes.map((c, i) => ({ d: ds[i], o: c, c, h: spike[i + 1]?.h ?? c + 1, l: spike[i + 1]?.l ?? c - 1 }));
};
const flat = (n, c = 103) => Array(n).fill(c);

test("closes inside ±1R for fifteen sessions: stalled", () => {
  eq(STALL_SESSIONS, 15); eq(STALL_BAND_R, 1);
  const p = tradePath(openT(), run(flat(20)));
  eq(p.stall, "stalled");
  eq(p.stallComplete, true);
  eq(p.stallStirred, false);
  eq(p.stallSessions, 15);
});

test("a close at +1R on session 14 clears it", () => {
  const c = flat(20); c[13] = 110;
  eq(tradePath(openT(), run(c)).stall, "stirred");
});

test("a close at −1R on session 3 is NOT this flag — that is the stop problem", () => {
  const c = flat(20); c[2] = 90;
  const p = tradePath(openT(), run(c));
  eq(p.stall, "stirred");
  eq(p.stallStirred, true);
});

test("touching +1R intraday without closing there is still no move — closes, not highs", () => {
  const p = tradePath(openT(), run(flat(20), { 6: { h: 114 }, 9: { l: 86 } }));
  ok(p.mfeIntradayR >= 1.4, "the fixture really does spike past +1R intraday");
  ok(p.maeIntradayR <= -1.4, "and past −1R");
  eq(p.stall, "stalled");
});

test("eight sessions in is pending — neither flagged nor cleared", () => {
  const p = tradePath(openT(), run(flat(8)));
  eq(p.stall, "pending");
  eq(p.stallComplete, false);
  eq(p.stallStirred, false);
  eq(p.stallSessions, 8);
  ok(p.stall !== "stalled" && p.stall !== "stirred", "a third state, not a false");
});

test("+1R on session 30 does not count: the window is the first fifteen", () => {
  const c = flat(35); c[29] = 115;
  const p = tradePath(openT(), run(c));
  ok(p.mfeR >= 1.5, "it did get there, later");
  eq(p.stall, "stalled");
});

test("Holdings reads the constants and says where fifteen came from", () => {
  const src = readFileSync(new URL("../../src/components/journal/Holdings.jsx", import.meta.url), "utf8");
  const tag = src.slice(src.indexOf('className="ps-stall"'), src.indexOf("}>no move</span>"));
  ok(tag.length > 0, "the tag is there");
  ok(/\$\{STALL_SESSIONS\} sessions since entry/.test(tag), "the count is the constant");
  ok(!/\b15\b/.test(tag), "no literal 15 in the tag");
  ok(/came from[\s\S]*this book's own trades, so treat it as a prompt to look, not a rule\./.test(tag),
     "the provenance sentence");
  ok(/r\.stall_state === "stalled" && r\.status !== "closed"/.test(src), "open positions, stalled only");
  ok(/--stall:/.test(readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8")), "its own token");
  ok(/tr\[data-stall="1"\] > td:first-child \{ box-shadow: inset 3px 0 0 var\(--stall\)/.test(src), "the 3px edge");
});

test("saving paths survives a database without stall_state (migration 059 not run)", () => {
  /* db.js is stubbed in probes, so this reads its source. */
  const db = readFileSync(new URL("../../src/lib/db.js", import.meta.url), "utf8");
  const fn = db.slice(db.indexOf("export async function savePaths"), db.indexOf("/* -------------------------------- diary"));
  ok(/\.\.\.\(stallColumn \? \{ stall_state: r\.stall_state \?\? null \} : \{\}\)/.test(fn), "sent only while known to exist");
  ok(/missingStallColumn\(error\)\) \{\s*stallColumn = false;\s*return write\(r\);/.test(fn), "dropped and retried on refusal");
  ok(/stall_state: "059_stall_state\.sql"/.test(db), "the hint names the file");
  const m = readFileSync(new URL("../../src/lib/measure.js", import.meta.url), "utf8");
  ok(/stall_state: p\.stall,/.test(m), "the measure pass writes it");
});
