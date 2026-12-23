/**
 * Table or a picture. The classic table is what everybody gets until they say
 * otherwise, and the flag takes the whole thing away again.
 */
import { readFileSync } from "node:fs";
import { test, eq, ok } from "./harness.mjs";
import { readView, viewKeyFor, TABLE } from "@/lib/useViewChoice";
import { HOLDING_VIEWS, TRADE_VIEWS, LOADERS } from "@/components/journal/pictures/views";
import { setStorageUser } from "@/lib/browserStore";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const store = new Map();
const working = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
const ALLOWED = HOLDING_VIEWS.map(([id]) => id);

test("missing, unknown and unreadable all mean Table", () => {
  globalThis.localStorage = working; store.clear();
  eq(readView("k", ALLOWED), TABLE, "nothing stored");
  for (const junk of ["", "null", "charts", "LANES", "{}", "table"]) {
    store.set("k", junk); eq(readView("k", ALLOWED), TABLE, junk);
  }
  store.set("k", "lanes"); eq(readView("k", ALLOWED), "lanes");
  eq(readView("k", []), TABLE, "a view this version no longer has");
  globalThis.localStorage = { getItem() { throw new Error("blocked"); } };
  eq(readView("k", ALLOWED), TABLE, "storage that throws");
  globalThis.localStorage = working;
});

test("Depths is gone, and whoever had it open gets the table", () => {
  globalThis.localStorage = working;
  store.set("k", "depths"); eq(readView("k", ALLOWED), TABLE);
  eq(ALLOWED.join(), "hanging,lanes"); ok(!LOADERS.depths);
});

test("whoever had the Exit map open gets Exits", () => {
  globalThis.localStorage = working;
  store.set("k", "map"); eq(readView("k", TRADE_VIEWS.map(([id]) => id)), "map");
  eq(TRADE_VIEWS.map((v) => v.join(":")).join(), "flight:Paths,map:Exits,bars:Bars");
  ok(/import\("\.\/Exits"\)/.test(String(LOADERS.map)));
});

test("two books, two accounts and two screens never share a choice", () => {
  const keys = new Set();
  for (const who of ["ann", "bea"]) {
    setStorageUser(who);
    for (const screen of ["holdings", "trades"]) for (const book of ["IN", "US"]) keys.add(viewKeyFor(screen, book));
  }
  setStorageUser(null);
  eq(keys.size, 8);
});

test("switching books re-reads the choice on the same render", () => {
  const s = src("lib/useViewChoice.js");
  ok(/if \(state\.key !== key\) setState\(\{ key, view: readView\(key, allowed\) \}\)/.test(s));
  ok(/localStorage\.setItem\(key, next\)/.test(s) && /\[key\]\)/.test(s), "written to the key now open");
});

for (const [file, table] of [["Holdings", 'className="card scroll ps-table"'], ["Trades", 'className="card scroll"']]) {
  const s = src(`components/journal/${file}.jsx`);

  test(`${file}: with the flag off, neither the switch nor a picture renders`, () => {
    ok(/const pictured = SHOW_PICTURES && chosenView !== TABLE( && !kept)?;/.test(s));
    const before = (needle) => s.slice(Math.max(0, s.indexOf(needle) - 160), s.indexOf(needle));
    ok(/SHOW_PICTURES && \(/.test(before("<ViewSwitch")), "the switch is behind the flag");
    ok(/\bpictured && (\(|rows\.length > 0 \?|<?)/.test(before("<PictureCard")), "the picture is behind it too");
    eq(s.split("<PictureCard").length, 2); eq(s.split("<ViewSwitch").length, 2);
  });

  test(`${file}: the picture is handed rows, never the book`, () => {
    const tag = s.slice(s.indexOf("<PictureCard"), s.indexOf("/>", s.indexOf("<PictureCard")));
    ok(/ rows=\{rows\}/.test(tag), tag);
    ok(!/=\{(all|open|closed)\}/.test(tag), "nothing wider than what is on screen");
  });

  test(`${file}: Columns goes while a picture shows, the table card stays put otherwise`, () => {
    ok(/\{!pictured && \(\s*<ColumnPicker/.test(s));
    eq(s.split(table).length, 2, "one table, drawn by one piece of code");
    ok(!/\{!pictured && \(\s*<(CopyToTradingView|SavedViews)/.test(s));
  });
}

test("a Table user downloads no picture", () => {
  ok(/import\("\.\/pictures"\)/.test(src("lib/useKept.js")) && !/from "[^"]*pictures"/.test(src("lib/useKept.js")));
  const all = ["Holdings", "Trades", "pictures/PictureCard", "pictures/ViewSwitch"]
    .map((f) => src(`components/journal/${f}.jsx`)).join("\n") + src("components/journal/pictures/views.js");
  ok(!/from "[^"]*(Hanging|Lanes|FlightPaths|Exits|Bars|lib\/pictures)"/.test(all),
     "pictures are reached through import() only");
});
