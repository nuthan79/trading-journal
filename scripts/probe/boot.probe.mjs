import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq } from "./harness.mjs";
import { yahooFetch } from "@/lib/yahoo";
import { getQuotes } from "@/lib/quotes";

const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
const read = (p) => readFileSync(path.join(SRC, p), "utf8");

/**
 * WAITS WITH NO END.
 *
 * Nothing covered any of this, which is how it shipped: a Yahoo request that
 * accepted the connection and then stalled hung with nothing to stop it, and
 * the host fallback is serial, so one bad symbol paid both hosts' hangs end
 * to end while its batch of four waited.
 */

const realFetch = globalThis.fetch;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const sleep = (ms) => new Promise((r) => realSetTimeout(r, ms));
const abortError = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });

/* A request that accepts and never answers — but, like the real fetch, gives
   up when its signal is aborted. Without a signal it hangs for ever. */
const stall = (url, init = {}) => new Promise((_, reject) => {
  init.signal?.addEventListener("abort", () => reject(abortError()));
});

/* The outcome within `guard` ms, or "hung" — so a missing timeout fails the
   test instead of hanging the suite. */
const within = (p, guard) => Promise.race([
  p.then(() => "resolved", (e) => `rejected:${e?.name}`),
  sleep(guard).then(() => "hung"),
]);

test("a request that never answers is given up on at the timeout", async () => {
  globalThis.fetch = stall;
  try {
    const t0 = Date.now();
    eq(await within(yahooFetch("https://query1.finance.yahoo.com/x", 60), 1000), "rejected:AbortError",
       "must reject, not hang");
    ok(Date.now() - t0 < 600, `took ${Date.now() - t0}ms for a 60ms bound`);
  } finally { globalThis.fetch = realFetch; }
});

test("a body that stalls after the headers is bounded too", async () => {
  /* fetch() resolves on headers; a year of bars arrives after. */
  globalThis.fetch = async (url, init) => ({
    ok: true, status: 200,
    json: () => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(abortError()))),
  });
  try {
    const res = await yahooFetch("https://query1.finance.yahoo.com/x", 60);
    eq(await within(res.json(), 1000), "rejected:AbortError", "json() must reject, not hang");
  } finally { globalThis.fetch = realFetch; }
});

test("a good response leaves no timer behind, and nor does a bad one", async () => {
  const pending = new Set();
  globalThis.setTimeout = (fn, ms, ...a) => { const id = realSetTimeout(fn, ms, ...a); pending.add(id); return id; };
  globalThis.clearTimeout = (id) => { pending.delete(id); return realClearTimeout(id); };
  try {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ fine: 1 }) });
    const res = await yahooFetch("https://query1.finance.yahoo.com/x", 5000);
    eq((await res.json()).fine, 1);
    eq(pending.size, 0, "the timer must be cleared once the body is read");

    globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({}) });
    const bad = await yahooFetch("https://query1.finance.yahoo.com/x", 5000);
    eq(bad.status, 429);
    eq(pending.size, 0, "nobody reads a refused body, so its timer goes at once");
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    globalThis.fetch = realFetch;
  }
});

test("a timed-out host falls through to the next one, as any failure does", async () => {
  /* query1 stalls, query2 answers. The real six-second bound is compressed
     so the test does not wait for it; nothing else here sleeps that long. */
  const asked = [];
  globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 6000 ? 30 : ms, ...a);
  globalThis.fetch = (url, init) => {
    asked.push(new URL(url).host);
    if (url.includes("query1")) return stall(url, init);
    return Promise.resolve({ ok: true, status: 200, json: async () => ({
      chart: { result: [{ meta: { regularMarketPrice: 123.45, chartPreviousClose: 120, currency: "INR" } }] },
    }) });
  };
  try {
    const got = await within(getQuotes([{ symbol: "BOOTPROBE", exchange: "NSE" }], "yahoo"), 2000);
    eq(got, "resolved", "the batch must finish");
    const [q] = await getQuotes([{ symbol: "BOOTPROBE", exchange: "NSE" }], "yahoo");
    eq(q?.price, 123.45, "priced from the second host");
    eq(asked.join(), "query1.finance.yahoo.com,query2.finance.yahoo.com");
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.fetch = realFetch;
  }
});

test("every Yahoo call in quotes, bars and market goes through yahooFetch", () => {
  for (const f of ["lib/quotes.js", "lib/bars.js", "lib/market.js"]) {
    const src = read(f);
    ok(/yahooFetch\(url\)/.test(src), `${f} uses yahooFetch`);
    const bare = src.match(/(?<![A-Za-z_.])fetch\(/g) || [];
    eq(bare.length, 0, `${f} has a bare fetch(`);
  }
  ok(/signal: ctl\.signal/.test(read("lib/yahoo.js")), "and yahooFetch passes its signal");
});

/**
 * SAVES ASK THE STORED SESSION WHO IS WRITING, NOT THE AUTH SERVER.
 *
 * getUser() validates the JWT over the network on every call; it sat in front
 * of all nineteen write paths. The id only fills user_id — RLS is the check.
 */
test("db.js never calls supabase.auth.getUser()", () => {
  const src = read("lib/db.js");
  ok(!/auth\.getUser\(/.test(src), "a network round trip in front of every save");
  ok(/const uid = async \(\) => \(await supabase\.auth\.getSession\(\)\)\.data\.session\?\.user\?\.id;/.test(src));
});

test("the reset page keeps its deliberate grace period", () => {
  /* It LOOKS like the same unguarded getSession().then() and is not: declaring
     readiness too early told people with valid recovery links they had expired. */
  ok(/RECOVERY_GRACE_MS/.test(read("app/reset/page.jsx")));
});
