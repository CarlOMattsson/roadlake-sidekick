import { useLayoutEffect, useRef } from "react";

import type { Layout } from "./open-matter";

/**
 * Beside the queue the page scrolls every pane, so a matter opened from far down the queue would be drawn above the
 * screen. Its panes start where the page is scrolled to instead (communications.css reads `--comm-pane-at`), as in
 * ui/split-layout.tsx. Taken when a matter is opened or the layout changes, and only CSS reads it: it does not follow
 * the scroll.
 */
export function usePaneStart(openId: string | undefined, layout: Layout) {
  const panes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panes.current;
    if (!element) return;
    // Where the shell's bar ends, as the stylesheet resolves it.
    const line =
      Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    const above = line - element.getBoundingClientRect().top;
    element.style.setProperty(
      "--comm-pane-at",
      `${Math.max(0, Math.round(above))}px`,
    );
  }, [openId, layout]);
  return panes;
}
