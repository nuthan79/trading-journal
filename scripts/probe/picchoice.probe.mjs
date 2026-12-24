/**
 * How the Trades pictures were last set, there again after a reload, and only
 * for the account and the book that set it. And Paths opening its trade.
 *
 * The hook itself is run, on React's server renderer: a render from nothing is
 * what a reload is.
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test, eq, ok } from "./harness.mjs";
import { usePicChoice, picKeyFor, readPic, PIC_CHOICES } from "@/lib/usePicChoice";
import { EXITS, WINDOWS } from "@/lib/pictures";
import { setStorageUser } from "@/lib/browserStore";
import { setActiveRegion } from "@/lib/regions";

const src = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const pic = (f) => src(`components/journal/pictures/${f}.jsx`);
const store = new Map();
const working = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
const fresh = () => { store.clear(); globalThis.localStorage = working; setStorageUser(null); setActiveRegion("IN"); };
const reload = (name) => {
  let got; const seen = [];
  renderToStaticMarkup(createElement(() => { got = usePicChoice(name); seen.push(got[0]); return null; }));
  return { value: got[0], first: seen[0], choose: got[1], show: got[2] };
};

test("each setting comes back after a reload, on the first render", () => {
  for (const [name, allowed] of Object.entries(PIC_CHOICES)) for (const v of [...allowed].reverse()) {
    fresh(); eq(reload(name).value, allowed[0], `${name} starts as it always did`);
    reload(name).choose(v); eq(reload(name).first, v, `${name}: ${v}, with no flash of the default`);
  }
  eq(Object.values(PIC_CHOICES).map((a) => a[0]).join(), "pct,new,20,all,first,all,all");
});

test("two accounts, two books and an R and a % book keep their own", () => {
  fresh();
  const each = (f) => ["ann", "bea"].forEach((who, i) => ["IN", "US"].forEach((book, j) => { setStorageUser(who); setActiveRegion(book); f(i * 2 + j); }));
  const v = PIC_CHOICES["exits-group-r"];
  each((i) => reload("exits-group-r").choose(v[i])); each((i) => eq(reload("exits-group-r").value, v[i]));
  each(() => eq(reload("exits-group-pct").value, "all"));
  eq(new Set(Object.keys(PIC_CHOICES).flatMap((n) => ["IN", "US"].map((b) => picKeyFor(n, b)))).size, Object.keys(PIC_CHOICES).length * 2);
  fresh();
  const s = src("lib/usePicChoice.js");
  ok(/const now = state\.key === key \? state : \{ key, value: readPic\(key, allowed\) \}/.test(s) && /return \[now\.value/.test(s), "a book switched under a picture is read again on that render");
});

test("unknown values and storage that throws give the defaults", () => {
  fresh();
  for (const [name, allowed] of Object.entries(PIC_CHOICES)) for (const junk of ["", "null", "Infinity", "R", "50", "{}"]) {
    store.set(picKeyFor(name, "IN"), junk); eq(reload(name).value, allowed[0], `${name}: ${junk}`);
  }
  const no = () => { throw new Error("blocked"); };
  globalThis.localStorage = { getItem: no, setItem: no };
  const r = reload("unit"); eq(r.value, "pct"); r.choose("r"); eq(readPic("k", ["a", "b"]), "a");
  fresh();
});

test("All trades is stored as a word", () => {
  fresh(); reload("paths-size").choose("all");
  eq([...store.values()].join(), "all"); eq(reload("paths-size").value, "all");
  const f = pic("FlightPaths");
  ok(/size = sizeId === "all" \? Infinity : Number\(sizeId\)/.test(f)); ok(/setSize\(next === Infinity \? "all" : String\(next\)\)/.test(f));
  ok(WINDOWS.every((w) => PIC_CHOICES["paths-size"].includes(String(w)))); eq(PIC_CHOICES["paths-size"].length, WINDOWS.length + 1);
  for (const u of ["r", "pct"]) eq(EXITS[u].groups.length, PIC_CHOICES[`exits-group-${u}`].length, "a word for every group");
});

test("what cannot be shown today is still chosen tomorrow", () => {
  fresh(); reload("unit").choose("r"); const before = [...store].join();
  reload("unit"); eq([...store].join(), before, "looking writes nothing"); eq(reload("unit").value, "r");
  ok(/return \[canR \? unit : "pct", setUnit, canR\]/.test(pic("TradeFrame")), "% is shown, not saved");
  ok(/kind = oneKind \? "all" : picked/.test(pic("FlightPaths"))); ok(/long = sessions === "all" && longest > FIRST/.test(pic("FlightPaths")));
  /* Each is chosen in one place, and that place is a click. */
  for (const [f, call] of [["TradeFrame", "setUnit("], ["Bars", "setSort("], ["Exits", "setGroup("], ["FlightPaths", "setPicked("], ["FlightPaths", "setSessions("]]) {
    const parts = pic(f).split(call); eq(parts.length, 2, `${f} ${call}`); ok(/onClick=\{\(\) => \{?[^\n]*$/.test(parts[0]), `${f} ${call} on a click`);
  }
  eq(pic("FlightPaths").split("setSize(").length, 2); ok(/onClick=\{\(\) => resize\(v\)\}/.test(pic("FlightPaths"))); eq(pic("FlightPaths").split("resize(").length, 2);
});

test("playing the history does not change the saved window", () => {
  fresh(); reload("paths-size").choose("all"); reload("paths-size").show("20");
  eq(reload("paths-size").value, "all");
  const f = pic("FlightPaths"), play = f.slice(f.indexOf("const play = "), f.indexOf("const lastAt"));
  ok(/showSize\(String\(w\)\)/.test(play)); ok(!/setSize|resize/.test(play));
});

test("what starts fresh is not remembered", () => {
  eq(Object.keys(PIC_CHOICES).length, 7);
  const f = pic("FlightPaths"), e = pic("Exits");
  for (const [s, re] of [[f, /\[sel, setSel\] = useState\(null\)/], [f, /\[at, setAt\] = useState\(null\)/], [f, /\[tg, setTg\] = useState\(null\)/],
    [e, /\[older, setOlder\] = useState\(0\)/], [e, /\[sel, setSel\] = useState\(null\)/], [e, /\[open, setOpen\] = useState\(SHUT\)/], [pic("Bars"), /\[more, setMore\] = useState\(/]]) ok(re.test(s), String(re));
});

test("Paths opens the picked trade, never the one under the mouse", () => {
  const f = pic("FlightPaths");
  ok(/const mine = sel != null && /.test(f)); eq(f.split("onOpen?.(").length, 3); eq(f.split("onOpen?.(mine)").length, 3);
  ok(/\{mine && <> <button type="button" className="pic-link" style=\{\{ visibility: told\.id === mine \? "visible" : "hidden" \}\}/.test(f), "hidden in its place");
  ok(/Open this trade<\/button>/.test(f)); ok(/e\.key === "Enter" && mine/.test(f)); ok(/Enter opens the picked one/.test(f));
});

test("a trade open over Paths or Exits has the keys to itself", () => {
  for (const f of ["FlightPaths", "Exits"]) ok(/const onKey = \(e\) => \{\s*if \(covered\(\)\) return;/.test(pic(f)), f);
  ok(/covered = \(\) => !!document\.querySelector\("\.modal"\)/.test(pic("parts")));
  ok(/className="modal"/.test(src("components/journal/PositionDetail.jsx")), "the class it looks for is the panel's");
});
