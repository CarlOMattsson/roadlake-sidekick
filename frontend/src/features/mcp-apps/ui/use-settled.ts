import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A tap this soon after the text or the state on screen changed was aimed at what stood there before, or is the second
 * half of a double tap: it decides nothing.
 */
const SETTLE_MS = 600;

/**
 * Whether `what` has stood unchanged long enough for a press to be about it: `SETTLE_MS`, or the `ms` asked for. A press
 * that comes too soon is dropped, never kept for later.
 */
export function useSettled(what: string): (ms?: number) => boolean {
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [what]);
  return useCallback(
    (ms = SETTLE_MS) => performance.now() - since.current >= ms,
    [],
  );
}
