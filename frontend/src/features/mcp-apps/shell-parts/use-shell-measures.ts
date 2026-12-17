import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The frame width (root rem) from which the shell's head is one row: the desktop layer (desktop spec §1, "bred"). */
export const WIDE_FROM_REM = 64;
/** The widest frame (root rem) that is a phone's: where the room strip's glyphs stand for the names (sidekick-shell.css). */
export const PHONE_TO_REM = 32;
/** A frame this narrow (root rem) is large text on a phone, 412 px at 150 %: the names stand alone again. */
export const LARGE_TEXT_TO_REM = 17.25;

/** How wide the app's frame is, as the classes the shell acts on. */
type FrameWidth = {
  /** At least 64 rem: the room's head moves into the bar's row. */
  wide: boolean;
  /** A phone's frame at an ordinary text size: wider than 17.25 rem and at most 32 rem. */
  phone: boolean;
};

/**
 * The class of a frame's width, in the root's rem, so large text falls back to the narrower layout as the container
 * queries do. `frame` is the app's frame (`.sk-frame`, the container every width rule reads) or, before there is one
 * to read, the document it spans.
 */
function widthClass(frame: HTMLElement): FrameWidth {
  const rem =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const width = frame.clientWidth / rem;
  return {
    wide: width >= WIDE_FROM_REM,
    phone: width > LARGE_TEXT_TO_REM && width <= PHONE_TO_REM,
  };
}

/**
 * The frame's width class, read before paint and on every resize of the frame (a host that resizes the iframe, text
 * zoom), and the ref of the shell's root it is read from. Neither class holds outside a full view.
 *
 * Whether the frame is a phone's is first read from the document, which the frame spans in a host's iframe: the
 * strip's cells are then drawn as they will stay in the very render that makes the view full, and nothing is drawn
 * twice.
 */
export function useFrame(full: boolean): FrameWidth & {
  shellEl: RefObject<HTMLDivElement | null>;
} {
  const [wide, setWide] = useState(false);
  const [phoneFrame, setPhoneFrame] = useState(
    () => widthClass(document.documentElement).phone,
  );
  const shellEl = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const shell = shellEl.current;
    if (!shell || !full) {
      setWide(false);
      return undefined;
    }
    const frame = shell.closest<HTMLElement>(".sk-frame");
    const read = () => {
      const width = widthClass(frame ?? shell);
      setWide(width.wide);
      setPhoneFrame(width.phone);
    };
    read();
    window.addEventListener("resize", read);
    const sizes =
      frame && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(read)
        : undefined;
    if (frame) sizes?.observe(frame);
    return () => {
      window.removeEventListener("resize", read);
      sizes?.disconnect();
    };
  }, [full]);

  return { wide, phone: full && phoneFrame, shellEl };
}

/**
 * What one cell of the strip asks of its row (CSS px): at rest, and at its widest while its room is the open one.
 * `bare` is the Mer cell open with its room's glyph and no name (only where the cells draw glyphs).
 */
export type CellNeed = { rest: number; open: number; bare?: number };

/**
 * The width the strip's row needs in its widest form: every cell at rest with the gaps between them, and the one cell
 * that grows the most while its room is open, grown. Which room is open then never decides whether the strip fits.
 */
export function stripNeed(cells: readonly CellNeed[], gap: number): number {
  if (cells.length === 0) return 0;
  let width = gap * (cells.length - 1);
  let grows = 0;
  for (const cell of cells) {
    width += cell.rest;
    grows = Math.max(grows, cell.open - cell.rest);
  }
  return width + grows;
}

/** The names the Mer cell can carry: its own at rest, and the name of each of its rooms while that room is open. */
export type MoreNames = { rest: string; open: readonly string[] };

/**
 * Each cell of `row` measured at rest and open, from a copy of the cell put beside the row only while it is measured
 * (never painted: it is gone before the frame is drawn), so the strip's own styles for the frame, the text size and
 * the language decide the widths. The cell's name is its one text; the Mer cell takes each name it can carry, and is
 * measured bare as well when its name is drawn beside a glyph.
 */
function cellNeeds(row: HTMLElement, more: MoreNames | undefined): CellNeed[] {
  const host = row.parentElement;
  if (!host) return [];
  return Array.from(row.children, (cell) => {
    const copy = cell.cloneNode(true) as HTMLElement;
    copy.setAttribute("aria-hidden", "true");
    // The copy is measured with its name whatever the strip draws now (`data-more="bare"` passes it by).
    copy.setAttribute("data-measure", "");
    copy.inert = true;
    copy.style.cssText =
      "position:absolute;left:0;top:0;flex:none;visibility:hidden;pointer-events:none";
    const texts = copy.ownerDocument.createTreeWalker(
      copy,
      NodeFilter.SHOW_TEXT,
    );
    let name: Text | null = null;
    while (!name && texts.nextNode()) {
      const text = texts.currentNode as Text;
      if (text.data.trim()) name = text;
    }
    const width = (open: boolean, label?: string) => {
      if (open) copy.setAttribute("aria-current", "page");
      else copy.removeAttribute("aria-current");
      if (name && label !== undefined) name.data = label;
      return copy.getBoundingClientRect().width;
    };
    host.append(copy);
    try {
      if (!cell.classList.contains("sk-rooms__more") || !more)
        return { rest: width(false), open: width(true) };
      const rest = width(false, more.rest);
      const open = Math.max(0, ...more.open.map((label) => width(true, label)));
      const drawnName = copy.querySelector(".sk-rooms__name");
      if (!drawnName) return { rest, open };
      drawnName.remove();
      return { rest, open, bare: width(true) };
    } finally {
      copy.remove();
    }
  });
}

/**
 * What the shell measures about its strip: the bar's height, published as `--sk-bar-h` (what a room keeps sticky
 * rests below it), and whether the room tabs fit one row (`narrow`: the room picker takes their place).
 *
 * Whether they fit is decided by the frame, the language and the text size, never by the room that is open: the row
 * must hold its widest form (`stripNeed`), the longest name Mer can carry included, so the strip and the picker do not
 * trade places on a room change. Where the cells draw glyphs and only that name does not fit, `moreBare` keeps the
 * strip: Mer's cell draws its room's glyph without the name, in every room. `packed` (the wide head, where the row is
 * as wide as its cells) is read as it stands.
 */
export function useBarMeasures(
  full: boolean,
  stripVisible: boolean,
  shellEl: RefObject<HTMLDivElement | null>,
  { packed = false, more }: { packed?: boolean; more?: MoreNames } = {},
) {
  // The strip's rooms do not fit one row (large text): the room picker takes their place.
  const [narrow, setNarrow] = useState(false);
  const [moreBare, setMoreBare] = useState(false);
  const tabsEl = useRef<HTMLDivElement | null>(null);
  const barEl = useRef<HTMLDivElement | null>(null);

  // The strip is sticky at the top. What a room keeps sticky (the board's column switch, the agenda's
  // group headings) must rest below it, not under or over it: the shell tells them how tall the strip is.
  useLayoutEffect(() => {
    const shell = shellEl.current;
    const bar = barEl.current;
    if (!shell) return undefined;
    const measure = () =>
      shell.style.setProperty("--sk-bar-h", `${bar ? bar.offsetHeight : 0}px`);
    measure();
    if (!bar || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [full, stripVisible, shellEl]);

  // Whether the rooms fit: measured, never by breakpoint. The tabs keep their width while hidden, so they go on
  // measuring whether they fit again. A new language brings new names (`moreKey`), and they are measured again.
  const moreKey = more ? JSON.stringify(more) : "";
  useLayoutEffect(() => {
    const row = tabsEl.current;
    if (!row) return undefined;
    const names = moreKey ? (JSON.parse(moreKey) as MoreNames) : undefined;
    const fit = () => {
      const room = row.clientWidth + 1;
      // A row with no width is not laid out (a hidden frame): there is nothing to measure its cells against.
      const cells = packed || room === 1 ? [] : cellNeeds(row, names);
      if (!cells.some((cell) => cell.rest > 0)) {
        setMoreBare(false);
        setNarrow(row.scrollWidth > room);
        return;
      }
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const bare = cells.map(({ rest, open, bare: glyph = open }) => ({
        rest,
        open: glyph,
      }));
      setMoreBare(stripNeed(cells, gap) > room);
      setNarrow(stripNeed(bare, gap) > room);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    const sizes = new ResizeObserver(fit);
    sizes.observe(row);
    for (const tab of Array.from(row.children)) sizes.observe(tab);
    return () => sizes.disconnect();
  }, [full, stripVisible, packed, moreKey]);

  return { narrow, moreBare: moreBare && !narrow, tabsEl, barEl };
}
