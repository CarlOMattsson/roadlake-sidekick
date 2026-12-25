import { useLayoutEffect, useRef } from "react";

/**
 * A tap this soon after the text or the state on screen changed was aimed at what stood there before, or is the second
 * half of a double tap: it decides nothing.
 */
const SETTLE_MS = 600;

/** Whether `what` has stood unchanged long enough for a tap to be about it. */
export function useSettled(what: string): () => boolean {
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [what]);
  return () => performance.now() - since.current >= SETTLE_MS;
}
