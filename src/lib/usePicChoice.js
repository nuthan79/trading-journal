"use client";

import { useCallback, useState } from "react";
import { activeRegion } from "./regions";
import { columnKeyFor } from "./useColumnPrefs";
import { scopedKey } from "./browserStore";

/**
 * How a picture was last set, remembered in this browser per account and per
 * book, on the seams useViewChoice uses.
 *
 * EVERY VALUE IS A WORD, and the first of each list is the default. "All" is
 * Infinity in the arithmetic, which JSON writes as null, so it is stored as
 * its name. A word this version does not know is no choice at all.
 *
 * WHAT IS SAVED IS WHAT WAS CLICKED, never what is on screen. A picture that
 * cannot honour a choice for the trades it has shows its default and leaves
 * the choice alone, so it is there again when it can be.
 */
export const PIC_CHOICES = {
  unit: ["pct", "r"],
  "bars-sort": ["new", "gave"],
  "paths-size": ["20", "10", "40", "all"],
  "paths-kind": ["all", "win", "lose"],
  "paths-sessions": ["first", "all"],
  "exits-group-r": ["all", "little", "well", "big"],
  "exits-group-pct": ["all", "little", "well", "big"],
};

export const picKeyFor = (name, region) => scopedKey(`ledgerr:pic:${columnKeyFor(name, region)}`);

export function readPic(key, allowed) {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v) ? v : allowed[0];
  } catch {
    return allowed[0];
  }
}

export function savePic(key, value, allowed) {
  if (!allowed.includes(value)) return;
  try { localStorage.setItem(key, value); } catch { /* chosen for this visit */ }
}

/** `[value, choose, show]`: `choose` is a click and is saved, `show` is the
 *  picture's own doing and is forgotten with the page. */
export function usePicChoice(name) {
  const allowed = PIC_CHOICES[name], key = picKeyFor(name, activeRegion());

  /* The key changes under a mounted picture when the book is switched, so it
     is held beside the value and compared on every render: see useViewChoice. */
  const [state, setState] = useState(() => ({ key, value: readPic(key, allowed) }));
  const now = state.key === key ? state : { key, value: readPic(key, allowed) };
  if (now !== state) setState(now);

  const show = useCallback((value) => setState({ key, value }), [key]);
  const choose = useCallback((value) => { setState({ key, value }); savePic(key, value, allowed); }, [key, allowed]);
  return [now.value, choose, show];
}
