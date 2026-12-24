/**
 * Exits: the colour, order and seat of every dot, the groups, the unit, what
 * was kept, and the trades that could not be read, named today and tomorrow.
 */
import { readFileSync, readdirSync } from "node:fs";
import { test, eq, ok, near } from "./harness.mjs";
import { exitsBook, exitsShown, exitsUnit, keptClass, keptOverall, keptLists, bestToSold, exitsLayout, FEW, seatsFor, middleSize,
         exitText, exitStrip, setAsideUnread, tradesLine, KEPT } from "@/lib/pictures";
import { noteUnread, unreadReader } from "@/lib/unread";
import { measurePaths } from "@/lib/measure";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
let n = 0;
/* Entry 100, stop 93: 7% is one R. Every one a day after the last. */
const T = (best, exit, o = {}) => ({ id: `t${String(n++).padStart(5, "0")}`, symbol: "ACME", exchange: "NSE", side: "long", status: "closed", quantity: 10,
  entry_price: 100, exit_price: 100 + exit, stop_loss: 93, stop_source: "recorded", entry_date: "2026-03-02", exit_date: "2026-03-20",
  pct_to: "2026-03-20", best_pct: best, worst_pct: -1, path_to: "2026-03-20", mfe_r: best / 7, mae_r: -0.1, ...o });
const assumed = { stop_source: "assumed", path_to: null, mfe_r: null, mae_r: null };
const view = (rows, unit, older, group) => exitsShown(exitsBook(rows, unit), older, group);
const all = (c) => c.shown + Object.values(c.why).reduce((a, b) => a + b, 0);
const mixed = (k) => Array.from({ length: k }, (_, i) => T(8 + (i * 37) % 90, i % 3 ? ((8 + (i * 37) % 90) * ((i * 13) % 100)) / 100 : -1 - (i % 9)));

test("colour: a loss, 49%, 50%, at entry, sold at its best", () => {
  const c = (best, exit) => KEPT[keptClass(exitsBook([T(best, exit)], "pct").list[0])].id;
  eq(c(20, -1), "loss"); eq(c(100, 49), "some"); eq(c(20, 10), "most", "half is most"); eq(c(20, 0), "some", "at entry is no loss");
  eq(c(20, 20), "most"); eq(c(20, 23), "most", "sold above every close");
  const r = exitsBook([T(14, 7)], "r").list[0]; eq(KEPT[keptClass(r)].id, "most", "half in R too, rounding and all");
});

test("order: worst loss first, then the least kept, and colours never interleave", () => {
  const { dots } = view([T(20, 18), T(20, -2), T(20, 4), T(20, -9), T(20, 12), T(20, 1)], "pct");
  eq(dots.map((p) => Math.round(p.exit)).join(), "-9,-2,1,4,12,18");
  const c = view(mixed(150), "pct").dots.map(keptClass);
  ok(c.every((v, i) => !i || v >= c[i - 1])); eq(new Set(c).size, 3);
});

test("a seat for every trade, none touching, left to right", () => {
  for (const k of [15, 29, 90, 150]) {
    const { seats, dot, inner } = seatsFor(k); eq(seats.length, k);
    let least = Infinity;
    seats.forEach((a, i) => { ok(a.y >= -1e-9 && Math.abs(a.x) <= 1);
      if (i) ok(a.t >= seats[i - 1].t); seats.slice(i + 1).forEach((b) => { least = Math.min(least, Math.hypot(a.x - b.x, a.y - b.y)); }); });
    ok(least >= dot * 2, `${k}: ${least} for dots of ${dot * 2}`); ok(inner > 0.4);
  }
  eq(seatsFor(0).seats.length, 0);
});

test("the words in the middle stay clear of the dots, on a phone too", () => {
  for (const k of [15, 29, 49, 90, 150]) for (const [R, o] of [[330, { most: 46, under: 36, gap: 14 }], [170, { most: 34, under: 26, gap: 10 }]]) {
    const inner = seatsFor(k).inner * R, size = middleSize("Nothing", inner, o);
    ok(Math.hypot((7 * size * 0.56) / 2, o.under + size * 0.74) + o.gap <= inner, `${k} at ${R}`); ok(size > 20);
  }
});

test("groups: an edge belongs to the group above, and they add up to All", () => {
  const g = (r) => view([T(r * 7, 1)], "r").groups.slice(1).findIndex((x) => x.n);
  eq(g(1.99), 0); eq(g(2), 1); eq(g(4.99), 1); eq(g(5), 2);
  const two = [0.1, 0.3, 1.1, 2.3, 7.7, 19.9].map((d) => T(0, 0, { entry_price: 333.3, stop_loss: 333.3 - d, exit_price: 333.3 + 2 * d, mfe_r: 1.2 }));
  eq(view(two, "r").groups[2].n, 6, "2R worked out from prices is 2R");
  for (const unit of ["r", "pct"]) { const [a, ...rest] = view(mixed(90), unit).groups; eq(rest.reduce((s, x) => s + x.n, 0), a.n); }
  const one = view([T(20, 5)], "r", 0, 3); eq(one.group, 0, "an empty group is not stayed in"); eq(one.dots.length, 1);
  ok(/view\.groups\.filter\(\(b\) => b\.n > 0\)/.test(src("components/journal/pictures/Exits.jsx")));
});

test("what was kept is total over total", () => {
  const v = view([T(10, 10), T(90, 37)], "pct"); near(v.kept, 0.47, 1e-9, "not the 71% the two average to");
  eq(view([T(20, 2), T(10, -9)], "pct").kept, null); eq(keptOverall([]), null);
  ok(/view\.kept == null \? "Nothing"/.test(src("components/journal/pictures/Exits.jsx")));
});

test("the unit: R where most stops are real, % where most are not", () => {
  const real = [T(20, 9), T(20, 9)], guess = [T(20, 9, assumed), T(20, 9, assumed)];
  const b = exitsBook([...real, guess[0]]); eq(b.unit, "r"); eq(b.list.length, 2); eq(b.why.noReal, 1);
  ok(/1 has no real stop, so no R\./.test(tradesLine(exitsShown(b).counts)));
  eq(exitsUnit([...real, ...guess]), "r", "exactly half"); eq(exitsUnit([real[0], ...guess]), "pct");
  eq(exitsBook([real[0], ...guess]).list.length, 3, "% leaves none of them out");
  eq(exitsUnit([real[0], ...guess.map((t) => ({ ...t, pct_to: null }))]), "r", "only the measured are asked");
  const s = src("components/journal/pictures/Exits.jsx"); ok(!/useUnit|setUnit/.test(s)); ok(/In %, because these/.test(s));
});

test("a book of 1,200 draws 150, and every figure is of those", () => {
  const rows = mixed(1200), v = view(rows, "pct");
  eq(v.n, 1200); eq(v.dots.length, 150); eq(v.from, 1050); eq(v.to, 1200); eq(v.hasNewer, false);
  const last = new Set(rows.slice(-150).map((t) => t.id)); ok(v.dots.every((p) => last.has(p.id)));
  eq(keptLists(v.dots).reduce((a, l) => a + l.length, 0), 150);
  near(v.kept, v.dots.reduce((a, p) => a + p.exit, 0) / v.dots.reduce((a, p) => a + p.best, 0), 1e-12);
  const seen = new Set(); for (let i = 0; i < 8; i++) view(rows, "pct", i).dots.forEach((p) => seen.add(p.id));
  eq(seen.size, 1200, "Older reaches every one, once"); eq(view(rows, "pct", 99).older, 7);
});

test("shown and left out are every row", () => {
  const rows = [...mixed(200), T(3, 1), T(9, 2, { status: "open" }), T(9, 2, { pct_to: null, path_to: null }),
    T(9, 2, { exit_date: "2026-03-02" }), T(20, 9, assumed), T(20, 9, { best_pct: null, mfe_r: null })];
  for (const unit of ["r", "pct"]) for (const older of [0, 1]) for (const g of [0, 1, 2, 3]) {
    const { counts, dots } = view(rows, unit, older, g); eq(all(counts), rows.length, `${unit} ${older} ${g}`); eq(counts.shown, dots.length);
  }
  const line = tradesLine(view(rows, "pct", 0, 1).counts); ok(/1 never got 5% in front\./.test(line)); ok(/in the other groups\./.test(line)); ok(/older or newer than these\./.test(line));
});

/* ---- the lists ------------------------------------------------------ */

test("the three lists hold every dot once and nothing else", () => {
  const rows = [...mixed(400), T(3, 1), T(20, 9, assumed)];
  for (const unit of ["r", "pct"]) for (const older of [0, 1, 2]) for (const g of [0, 1, 2, 3]) {
    const { dots } = view(rows, unit, older, g), lists = keptLists(dots);
    eq(lists.length, 3); ok(lists.every((l, c) => l.every((p) => keptClass(p) === c)), "each under its own colour");
    eq(lists.flat().map((p) => p.id).sort().join(), dots.map((p) => p.id).sort().join(), `${unit} ${older} ${g}`);
  }
  eq(KEPT.map((k) => k.text).join("|"), "Ended in loss|Gave most of it back|Kept most of it");
  eq(keptLists([]).map((l) => l.length).join(), "0,0,0");
});

test("each list in its order, and a tie by the trade", () => {
  const show = (rows) => keptLists(view(rows, "pct").dots).map((l) => l.map((p) => `${Math.round(p.best)}/${Math.round(p.exit)}`).join(" "));
  const rows = [T(10, -9), T(50, -1), T(30, -8), T(60, 25), T(20, 1), T(90, 44), T(20, 20), T(90, 50), T(40, 38)];
  eq(show(rows).join(" | "), "50/-1 30/-8 10/-9 | 90/44 60/25 20/1 | 90/50 40/38 20/20");
  const odd = [333.3, 77.7, 1234.55, 9.1, 41.35, 607.9, 88.8, 512.3].map((e, i) =>
    T(21.3 + i * 1.7, 0, { entry_price: e, stop_loss: e * 0.93, exit_price: e * (1 + (1.2 + i * 1.7) / 100) }));
  eq(keptLists(view(odd, "pct").dots)[1].map((p) => p.id).join(), odd.map((t) => t.id).join(), "20.1 given back is 20.1, whatever the prices");
  /* 20 given back each, 12 kept each, worked out from prices that do not divide. */
  const tied = [T(30, 10), T(40, -1), T(35, 15), T(21, -20), T(15, 12), T(13, 12), T(33.3, 13.3), T(14, 12)];
  const ids = (l) => keptLists(l).map((x) => x.map((p) => p.id).join()).join("|"), d = view(tied, "pct").dots;
  eq(ids(d), ids([...d].reverse()), "whatever order they arrive in");
  eq(keptLists(d)[1].map((p) => p.id).join(), [tied[0], tied[2], tied[6]].map((t) => t.id).join(), "ties by the trade's key");
  eq(keptLists(d)[2].map((p) => p.id).join(), [tied[4], tied[5], tied[7]].map((t) => t.id).join());
});

test("a row reads best, then sold: one decimal, a real minus, no plus", () => {
  const p = (b, e, u) => exitsBook([T(b * (u === "r" ? 7 : 1), e * (u === "r" ? 7 : 1))], u).list[0];
  eq(bestToSold(p(7.1, -1.1, "r"), "r"), "7.1R → −1.1R"); eq(bestToSold(p(25.68, 8, "r"), "r"), "25.7R → 8.0R");
  eq(bestToSold(p(41.9, 17.84, "pct"), "pct"), "41.9% → 17.8%"); eq(bestToSold(p(12, -6.8, "pct"), "pct"), "12.0% → −6.8%");
  for (const u of ["r", "pct"]) for (const d of view(mixed(90), u).dots) ok(/^\d+\.\d(R|%) → −?\d+\.\d(R|%)$/.test(bestToSold(d, u)), bestToSold(d, u));
});

test("names and dots: hover shows, a click picks, only a clicked dot opens a list", () => {
  const s = src("components/journal/pictures/Exits.jsx");
  const fn = (name) => { const i = s.indexOf(`const ${name} = `); return s.slice(i, s.indexOf("\n  };", i)); };
  ok(/onPointerEnter=\{\(e\) => \{ if \(e\.pointerType === "mouse"\) setOver\(p\.id\); \}\}/.test(s), "hover does not pick");
  ok(/opacity: lit && p\.id !== lit \? 0\.35 : 1/.test(s) && /const lit = over &&/.test(s), "only a row fades the others");
  ok(/setOpen/.test(fn("pickDot"))); ok(!/setOpen/.test(fn("pickRow")));
  eq(s.split("scrollIntoView").length, 2, "one scroll in the picture"); ok(/scrollIntoView\(\{ block: "nearest", behavior: calm\(\) \? "auto" : "smooth" \}\)/.test(fn("pickRow")));
  const keys = fn("onKey"); ok(/setSel\(/.test(keys) && !/pickDot|setOpen/.test(keys), "the keys open nothing");
  ok(/const fresh = [^\n]*setOpen\(SHUT\)/.test(s)); ok(/setGroup\(groups\[b\.i\]\); fresh\(\)/.test(s)); ok(/setSel\(null\); fresh\(\)/.test(s));
  ok(/\{l\.length > FIRST && \(/.test(s) && /FIRST = 6/.test(s)); ok(/!l\.length && [^\n]*None here/.test(s));
  ok(s.indexOf("<Picked at") < s.indexOf('className="pic-lists"') && s.indexOf('className="pic-lists"') < s.indexOf("<TradesFoot"));
});

test("the counts open nothing: the old path is gone from the app", () => {
  const files = readdirSync(new URL("../../src", import.meta.url), { recursive: true }).filter((f) => /\.jsx?$/.test(f));
  ok(files.length > 100);
  for (const f of files) ok(!/\b(onKept|keptQuery|keptTest|useKept|keptOnly|KEPT_PARAMS)\b|pic-kept/.test(readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8")), f);
  ok(!/params\.get\("(kept|unit|up|from|to)"\)/.test(src("app/(app)/trades/page.jsx")), "an old link is the plain page");
});

/* ---- the drawing ---------------------------------------------------- */

const PHONE = 280;   // the card's inside on a 360px phone, with room to spare
test("up to 14: close together, clear of each other, the edges and the number", () => {
  for (const W of [PHONE, 318, 700, 1182]) for (let k = 1; k <= FEW; k++) for (const big of ["Nothing", "100%", "7%"]) {
    const l = exitsLayout(k, W, big), at = `${k} at ${W}, ${big}`; eq(l.at.length, k);
    const words = [[big.length * l.big.size * 0.56, l.big.y - l.big.size * 0.74, l.big.y], [(big === "Nothing" ? 12 : 16) * 8.2, l.small.y - 12, l.small.y + 4]];
    l.at.forEach((a, i) => {
      ok(a.x - l.r >= 0 && a.x + l.r <= W && a.y - l.r >= 0 && a.y + l.r <= l.H, `inside: ${at}`);
      l.at.slice(i + 1).forEach((b) => ok(Math.hypot(a.x - b.x, a.y - b.y) >= l.r * 2 + 2, `apart: ${at}`));
      for (const [w, top, bottom] of words) {
        const dx = Math.max(0, Math.abs(a.x - l.cx) - w / 2), dy = Math.max(0, top - a.y, a.y - bottom);
        ok(Math.hypot(dx, dy) >= l.r + 4, `words: ${at}`);
      }
      if (i) ok(a.x >= l.at[i - 1].x - 1e-6 || k > 8, "left to right");
    });
    ok(Math.min(...l.at.map((a) => a.y)) - l.r <= 6, `no empty band above: ${at}`); ok(l.H - l.small.y <= 12, "nor below");
    ok(l.r >= 9, `a dot still big enough to see: ${at}`);
  }
  const wide = (k) => exitsLayout(k, 700, "50%");
  eq(wide(1).at[0].x, 350); eq(wide(1).r, 17); eq(wide(2).at[0].y, wide(2).at[1].y); near(wide(2).at[1].x - wide(2).at[0].x, 48, 0.01);
  near(Math.hypot(wide(7).at[0].x - wide(7).at[1].x, wide(7).at[0].y - wide(7).at[1].y), 48, 0.01);
  ok(wide(8).H < 220 && wide(14).H < 220 && wide(1).H <= 120, "the height is what the dots need");
});

test("15 to 150 are drawn exactly as before the lists came", () => {
  /* Every seat, the radius, the hole and the height at three widths, taken from
     the code of f895d4b. Change it only when the half circle is meant to change. */
  let h = 5381; const add = (s) => { for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; };
  for (const W of [318, 700, 1182]) for (let k = 15; k <= 150; k++) {
    const l = exitsLayout(k, W), R = Math.min(330, W / 2 / 1.05);
    add([l.H, l.r, seatsFor(k).inner * R, ...l.at.flatMap((s) => [s.x, s.y])].map((v) => v.toFixed(4)).join());
  }
  eq(h, 2055283457);
});

test("the picked trade: its words, and labels that never overlap or leave", () => {
  const p = (b, e, u = "r") => exitsBook([T(b * (u === "r" ? 7 : 1), e * (u === "r" ? 7 : 1))], u).list[0];
  eq(exitText(p(33.7, 17.2), "r"), "gave back 16.5R of 33.7R"); eq(exitText(p(0.7, -1), "r"), "was up +0.7R, ended in loss");
  eq(exitText(p(3, 3), "r"), "sold at its best"); eq(exitText(p(20, 9, "pct"), "pct"), "gave back 11.0% of 20.0%");
  for (const W of [310, 700, 1180]) for (const [b, e] of [[33.7, 17.2], [0.7, -1], [3, 3], [2, 0], [2, 0.1], [0.5, -9], [4, 3.9], [90, 0.2]]) {
    const { labels } = exitStrip(p(b, e), "r", W);
    labels.forEach((l, i) => { ok(l.x0 >= 0 && l.x1 <= W, `${l.id} ${W}`);
      labels.slice(i + 1).forEach((o) => ok(l.row !== o.row || l.x1 < o.x0 || o.x1 < l.x0, `${l.id}/${o.id} ${b} ${e} ${W}`)); });
  }
});

/* ---- trades that could not be read ---------------------------------- */

const store = new Map();
const remembering = () => { store.clear(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }; };

test("an unreadable trade is named with its reason, after a reload too", () => {
  remembering();
  const dead = T(9, 2, { symbol: "GONE", pct_to: null }), fresh = T(9, 2, { symbol: "NEW", pct_to: null });
  const split = T(9, 2, { symbol: "SPLIT", best_pct: null });
  noteUnread({ failed: [{ t: dead, why: "HTTP 404" }] });
  const s = setAsideUnread(exitsShown(exitsBook([dead, fresh, split, T(20, 10)], "pct")).counts, unreadReader());
  eq(s.why.unmeasured, 1, "only the one nobody asked about"); eq(s.failed.length, 1); eq(s.failed[0], dead);
  const line = tradesLine(s);
  ok(/2 could not be read: GONE \(the price source has nothing under this name\); SPLIT \(its price history does not match/.test(line), line);
  eq(s.shown + Object.values(s.why).reduce((a, b) => a + b, 0) + s.unread.reduce((a, g) => a + g.symbols.length, 0), 4);
});

test("reading it, or correcting the trade, makes it new again", () => {
  remembering();
  const t = T(9, 2, { pct_to: null });
  noteUnread({ failed: [{ t, why: "no bars" }] }); ok(unreadReader()(t));
  eq(unreadReader()({ ...t, symbol: "RENAMED" }), null);
  noteUnread({ read: [t] }); eq(unreadReader()(t), null);
  globalThis.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  noteUnread({ failed: [{ t, why: "x" }] }); eq(unreadReader()(t), null, "blocked storage costs the memory only");
});

test("Measure them goes when only failed trades are left, and Try again takes just those", () => {
  const f = src("components/journal/pictures/TradeFrame.jsx");
  ok(/\{\(waiting > 0 \|\| busy\) && \(\s*<button/.test(f)); ok(/start\(rows\.filter\(\(t\) => !again\.has\(t\)\)/.test(f));
  ok(/again\.size > 0 && \(\s*<button[^>]*onClick=\{\(\) => start\(ask\.failed/.test(f));
  ok(/noteUnread\(result\)/.test(f));
});

test("a pass says which trades failed, and a refusal is not one of them", async () => {
  const was = globalThis.fetch;
  const rows = ["DEAD", "BUSY", "FINE"].map((symbol) => T(9, 2, { symbol, pct_to: null, path_to: null }));
  const bars = Array.from({ length: 18 }, (_, i) => ({ d: `2026-03-${String(i + 2).padStart(2, "0")}`, o: 100, h: 104, l: 96, c: 101 }));
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ bars: { "FINE:NSE": bars }, error: null,
    skipped: [{ key: "DEAD:NSE", why: "HTTP 404" }, { key: "BUSY:NSE", why: "HTTP 429" }] }) });
  const r = await measurePaths(rows, null, { pct: true });
  globalThis.fetch = was;
  eq(r.failed.map((f) => `${f.t.symbol} ${f.why}`).join(), "DEAD HTTP 404"); eq(r.read.map((t) => t.symbol).join(), "FINE");
});
