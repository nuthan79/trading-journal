"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** The width of the element the ref is on, kept up to date. Zero until it is
 *  known, so a picture is never drawn at a width it does not have. */
export function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(Math.floor(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export const calm = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A trade is open over the picture. The chart it was opened from still has the
 *  focus, and the panel listens on the whole page, so without this one press
 *  would act on both. */
export const covered = () => !!document.querySelector(".modal");

/** 0 to 1 over `ms` each time `play` is called, and 1 when at rest. With
 *  reduced motion it goes straight there. */
export function usePlay(ms) {
  const [t, setT] = useState(1);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const play = useCallback(() => {
    cancelAnimationFrame(raf.current);
    if (calm()) { setT(1); return; }
    let t0 = null;
    const step = (now) => {
      t0 ??= now;
      const p = Math.min(1, (now - t0) / ms);
      setT(p);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    setT(0);
    raf.current = requestAnimationFrame(step);
  }, [ms]);
  return [t, play];
}

/** What makes an SVG group a button: click, Enter or Space, and a name. */
export const press = (label, onPress, pressed) => ({
  role: "button", tabIndex: 0, "aria-label": label,
  ...(pressed === undefined ? {} : { "aria-pressed": pressed }),
  onClick: onPress,
  onKeyDown: (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPress(); }
  },
});

/** A figure and what it is, in a detail bar. */
export const Fact = ({ k, tone = "", children }) => (
  <span><span className="pic-q">{k}</span> <b className={`pic-m ${tone}`}>{children}</b></span>
);
