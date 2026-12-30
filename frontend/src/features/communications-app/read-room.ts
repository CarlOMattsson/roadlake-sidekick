/** Lines of the letter that must stand between the bar and the decision for the decision to keep its place at the foot. */
const LINES_OVER_FOOT = 10;
/** Below this many lines nothing can be read, so what only may lie over the frame is not reckoned with. */
const LINES_AT_LEAST = 2;

/** What of the window stands between the top bar and the decision, and what covers the rest. */
export type ReadRoom = {
  /** The height of a line of the letter. */
  line: number;
  /** Where the bar at the top ends, and what the host lays over the foot of the frame. */
  bar: number;
  covered: number;
  /** Whether the letter still has enough height with the decision kept in view at the foot. */
  footFits: boolean;
};

export function readRoom(letter: Element, foot: Element | null): ReadRoom {
  const style = getComputedStyle(letter);
  const line = parseFloat(style.lineHeight) || 24;
  const barHere =
    letter
      .closest(".sk-rooms-shell")
      ?.querySelector(".sk-rooms__bar")
      ?.getBoundingClientRect().bottom ?? 0;
  const reserve = parseFloat(style.scrollMarginBlockEnd) || 0;
  const left = window.innerHeight - Math.max(0, barHere);
  const footHeight = foot?.getBoundingClientRect().height ?? 0;
  // In a window so low that hardly a line is left, the reserve goes first and then the bar: something is always readable.
  const covered = left - reserve >= LINES_AT_LEAST * line ? reserve : 0;
  const bar = left >= LINES_AT_LEAST * line ? Math.max(0, barHere) : 0;
  return {
    line,
    bar,
    covered,
    footFits: left - reserve - footHeight >= LINES_OVER_FOOT * line,
  };
}
