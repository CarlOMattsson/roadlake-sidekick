import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";
import { ChevronDownIcon } from "../mcp-apps/ui/icons";
import type { DayPickToggle } from "./day-pick";

/** What the toggle takes beside its text in the narrow head: the 24 px ⌄, its 4 px gap and 4 px padding each side (journal.css). */
const toggleGlyph = 36;

/**
 * The day view's heading on its title row, beside + and ⋯. When the long form does not fit one line of the row
 * ("Wednesday 4 November" at 375 px), it shows the short weekday ("Wed 4 November") and keeps the long form as
 * its name for a screen reader. The text is measured in the heading's own font, again when the row's width
 * changes and once the fonts have loaded. Without layout (no width) it keeps the long form.
 *
 * With `toggle` (the narrow head, day-pick.tsx) the heading's text is a button that opens the week as a list of days:
 * "Tisdag 3 november ⌄", named by the words it shows and then "Välj dag" (WCAG 2.5.3). The heading keeps the long form
 * as its own name, so a list of headings reads the date alone, and it keeps the focus a new day gives it.
 */
export function DayHeading({
  ref,
  className,
  long,
  short,
  toggle,
}: {
  ref: RefObject<HTMLHeadingElement | null>;
  /** The heading's own class, for a place where it is not the view's title (the day read beside the list). */
  className?: string;
  long: string;
  short: string;
  toggle?: DayPickToggle;
}) {
  const [fits, setFits] = useState(true);
  const toggled = toggle !== undefined;
  useLayoutEffect(() => {
    const heading = ref.current;
    if (!heading || long === short) return;
    let live = true;
    let pen: CanvasRenderingContext2D | null | undefined;
    const check = () => {
      const room = heading.clientWidth - (toggled ? toggleGlyph : 0);
      if (!live || room <= 0) return;
      pen ??= document.createElement("canvas").getContext("2d");
      if (!pen) return;
      const style = getComputedStyle(heading);
      pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      setFits(pen.measureText(long).width <= room);
    };
    check();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(check);
    observer?.observe(heading);
    void document.fonts?.ready.then(check);
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [ref, long, short, toggled]);
  const shortened = !fits && long !== short;
  const text = shortened ? short : long;
  return (
    <h2
      ref={ref}
      className={className}
      tabIndex={-1}
      aria-label={shortened || toggle ? long : undefined}
    >
      {toggle ? (
        <button
          type="button"
          className="sk-day-pick-toggle"
          aria-expanded={toggle.expanded}
          aria-controls={toggle.controls}
          aria-label={`${text}, ${toggle.label}`}
          onClick={toggle.onToggle}
        >
          <span className="sk-day-pick-text">{text}</span>
          <ChevronDownIcon />
        </button>
      ) : (
        text
      )}
    </h2>
  );
}
