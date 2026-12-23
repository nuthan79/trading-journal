"use client";

import Money from "@/components/Money";
import { rfmt } from "@/lib/format";
import { fallBack } from "@/lib/pictures";
import { Fact } from "./parts";

const tone = (v) => (v < 0 ? "neg" : v > 0 ? "pos" : "");

/** The selected holding, spelled out. Under Lanes. */
export default function HoldingBar({ m }) {
  const back = fallBack(m);
  return (
    <div className="pic-bar" aria-live="polite">
      <b>{m.symbol}</b>
      {m.highKnown ? <Fact k="High" tone={tone(m.highR)}>{rfmt(m.highR)}</Fact> : <span className="pic-q">no high recorded yet</span>}
      <Fact k="Now at" tone={tone(m.atR)}>{rfmt(m.atR)}</Fact>
      {back.state === "top" && <b>At its high</b>}
      {back.state === "gave" && <span><Fact k="Gave back">{back.by.toFixed(2)}R</Fact><span className="pic-q">, {Math.round(back.share)}% of the best gain</span></span>}
      {back.state === "fell" && <span><Fact k={m.highR > 0 ? "Was in profit, now a loss. Fell" : "Fell"} tone="neg">{back.by.toFixed(2)}R</Fact></span>}
      <Fact k="Unrealised" tone={tone(m.unrealised)}><Money v={m.unrealised} /></Fact>
      <Fact k="Planned loss">{m.planned > 0 ? <Money v={m.planned} /> : "none left"}</Fact>
      <Fact k="Beyond plan">{m.beyond > 0 ? <Money v={m.beyond} /> : "none"}</Fact>
      {m.mtf > 0 && <Fact k="MTF interest"><Money v={m.mtf} /></Fact>}
      <Fact k="Held">{Number.isFinite(m.days) ? `${m.days} day${m.days === 1 ? "" : "s"}` : "no real entry date"}</Fact>
      {m.assumed && <span className="pic-as">stop assumed</span>}
      {m.lots > 1 && <span className="pic-note">{m.lots} buys, R averaged by the risk in each</span>}
    </div>
  );
}
