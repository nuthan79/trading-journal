import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, ok, eq, near } from "./harness.mjs";
import { derivePosition } from "@/lib/positions";
import { interestModel } from "@/lib/mtf";

/**
 * MTF ON THE POSITION SHEET. Financing had taken about 72% of one position's
 * gross profit and the sheet said so only in a grey footnote, while charges an
 * eighth the size had a tile.
 */
const SRC = path.resolve(fileURLToPath(new URL("../../src", import.meta.url)));
/* Comments out, so a check reads what runs and never what is said about it. */
const pd = readFileSync(path.join(SRC, "components/journal/PositionDetail.jsx"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const between = (a, b) => {
  const i = pd.indexOf(a), j = pd.indexOf(b, i);
  ok(i >= 0 && j > i, `found ${a}`);
  return pd.slice(i, j);
};
const tile = () => between("const mtfTile = () => {", "const beforeMtf");
const foot = () => between('<p className="pd-mtf">', "</p>");

const base = {
  symbol: "M", side: "long", entry_date: "2026-09-01", entry_price: 1000, quantity: 235,
  stop_loss: 980, stop_source: "recorded", charges: 0, mtf_leverage: 2.35, mtf_rate: 40,
};
const PSD = (1000 * (1 - 1 / 2.35) * 40) / 1e5;
const sell = (quantity, exit_date) => ({ quantity, exit_date, price: 1100, charges: 0 });
const part = (x) => derivePosition({ ...base, last_price: 1200, exits: [sell(160, "2026-09-05")], ...x }, 5e6);

test("the daily rate is the shares still held, and stops when nothing is", () => {
  near(part().marginPerDay, 75 * PSD, 1e-9, "75 left of 235");
  near(part().marginPerDay, part().qtyOpen * interestModel(base).perShareDay, 1e-9);
  eq(derivePosition({ ...base, exits: [sell(235, "2026-09-05")] }, 5e6).marginPerDay, 0);
});

test("an assumed entry date yields no interest, and says it is not known", () => {
  const t = { ...base, entry_date_source: "assumed" };
  const im = interestModel(t);
  eq(im.known, false);
  eq(im.onHeld(75, "2026-10-01"), 0);
  eq(im.onSell(sell(160, "2026-09-05")), 0);
  const d = derivePosition({ ...t, last_price: 1200, exits: [] }, 5e6);
  eq(d.interestUnknown, true);
  eq(d.marginToDate, 0, "which is why the tile has to ask the flag first");
});

test("with no price yet the cost to date is still the cost, not zero", () => {
  const d = derivePosition({ ...base, exits: [] }, 5e6);
  eq(d.margin, 0, "taken off nothing");
  ok(d.marginToDate > 0, "and still owed");
  near(part().marginToDate, part().margin, 1e-9, "the same figure once there is a price");
});

test("MTF sits straight after Charges, and only on a margin trade", () => {
  ok(/stat\("Charges"[\s\S]{0,260}?: null\)\}\s*\{onMtf && mtfTile\(\)\}\s*<\/div>/.test(pd));
  ok(/const onMtf = isMtf\(row\.mtf_leverage\);/.test(pd));
});

test("the tile asks whether the cost is known before it prints one", () => {
  const s = tile();
  const unknown = s.indexOf("row.interestUnknown"), rate = s.indexOf("row.mtf_rate");
  const figure = s.indexOf("return put(money(row.marginToDate), closed");
  ok(unknown > 0 && rate > 0 && figure > unknown && figure > rate);
  ok(/row\.marginToDate > 0\s*\? put\(money\(row\.marginToDate\), "pledge fees only[^"]*"\)\s*: put\("—"/.test(s),
     "unknown and nothing charged is a dash, never ₹0");
});

test("closed says how long it ran; open says what a day costs", () => {
  ok(/closed\s*\? \(isFinite\(row\.heldDays\) \? `over \$\{row\.heldDays\}[\s\S]*?: `\$\{money\(row\.marginPerDay\)\}\/day on \$\{row\.qtyOpen\} held`/.test(tile()));
});

test("the panel works out no interest of its own", () => {
  ok(!/perShareDay|interestModel/.test(pd), "the rate is read off the row");
  ok(!/marginPerDay\s*[*\/]|[*\/]\s*row\.marginPerDay/.test(pd));
  ok(!/\*/.test(tile()), "and the tile multiplies nothing");
});

test("'before financing' appears only when financing was deducted", () => {
  const s = between("const beforeMtf", ";");
  ok(/row\.marginInPnl !== false &&/.test(s), "not deducted, the figure above is already before it");
  ok(/row\.margin > 0 && isFinite\(row\.margin\)/.test(s));
  ok(/\? row\.pnl \+ row\.margin : NaN/.test(s));
  eq((pd.match(/before financing/g) || []).length, 1);
  ok(/\{isFinite\(beforeMtf\) && \(\s*<div className="pd-before mono">/.test(pd));
});

test("its R is over the risk pinned at entry, and it takes no colour", () => {
  ok(/row\.riskAmt > 0 && ` · \$\{rfmt\(beforeMtf \/ row\.riskAmt\)\}`/.test(pd));
  ok(/\.pd-before \{[^}]*color: var\(--ink3\)/.test(pd));
  ok(pd.indexOf('className="pd-before') < pd.indexOf('className="pd-split"'), "above the sentence");
});

test("the tile and the footnote do not both print the total", () => {
  ok(/money\(row\.marginToDate\)/.test(tile()));
  ok(!/money\(/.test(foot()), "no rupee total under the table");
  ok(/row\.mtf_leverage\)\}× at ₹\{Number\(row\.mtf_rate\)\} per lakh a day/.test(foot()), "leverage and rate stay");
  ok(/not deducted from the P&L above/.test(foot()));
});

test("five tiles leave no orphan, on a phone or a desktop", () => {
  ok(/max-width: 640px\) \{\s*\.pd-grid > \.pd-stat\[data-tile="mtf"\] \{ grid-column: 1 \/ -1; \}/.test(pd));
  ok(/repeat\(20, minmax\(0, 1fr\)\)/.test(pd) && /\.pd-row-l ~ \.pd-row-l ~ \.pd-stat \{ grid-column: span 4; \}/.test(pd));
});
