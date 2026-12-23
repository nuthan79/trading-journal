/**
 * The index readings on screen, held once for everything that shows them.
 *
 * The ticker and the Dashboard gauge both quote the Smallcap 250 against its
 * 20-day average. Fetching it twice would let them disagree on one screen,
 * so there is one copy a book, one timer, and everybody reads that.
 *
 * Refreshed every five minutes while the tab is visible — the same window
 * the server caches for, so a refresh never asks Yahoo twice.
 */
import { useCallback, useSyncExternalStore } from "react";
import { apiFetch } from "./db";

const REFRESH_MS = 5 * 60 * 1000;
const books = new Map();     // book → { data, subs, stop }

const entry = (book) => {
  if (!books.has(book)) books.set(book, { data: null, subs: new Set(), stop: null });
  return books.get(book);
};

async function load(book) {
  if (typeof document !== "undefined" && document.hidden) return;
  try {
    const res = await apiFetch(`/api/indices?book=${encodeURIComponent(book)}`);
    const json = await res.json();
    if (!Array.isArray(json?.items)) return;
    const e = entry(book);
    e.data = json;
    e.subs.forEach((f) => f());
  } catch { /* a courtesy; a failed fetch leaves the last one up */ }
}

/** The first reader starts the timer and the last one stops it. */
export function watchIndices(book, onChange) {
  const e = entry(book);
  e.subs.add(onChange);
  if (e.subs.size === 1) {
    load(book);
    const id = setInterval(() => load(book), REFRESH_MS);
    const onShow = () => { if (!document.hidden) load(book); };
    document.addEventListener("visibilitychange", onShow);
    e.stop = () => { clearInterval(id); document.removeEventListener("visibilitychange", onShow); };
  }
  return () => {
    e.subs.delete(onChange);
    if (!e.subs.size) { e.stop?.(); e.stop = null; }
  };
}

export const indicesNow = (book) => entry(book).data;

export function useIndexStrip(book = "IN") {
  const subscribe = useCallback((f) => watchIndices(book, f), [book]);
  const now = useCallback(() => indicesNow(book), [book]);
  return useSyncExternalStore(subscribe, now, () => null);
}
