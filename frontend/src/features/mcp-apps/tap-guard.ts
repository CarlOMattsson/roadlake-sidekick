import { useMemo, useRef } from "react";

/**
 * A tap this soon after the rows under the thumb moved was aimed at what stood there before, or is the second half of a
 * double tap on the row that just left: it decides nothing (astra review, "förlåtande vardagshandlingar"). A second
 * tap on the same, unmoved row is not a double tap to guard against: it is the way back ("done, then open again").
 */
export const TAP_SETTLE_MS = 600;

/** What a list of quick-tap rows (the agenda, the shopping list) asks before it lets a tap act. */
export type TapGuard = {
  /** The rows under the thumb just moved (a row left, the list came back into view): taps wait `TAP_SETTLE_MS`. */
  shifted: () => void;
  /** Whether a tap may act now, `TAP_SETTLE_MS` after the last `shifted`. */
  allows: () => boolean;
};

/** A guard of its own for one list; a stable object, so it can sit in a context or a dependency list. */
export function useTapGuard(): TapGuard {
  const shiftedAt = useRef(Number.NEGATIVE_INFINITY);
  return useMemo<TapGuard>(
    () => ({
      shifted: () => {
        shiftedAt.current = performance.now();
      },
      allows: () => performance.now() - shiftedAt.current >= TAP_SETTLE_MS,
    }),
    [],
  );
}
