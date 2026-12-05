import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { adjustForSplits } from "@/lib/splits";
import { splitTimeline, ratioLabel, longDay } from "@/lib/splitEvents";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");

/**
 * A SPLIT LEAVES A RECORD ON THE TRADE, AND NEVER BECOMES ONE.
 *
 * split_adjusted_to (056) remembered THAT a position was restated, and nothing
 * else — so an entry the user paid ₹2,400 for read ₹240 the next day with
 * nothing on the trade to say why. Migration 058 keeps what the row said
 * before, one dated row per split, beside trade_exits and not in trades.
 */

test("the adjustment hands back the stop it is about to change", () => {
  const t = { id: "t1", symbol: "X", exchange: "NSE", entry_date: "2026-01-05",
              quantity: 100, entry_price: 2400, stop_loss: 2200, exits: [] };
  const p = adjustForSplits(t, [{ date: "2026-08-14", ratio: 10 }]);
  eq(p.was.stop_loss, 2200);
  eq(p.was.quantity, 100);
  eq(p.was.entry_price, 2400);
  const none = adjustForSplits({ ...t, stop_loss: null }, [{ date: "2026-08-14", ratio: 10 }]);
  eq(none.was.stop_loss, null, "no stop is no stop, not zero");
});

const ev = (split_date, ratio, was, created_at = "2026-08-20T10:00:00Z") => ({
  split_date, ratio, created_at,
  was_quantity: was[0], was_entry_price: was[1], was_stop_loss: was[2],
});

test("one split reads its before from the record and its after from the row", () => {
  const row = { quantity: 1000, entry_price: 240, stop_loss: 220,
                split_adjusted_to: "2026-08-14",
                splitEvents: [ev("2026-08-14", 10, [100, 2400, 2200])] };
  const [s, ...rest] = splitTimeline(row);
  eq(rest.length, 0);
  eq(s.kind, "split");
  eq(s.label, "10:1");
  eq(s.date, "2026-08-14");
  eq(JSON.stringify(s.figures), JSON.stringify({ quantity: [100, 1000], entry: [2400, 240], stop: [2200, 220] }));
});

test("the after is what the row says now, not what the ratio would make it", () => {
  /* The stop was corrected after the split: 230, not the 220 a ratio gives. */
  const row = { quantity: 1000, entry_price: 240, stop_loss: 230,
                splitEvents: [ev("2026-08-14", 10, [100, 2400, 2200])] };
  eq(splitTimeline(row)[0].figures.stop.join(), "2200,230");
});

test("two splits applied as one factor: figures once, on the last of them", () => {
  /* A 2:1 then a 5:1, restated together by ten. Neither alone made 100 into 1,000. */
  const row = { quantity: 1000, entry_price: 240, stop_loss: null,
                splitEvents: [ev("2026-03-02", 2, [100, 2400, null]), ev("2026-07-01", 5, [100, 2400, null])] };
  const t = splitTimeline(row);
  eq(t.map((x) => x.label).join(), "2:1,5:1");
  eq(t[0].figures, null, "the first split carries no figures");
  eq(t[1].figures.quantity.join(), "100,1000");
  eq(t[1].together, 2);
  eq(t[1].figures.stop, null, "no stop recorded, none shown");
});

test("two separate adjustments: the first ends where the second began", () => {
  const row = { quantity: 2000, entry_price: 120, stop_loss: 110,
                splitEvents: [
                  ev("2025-05-01", 10, [100, 2400, 2200], "2025-05-10T09:00:00Z"),
                  ev("2026-08-14", 2, [1000, 240, 220], "2026-08-20T09:00:00Z"),
                ] };
  const [a, b] = splitTimeline(row);
  eq(a.figures.quantity.join(), "100,1000", "from the second adjustment's own record");
  eq(a.figures.entry.join(), "2400,240");
  eq(b.figures.quantity.join(), "1000,2000", "and the last one to the row as it stands");
});

test("restated before the record existed: the date, and no invented figures", () => {
  const row = { quantity: 1000, entry_price: 240, stop_loss: 220, split_adjusted_to: "2026-08-14", splitEvents: [] };
  const t = splitTimeline(row);
  eq(t.length, 1);
  eq(t[0].kind, "restated");
  eq(t[0].date, "2026-08-14");
  ok(!("figures" in t[0]) && !("ratio" in t[0]), "nothing rebuilt from a ratio");
  eq(splitTimeline({ quantity: 10, splitEvents: [] }).length, 0, "never split, nothing to say");
  eq(splitTimeline({ quantity: 10 }).length, 0);
});

test("ratios read as the exchange says them, dates as the calendar does", () => {
  eq(ratioLabel(10), "10:1");
  eq(ratioLabel(1.5), "3:2", "TRENT");
  eq(ratioLabel(2), "2:1", "a 1:1 bonus");
  eq(ratioLabel(0.1), "1:10", "a consolidation");
  /* Hand-parsed: in New York, new Date("2026-08-14") is the 13th. */
  eq(longDay("2026-08-14"), "14 Aug 2026");
});

test("the record is written after the adjustment, and failing to write it never undoes one", () => {
  const db = read("src/lib/db.js");
  const fn = db.slice(db.indexOf("export async function applySplitAdjustments"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  const mark = body.indexOf("split_adjusted_to: p.split_adjusted_to");
  const insert = body.indexOf('from("trade_splits").insert(');
  ok(mark > 0 && insert > mark, "inserted only once the position is restated and marked");
  ok(/if \(recErr\) unrecorded\.push\(recErr\)/.test(body), "a failed insert is collected, not thrown mid-plan");
  ok(body.indexOf("throw new Error(isMissingTable(unrecorded[0])") > body.indexOf('track("splits_adjusted"'),
     "and said once every position has landed");
  for (const f of ["split_date: s.date", "ratio: s.ratio", "was_quantity: p.was?.quantity",
                   "was_entry_price: p.was?.entry_price", "was_stop_loss: p.was?.stop_loss"]) {
    ok(body.includes(f), `row carries ${f}`);
  }
  const list = db.slice(db.indexOf("export async function listSplitsByTrade"));
  ok(/from\("trade_splits"\)/.test(list.slice(0, 600)) && /isMissingTable\(error\)\) return \{\}/.test(list.slice(0, 600)),
     "read like the exits, and empty before 058 runs");
});

test("the layout loads splits in the same round trip and lays them on each trade", () => {
  const l = read("src/app/(app)/layout.jsx");
  const boot = l.slice(l.indexOf("const [t, d, fl, ex, sp, sv, ac] = await Promise.all(["));
  ok(boot.length > 0 && boot.slice(0, 700).includes("listSplitsByTrade()"), "inside the boot Promise.all");
  ok(/Promise\.all\(\[listTrades\(\), listExitsByTrade\(\), listSplitsByTrade\(\)\]\)/.test(l),
     "and on reload, so a split just applied shows at once");
  ok(/return \{ \.\.\.t, exits: real, splitEvents \}/.test(l), "withExits attaches them");
  ok(/splitEvents: w\.splitEvents/.test(l), "and they survive derivePosition, which does not return them");
  const pd = read("src/components/journal/PositionDetail.jsx");
  ok(!/listSplitsByTrade|trade_splits/.test(pd), "the panel never fetches on its own");
});

test("the panel renders the record under its own class, from stored figures", () => {
  const pd = read("src/components/journal/PositionDetail.jsx");
  ok(/splitTimeline\(row\)/.test(pd));
  ok(/className="pd-corp"/.test(pd) && /\.pd-corp-say/.test(pd));
  /* .pd-split is the P&L sentence. Exactly its two existing uses. */
  eq((pd.match(/className="[^"]*pd-split/g) || []).length, 1, ".pd-split is not reused for stock splits");
  eq((pd.match(/\.pd-split[\s.:{,\[]/g) || []).length - (pd.match(/not \.pd-split/g) || []).length, 1,
     "nor restyled");
  ok(/Restated for a split on \{longDay\(corp\.date\)\}/.test(pd), "the honest short form");
  ok(!/corp\.ratio/.test(pd), "no figure in the panel is worked out from the ratio");
});

test("migration 058: a table beside trade_exits, cascading, with trade_exits' own policy", () => {
  const m = read("supabase/058_trade_splits.sql");
  const x = read("supabase/007_partial_exits.sql");
  ok(/create table if not exists public\.trade_splits/.test(m));
  ok(/trade_id\s+uuid not null references public\.trades\s+on delete cascade/.test(m));
  ok(/user_id\s+uuid not null references auth\.users\s+on delete cascade/.test(m));
  ok(/ratio\s+numeric not null check \(ratio > 0\)/.test(m));
  for (const c of ["split_date  date    not null", "was_quantity", "was_entry_price", "was_stop_loss"]) ok(m.includes(c), c);
  ok(/alter table public\.trade_splits enable row level security/.test(m));
  const policy = (sql, tbl) => sql.match(new RegExp(`create policy own_rows on public\\.${tbl} for all\\s+to authenticated\\s+using \\(auth\\.uid\\(\\) = user_id\\) with check \\(auth\\.uid\\(\\) = user_id\\);`))?.[0]
    ?.replace(tbl, "T");
  ok(policy(x, "trade_exits"), "found trade_exits' policy");
  eq(policy(m, "trade_splits"), policy(x, "trade_exits"), "the same policy, word for word");
  ok(!/alter table public\.trades/.test(m), "and nothing added to trades");
});
