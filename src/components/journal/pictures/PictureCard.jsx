"use client";

import { Component, useEffect, useState } from "react";
import { LOADERS } from "./views";

/**
 * The card a picture is drawn in, and the only thing that breaks when one
 * does. A download that fails, or a picture that throws on somebody's data,
 * says so in here; the switch above is outside it and always works.
 */
class Guard extends Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() {
    if (!this.state.broken) return this.props.children;
    return <Trouble onRetry={() => this.setState({ broken: false })} />;
  }
}

function Trouble({ onRetry }) {
  return (
    <div className="pic-trouble" role="alert">
      <p>This picture could not be drawn. The table still has everything.</p>
      <button type="button" className="pic-btn" onClick={onRetry}>Try again</button>
    </div>
  );
}

/* A plain import() rather than next/dynamic: that remembers a failed download
   for the life of the page, so "Try again" could never work. */
function Loaded({ view, ...props }) {
  const [Pic, setPic] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    Promise.resolve().then(() => LOADERS[view]())
      .then((m) => { if (alive) setPic(() => m.default); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [view, attempt]);
  if (failed) return <Trouble onRetry={() => setAttempt((n) => n + 1)} />;
  if (!Pic) return <p className="pic-q" role="status">Drawing…</p>;
  return <Pic {...props} />;
}

export default function PictureCard({ view, ...props }) {
  return (
    <div className="card pic">
      <Guard key={view}><Loaded view={view} {...props} /></Guard>

      {/* GLOBAL, prefixed pic-: every picture is a child of this card, and
          styled-jsx does not reach children. See CLAUDE.md on the gotcha. */}
      <style jsx global>{`
        .card.pic { padding: 18px 20px; min-width: 0; animation: pic-in 0.35s; }
        @keyframes pic-in { from { opacity: 0.3; transform: translateY(5px); } }
        .pic h2 { margin: 0; font-size: 19px; line-height: 1.35; font-weight: 600; }
        .pic p { margin: 0; }
        .pic-q { color: var(--ink2); }
        .pic-m { font-family: 'Spline Sans Mono', ui-monospace, monospace; font-variant-numeric: tabular-nums; }
        .pic-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center;
                    gap: 10px 30px; margin-bottom: 10px; }
        .pic-head > div:first-child { flex: 1 1 400px; min-width: 0; }
        .pic-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
        .pic-btn { min-height: 40px; padding: 0 14px; border: 1px solid var(--grid); border-radius: 2px;
                   background: var(--card); color: var(--ink); font-weight: 600; font-size: 14px; }
        .pic-btn:hover { border-color: var(--ink3); }
        .pic-btn:disabled { opacity: 0.55; cursor: default; }
        .pic svg { display: block; width: 100%; }
        .pic svg text { font-family: 'Archivo', sans-serif; font-size: 13px; fill: var(--ink2); }
        .pic svg text.pic-name { font-weight: 600; fill: var(--ink); }
        .pic svg text.pic-halo { stroke: var(--card); stroke-width: 4px; paint-order: stroke; }
        .pic-hit { cursor: pointer; }
        /* An SVG group draws no outline of its own in every browser, so the
           focused mark says so with its shape. */
        .pic-hit:focus { outline: none; }
        .pic-hit:focus-visible .pic-ring { stroke: var(--brass); stroke-width: 3px; }
        .pic-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 28px; margin-top: 14px;
                   padding: 12px 16px; background: var(--paper); }
        .pic-bar > b:first-child { font-size: 18px; }
        .pic-big { font: 600 21px 'Spline Sans Mono', ui-monospace, monospace; white-space: nowrap; }
        .pic .pos { color: var(--long); }
        .pic .neg { color: var(--short); }
        .pic-foot { margin-top: 10px !important; font-size: 13px; color: var(--ink2); }
        .pic-note { font-size: 13px; color: var(--ink2); }
        .pic-as { color: var(--ink2); font-weight: 600; font-size: 13px;
                  border-bottom: 2px solid var(--brass); }
        .pic-link { border: 0; background: none; padding: 0; color: inherit; font-weight: 600;
                    text-decoration: underline; text-underline-offset: 3px; min-height: 24px; }
        .pic-trouble { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; }
        @media (max-width: 600px) { .card.pic { padding: 14px 12px; } }
        @media (prefers-reduced-motion: reduce) {
          .pic, .pic * { animation: none !important; transition: none !important; }
        }
      `}</style>
    </div>
  );
}
