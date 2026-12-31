import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";

/** The height an inline decision card may take whole: with the card's foot under it, it stays within one phone screen. */
const MAX_WHOLE_CARD = 480;
/**
 * The same for a group in a card, which has the card's kicker, foot and edges around it. At the normal text size: the
 * budget grows with larger text (`textGrowth`), so that the card grows rather than cutting what its button covers.
 */
const MAX_WHOLE_GROUP = 440;
/** The most that budget grows to: a taller group's card no longer fits a phone's screen, and its long rows are cut. */
const MAX_GROWN_GROUP = 700;

/**
 * How much more height the same words take than at the normal 16 px: larger text makes each line taller and breaks the
 * words into more lines at the same width, so the scale counts twice. 1 where the text is normal or smaller.
 */
function textGrowth(): number {
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Math.max(1, size / 16 || 1) ** 2;
}

/** Set on a card drawn short (its texts clamped); the measuring takes it off to read the whole height. */
export const SHORT = "data-short";

/**
 * Measures a node before it is first painted, and again when its size changes or a font has loaded. `measure` may draw
 * the node otherwise while it reads, and puts it back; its answer is text, so that an equal one changes nothing.
 * `undefined` until it is known: before the first measure, for other `content` than the measured, while `on` is false,
 * without ResizeObserver, and where nothing is laid out.
 */
function useMeasured(
  root: RefObject<HTMLElement | null>,
  content: string,
  on: boolean,
  measure: (node: HTMLElement) => string,
): string | undefined {
  const [measured, setMeasured] = useState<{ content: string; is: string }>();
  useLayoutEffect(() => {
    const node = root.current;
    if (!on || !node || typeof ResizeObserver === "undefined") return undefined;
    const read = () => {
      const is = node.offsetHeight > 0 ? measure(node) : "";
      setMeasured((now) =>
        now?.content === content && now.is === is ? now : { content, is },
      );
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    // A font that arrives late can wrap a clamped text further without changing the card's height.
    const { fonts } = document as { fonts?: FontFaceSet };
    fonts?.addEventListener("loadingdone", read);
    return () => {
      observer.disconnect();
      fonts?.removeEventListener("loadingdone", read);
    };
  }, [root, content, on, measure]);
  return on && measured?.content === content
    ? measured.is || undefined
    : undefined;
}

/**
 * Whether a card fits (within `max`) with every text whole, measured without its clamps. `undefined` until that is
 * known: a caller that offers an approval treats "not known" as "does not fit".
 */
export function useCardFit(
  root: RefObject<HTMLElement | null>,
  content: string,
  on: boolean,
  max = MAX_WHOLE_CARD,
): boolean | undefined {
  const measure = useCallback(
    (node: HTMLElement) => {
      const short = node.getAttribute(SHORT);
      node.removeAttribute(SHORT);
      const height = node.offsetHeight;
      if (short !== null) node.setAttribute(SHORT, short);
      return height <= max ? "fits" : "long";
    },
    [max],
  );
  const is = useMeasured(root, content, on, measure);
  return is === undefined ? undefined : is === "fits";
}

/** How a row of a group is drawn: `whole`, cut `short`, `open` among short ones, or `tight`: a cut one beside it in a card. */
export type RowDrawn = "whole" | "short" | "open" | "tight";

/** Whether every row of a group fits whole; if not, which rows are cut when short, and which may be opened in place. */
export type GroupFit = {
  whole: boolean;
  rows: { cut: boolean; opens: boolean }[];
};

/**
 * Measures a group whose rows carry `data-row` (RowDrawn) and whose clamped texts carry `data-clamp`. `card`: the group
 * stands in an inline card, so a row opens in place only while the card still fits with it. `undefined` as useCardFit.
 */
export function useGroupFit(
  root: RefObject<HTMLElement | null>,
  content: string,
  on: boolean,
  card: boolean,
): GroupFit | undefined {
  const measure = useCallback(
    (node: HTMLElement) => {
      const rows = [...node.querySelectorAll<HTMLElement>("[data-row]")];
      const drawn = rows.map((row) => row.dataset.row);
      const max = Math.min(MAX_WHOLE_GROUP * textGrowth(), MAX_GROWN_GROUP);
      const draw = (as: (i: number) => RowDrawn) => {
        rows.forEach((row, i) => (row.dataset.row = as(i)));
        return node.offsetHeight <= max;
      };
      const whole = draw(() => "whole");
      draw(() => "short");
      const cut = rows.map((row) =>
        [...row.querySelectorAll("[data-clamp]")].some(
          (text) => text.scrollHeight > text.clientHeight + 1,
        ),
      );
      const fit: GroupFit = {
        whole,
        rows: cut.map((is, open) => ({
          cut: is,
          opens:
            !card ||
            draw((i) => (i === open ? "open" : cut[i] ? "tight" : "short")),
        })),
      };
      rows.forEach((row, i) => (row.dataset.row = drawn[i]));
      return JSON.stringify(fit);
    },
    [card],
  );
  const is = useMeasured(root, content, on, measure);
  return useMemo(
    () => (is === undefined ? undefined : (JSON.parse(is) as GroupFit)),
    [is],
  );
}
