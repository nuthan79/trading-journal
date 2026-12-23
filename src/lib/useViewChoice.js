"use client";

import { useCallback, useState } from "react";
import { activeRegion } from "./regions";
import { columnKeyFor } from "./useColumnPrefs";
import { scopedKey } from "./browserStore";

/**
 * Table or a picture, remembered in this browser — per screen, per account
 * and per book, on the same two seams the column choices use: `columnKeyFor`
 * separates the books and `scopedKey` the accounts.
 *
 * TABLE IS THE ANSWER TO EVERY DOUBT. Nothing stored, storage that throws, a
 * view this version does not have: all of them mean the classic table, so
 * nobody meets a picture they did not choose.
 */
export const TABLE = "table";

export const viewKeyFor = (screen, region) => scopedKey(`ledgerr:view:${columnKeyFor(screen, region)}`);

export function readView(key, allowed = []) {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v) ? v : TABLE;
  } catch {
    return TABLE;
  }
}

export function useViewChoice(screen, allowed = []) {
  const key = viewKeyFor(screen, activeRegion());

  /* The key changes under a mounted screen when the book is switched, so it is
     held beside the value and compared on every render — see useColumnPrefs,
     which learned this by carrying one book's choice into the other. */
  const [state, setState] = useState(() => ({ key, view: readView(key, allowed) }));
  if (state.key !== key) setState({ key, view: readView(key, allowed) });
  const view = state.key === key ? state.view : readView(key, allowed);

  const setView = useCallback((next) => {
    setState({ key, view: next });
    try { localStorage.setItem(key, next); } catch { /* chosen for this visit */ }
  }, [key]);

  return [allowed.includes(view) ? view : TABLE, setView];
}
