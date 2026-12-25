import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

import type { TapGuard } from "../../mcp-apps/tap-guard";

/** A row that moved less than this is still under the thumb. */
const SHIFT_PX = 4;

/**
 * Tells the tap guard when rows that were on screen have moved for a reason other than the user's own tap: the list was
 * read again, the note of the offline copy left, a row got its notice. A tap in the next moment was aimed at the row that
 * stood there. The places are compared on the page, so scrolling is not a move. `causes` are what can move them.
 */
export function useShiftedRows(
  guard: TapGuard,
  rows: RefObject<Record<string, HTMLElement | null>>,
  causes: readonly unknown[],
) {
  const places = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const before = places.current;
    const now = new Map<string, number>();
    let moved = false;
    for (const [id, node] of Object.entries(rows.current)) {
      if (!node?.isConnected) continue;
      const top = node.getBoundingClientRect().top + window.scrollY;
      now.set(id, top);
      const was = before.get(id);
      if (was !== undefined && Math.abs(top - was) > SHIFT_PX) moved = true;
    }
    places.current = now;
    if (moved) guard.shifted();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what can move the rows.
  }, [guard, rows, ...causes]);
}
