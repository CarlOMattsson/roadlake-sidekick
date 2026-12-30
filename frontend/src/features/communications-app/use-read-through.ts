import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { RoomSurfaceContext } from "../mcp-apps/ui/room-context";
import { ReadCoverage } from "./read-coverage";
import { readRoom } from "./read-room";

/** How often a frame inside a host looks again: the host's page can scroll without the frame hearing of it. */
const HOST_SCROLL_MS = 250;

/** A stretch of the screen, in the frame's own coordinates. */
type Band = { from: number; to: number };

const partsOf = (letter: HTMLElement) =>
  Array.from(letter.querySelectorAll<HTMLElement>("[data-see]"));

/** What of `clip` the letter can be read in: under the bar, over the decision and over what the host lays at the foot. */
function readable(
  letter: HTMLElement,
  foot: HTMLElement | null,
  clip: Band,
): Band {
  const { bar, covered } = readRoom(letter, foot);
  return {
    from: Math.max(clip.from, bar),
    to: Math.min(
      clip.to,
      window.innerHeight - covered,
      foot?.getBoundingClientRect().top ?? Infinity,
    ),
  };
}

/** Brings the line `top` pixels into the letter under the bar, whichever element or page scrolls. */
function bring(letter: HTMLElement, top: number, underBar: boolean) {
  const mark = document.createElement("span");
  mark.className = "comm-letter__at";
  mark.style.top = `${top}px`;
  if (!underBar) mark.style.scrollMarginBlockStart = "0px";
  letter.append(mark);
  mark.scrollIntoView?.({ block: "start" });
  mark.remove();
}

/**
 * Whether the owner has had all of the reply in front of them: every part of the letter that carries `data-see` (each
 * recipient and row over the text, each line of it, each file) has stood, from its top to its end, between the bar and
 * the decision at the foot. The decision stands at the foot of the screen the whole time, so it can be reached before
 * the letter has been scrolled past; it opens only when this says so. `what` is the reply as it is drawn: another one is
 * not read yet. Nothing is measured while `on` is false, when what is drawn may not be what would be approved.
 *
 * What is in view is the browser's own answer, clipped by every page the frame stands in: a host may let the frame grow
 * to the letter's full length and scroll its own page, and the frame's window is then no measure of the screen.
 *
 * `next` brings the first piece not seen to the top, inside a part that is taller than the screen too, so every press
 * leads on and none goes past anything; the press that ends the reading brings the decision into view. `inFlow` says that
 * the window is too low for the decision to stand at its foot: it then has its place after the letter.
 */
export function useReadThrough(
  letter: RefObject<HTMLElement | null>,
  foot: RefObject<HTMLElement | null>,
  what: string,
  on: boolean,
): { read: boolean; next: () => void; inFlow: boolean } {
  // A room that is mounted and not shown has no place on the screen, so nothing in it is seen.
  const { active } = useContext(RoomSurfaceContext);
  const [readOf, setReadOf] = useState<string>();
  const seen = useRef(new ReadCoverage<HTMLElement>());
  const lookAgain = useRef<(() => void) | undefined>(undefined);
  const pressed = useRef(false);
  const read = readOf === what;

  useLayoutEffect(() => {
    seen.current = new ReadCoverage();
    pressed.current = false;
  }, [what]);
  const [inFlow, setInFlow] = useState(false);
  useLayoutEffect(() => {
    const box = letter.current;
    if (!active || !box) return undefined;
    const measure = () => setInFlow(!readRoom(box, foot.current).footFits);
    measure();
    window.addEventListener("resize", measure);
    const sizes =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    for (const one of [box, foot.current]) if (one) sizes?.observe(one);
    return () => {
      window.removeEventListener("resize", measure);
      sizes?.disconnect();
    };
  }, [active, letter, foot]);
  useEffect(() => {
    if (read && pressed.current)
      foot.current?.scrollIntoView?.({ block: "nearest" });
    if (read) pressed.current = false;
  }, [read, foot]);
  useEffect(() => {
    const box = letter.current;
    if (!active || !on || read || !box) return undefined;
    const take = (clip: Band) => {
      const { from, to } = readable(box, foot.current, clip);
      const parts = partsOf(box);
      for (const part of parts) {
        const { top, height } = part.getBoundingClientRect();
        seen.current.see(part, height, from - top, to - top);
      }
      if (parts.every((part) => seen.current.gap(part) === undefined))
        setReadOf(what);
    };
    const watcher =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver((entries) => {
            const entry = entries.at(-1);
            if (!entry?.isIntersecting) return;
            const { boundingClientRect: was, intersectionRect: clip } = entry;
            // The letter has moved since the browser looked: the answer is about another place.
            if (Math.abs(box.getBoundingClientRect().top - was.top) > 1) look();
            else take({ from: clip.top, to: clip.bottom });
          });
    // Observed anew, the browser always answers with how it is now.
    const look = () => {
      if (!watcher) {
        take({ from: 0, to: window.innerHeight });
        return;
      }
      watcher.unobserve(box);
      watcher.observe(box);
    };
    look();
    lookAgain.current = look;
    // Capture: whichever element scrolls, the window or a frame inside it.
    window.addEventListener("scroll", look, { capture: true, passive: true });
    window.addEventListener("resize", look);
    const sizes =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(look);
    sizes?.observe(box);
    const timer =
      watcher && window.parent !== window
        ? setInterval(look, HOST_SCROLL_MS)
        : undefined;
    return () => {
      lookAgain.current = undefined;
      window.removeEventListener("scroll", look, { capture: true });
      window.removeEventListener("resize", look);
      sizes?.disconnect();
      watcher?.disconnect();
      clearInterval(timer);
    };
  }, [active, on, read, what, letter, foot]);

  const next = () => {
    const box = letter.current;
    if (!box) return;
    const part = partsOf(box).find(
      (one) => seen.current.gap(one) !== undefined,
    );
    pressed.current = true;
    if (!part) {
      lookAgain.current?.();
      return;
    }
    const at = seen.current.gap(part) ?? 0;
    // A part already begun goes on with the last line that was in view, so none is only seen cut in two.
    const { line, bar, covered } = readRoom(box, foot.current);
    const room = (window.innerHeight - bar - covered) / 3;
    bring(
      box,
      part.getBoundingClientRect().top -
        box.getBoundingClientRect().top +
        Math.max(0, at - Math.min(line, room)),
      bar > 0,
    );
    lookAgain.current?.();
  };
  return { read, next, inFlow };
}
