import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { atOnce } from "@/lib/atOnce";

const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const read = (p) => readFileSync(path.join(SRC, p), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * REFRESH PRICES WAITED ON ITS SAVES ONE BY ONE.
 *
 * Measured on ledgerr.app, a 23-position US book: 2.2 s for the quotes, then
 * 23 sequential row updates of ~175 ms — four seconds of a seven-second click.
 * The saves are independent rows; they go out together now, and one bad row
 * still fails alone, which was the only reason given for doing them in turn.
 */

test("the work runs side by side, not end to end", async () => {
  const t0 = Date.now();
  const got = await atOnce(Array.from({ length: 16 }, (_, i) => i), async (i) => { await sleep(60); return i; });
  const took = Date.now() - t0;
  eq(got.length, 16);
  /* In turn this is 960 ms; eight at a time is two waves, ~120 ms. */
  ok(took < 400, `took ${took} ms for 16 × 60 ms`);
});

test("never more than the limit in flight", async () => {
  let now = 0, most = 0;
  await atOnce(Array.from({ length: 30 }, (_, i) => i), async () => {
    now += 1; most = Math.max(most, now);
    await sleep(10);
    now -= 1;
  }, { limit: 8 });
  eq(most, 8, "a big book is not thirty requests at once");
});

test("one failure is reported and the rest are kept, in their order", async () => {
  const errors = [];
  const got = await atOnce(["A", "B", "C", "D"], async (s) => {
    await sleep(s === "A" ? 30 : 5);           // finishing out of order
    if (s === "B") throw new Error("row refused");
    return s === "D" ? null : `${s}!`;          // D had no quote: nothing to keep
  }, { onError: (err, s) => errors.push(`${s}:${err.message}`) });
  eq(got.join(), "A!,C!", "given order, the failure and the null left out");
  eq(errors.join(), "B:row refused");
});

test("nothing to do is nothing, at once", async () => {
  eq((await atOnce([], async () => 1)).length, 0);
});

test("the row-by-row save goes through atOnce, not a loop of awaits", () => {
  /* The path for a database without migration 060 — see savemarks.probe.mjs. */
  const db = read("lib/db.js");
  const fn = db.slice(db.indexOf("export async function markOpenPositions"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  ok(/return atOnce\(marks, alone, \{ onError: \(err, m\) => warn\(m\.id, err\?\.message\) \}\);/.test(read("lib/marks.js")),
     "the saves go out together, and a thrown one is logged, not fatal");
  ok(/const marked = await saveMarks\(marks\);/.test(body) && !/for \(const/.test(body), "no sequential loop left");
  ok(/return !error && data \? data : null;/.test(db), "a refused save is left out, not kept");
  ok(/return \{ marked, error: marked\.length \? null : "Nothing could be marked" \}/.test(body),
     "and the caller's contract is unchanged");
});
