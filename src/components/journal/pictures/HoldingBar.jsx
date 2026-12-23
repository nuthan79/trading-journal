"use client";

import Money from "@/components/Money";
import { rfmt } from "@/lib/format";
import { Fact } from "./parts";

const tone = (v) => (v < 0 ? "neg" : v > 0 ? "pos" : "");

/** The selected holding, spelled out. Shared by Depths and Lanes, so the two
 *  can never describe one stock differently. */
export default function HoldingBar({ m }) {
  return (
    <div className="pic-bar" aria-live="polite">
      <b>{m.symbol}</b>
      <Fact k="Now at" tone={tone(m.atR)}>{rfmt(m.atR)}</Fact>
      <Fact k="Unrealised" tone={tone(m.unrealised)}><Money v={m.unrealised} /></Fact>
      <Fact k="Planned loss">{m.planned > 0 ? <Money v={m.planned} /> : "none left"}</Fact>
      <Fact k="Beyond plan">{m.beyond > 0 ? <Money v={m.beyond} /> : "none"}</Fact>
      <Fact k="Held">{Number.isFinite(m.days) ? `${m.days} day${m.days === 1 ? "" : "s"}` : "no real entry date"}</Fact>
      {m.assumed && <span className="pic-as">stop assumed</span>}
      {m.lots > 1 && <span className="pic-note">{m.lots} buys, R averaged by the risk in each</span>}
    </div>
  );
}
