"use client";

import { useEffect, useState } from "react";

/**
 * The trades behind one of the three counts under Exits, arriving in the URL
 * the way a row of Analysis does. The test is the one that coloured the dot,
 * fetched only for a link that needs it: somebody who stays on Table still
 * downloads no picture. Null until it is here, and if it never comes, so the
 * screen never claims a filter it is not applying.
 */
export function useKept(q) {
  const [found, setFound] = useState({ q: null, test: null });
  useEffect(() => {
    if (!q) return undefined;
    let alive = true;
    import("./pictures").then((m) => { if (alive) setFound({ q, test: m.keptTest(q) }); }).catch(() => {});
    return () => { alive = false; };
  }, [q]);
  return q && found.q === q ? found.test : null;
}
