"use client";

import { useEffect, useRef, useState } from "react";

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
