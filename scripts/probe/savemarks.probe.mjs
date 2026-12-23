import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { markPatch, markSaver } from "@/lib/marks";

/** NINETEEN SAVES ON EVERY LOAD, for prices that arrived in one call. */
const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const sql = read("supabase/060_save_marks.sql").replace(/--.*$/gm, "");
const db = read("src/lib/db.js");
const MARKS = ["last_price", "last_price_at", "prev_close", "day_high", "day_low", "peak_mark"];

/* ---- what a quote writes ------------------------------------------- */

test("a quote without a close or a range clears them, and never the peak", () => {
  const p = markPatch({ side: "long", peak_mark: 140 }, { price: 100, at: "now" });
  eq(JSON.stringify(p), JSON.stringify({
    last_price: 100, last_price_at: "now", prev_close: null, day_high: null, day_low: null, peak_mark: 140,
  }));
  eq(markPatch({ side: "long" }, { price: 0 }), null, "no price, nothing written");
  eq(markPatch({ side: "long" }, undefined), null);
});

test("the peak takes the session extreme on the trade's own side", () => {
  const hit = { price: 100, at: "now", dayHigh: 110, dayLow: 92 };
  eq(markPatch({ side: "long", peak_mark: 105 }, hit).peak_mark, 110);
  eq(markPatch({ side: "short", peak_mark: 95 }, hit).peak_mark, 92);
});

/* ---- which way it is saved ------------------------------------------ */

const rows = [{ id: "a", last_price: 1 }, { id: "b", last_price: 2 }];
function saver(together) {
  const calls = { together: 0, alone: 0, warned: 0 };
  const save = markSaver({
    together: async (m) => { calls.together += 1; return together(m); },
    alone: async (m) => { calls.alone += 1; return m.id === "bad" ? null : m; },
    warn: () => { calls.warned += 1; },
  });
  return { save, calls };
}

test("with the function there, one request saves the lot", async () => {
  const { save, calls } = saver((m) => ({ data: m, error: null }));
  eq((await save(rows)).length, 2);
  eq(calls.together, 1); eq(calls.alone, 0); eq(calls.warned, 0);
  await save([]);
  eq(calls.together, 1, "nothing to save asks nothing");
});

test("before 060 has run it saves row by row, and asks only once", async () => {
  const { save, calls } = saver(() => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }));
  eq((await save(rows)).length, 2); eq((await save(rows)).length, 2);
  eq(calls.together, 1); eq(calls.alone, 4);
});

test("any other refusal keeps the good rows, and tries the function again", async () => {
  const { save, calls } = saver(() => ({ data: null, error: { code: "42501", message: "row-level security" } }));
  eq((await save([...rows, { id: "bad" }])).length, 2, "one bad row fails alone");
  await save(rows);
  eq(calls.together, 2);
  const thrown = saver(() => { throw new Error("offline"); });
  eq((await thrown.save(rows)).length, 2);
});

test("a row the function did not save is said, not swallowed", async () => {
  const { save, calls } = saver((m) => ({ data: m.slice(0, 1), error: null }));
  eq((await save(rows)).length, 1); eq(calls.warned, 1);
});

test("db.js wires both writes", () => {
  ok(/together: \(marks\) => supabase\.rpc\("save_marks", \{ p_marks: marks \}\)/.test(db));
  ok(/alone: async \(\{ id, \.\.\.patch \}\) => \{[\s\S]{0,120}\.from\("trades"\)\s*\.update\(patch\)\s*\.eq\("id", id\)/.test(db));
});

/* ---- the migration --------------------------------------------------- */

test("save_marks runs as the user, on the user's own rows", () => {
  ok(/security invoker/.test(sql) && !/security definer/.test(sql));
  ok(/set search_path = public/.test(sql));
  ok(/t\.user_id = auth\.uid\(\)/.test(sql));
  ok(/revoke all on function public\.save_marks\(jsonb\) from public, anon;/.test(sql));
  eq((sql.match(/grant execute [^;]*;/g) || []).join(), "grant execute on function public.save_marks(jsonb) to authenticated;");
});

test("it writes the mark columns and nothing else", () => {
  eq((sql.match(/\bupdate\b/g) || []).length, 1, "one statement");
  ok(!/\b(insert|delete|execute format)\b/.test(sql));
  const set = sql.slice(sql.indexOf("set last_price"), sql.indexOf("from jsonb_to_recordset"));
  const cols = [...set.matchAll(/^\s*(?:set )?(\w+)\s*= /gm)].map((m) => m[1]);
  eq(cols.join(), MARKS.join());
});

test("the peak is kept, the rest are cleared", () => {
  ok(/peak_mark\s*= coalesce\(m\.peak_mark, t\.peak_mark\)/.test(sql));
  eq((sql.match(/coalesce/g) || []).length, 1, "only the peak is coalesced");
});
