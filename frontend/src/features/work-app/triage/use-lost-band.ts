import { useLayoutEffect, useRef, type RefObject } from "react";

import { revealClear } from "../../mcp-apps/ui/reveal";

/**
 * The notice that the contact is lost stays on top while the page scrolls, and it comes by itself while the owner reads.
 * Its height is told to the styles as `--triage-lost-h`, so what stays on top or scrolls into view stops under it, and
 * when it comes or grows the row that is read, and the control with the focus, move clear of it. A row whose title is
 * already scrolled past stays where it is: the owner reads further down in it.
 */
export function useLostBand(
  review: HTMLElement | null,
  shown: boolean,
): RefObject<HTMLDivElement | null> {
  const band = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const notice = band.current;
    if (!shown || !review || !notice || typeof ResizeObserver === "undefined")
      return undefined;
    let before = 0;
    const observer = new ResizeObserver(() => {
      const height = notice.offsetHeight;
      review.style.setProperty("--triage-lost-h", `${height}px`);
      if (height > before) {
        const row = review.querySelector<HTMLElement>(
          "[data-triage-row][data-current] [data-triage-toggle]",
        );
        const focused = document.activeElement;
        if (
          focused instanceof HTMLElement &&
          focused !== row &&
          review.contains(focused)
        )
          revealClear(focused);
        if (row) revealClear(row);
      }
      before = height;
    });
    observer.observe(notice);
    return () => {
      observer.disconnect();
      review.style.removeProperty("--triage-lost-h");
    };
  }, [review, shown]);
  return band;
}
