import { type RefObject, useLayoutEffect, useState } from "react";
import { formatDayHeading } from "./dates";
import type { DayStripLabels } from "./day-strip-labels";

/**
 * Below this width in rem (336 px at a 16 px root: seven 48 px days side by side) the day view's head gives up the week
 * of days for one row, "‹ Tisdag 3 november ⌄ ›": a 320 or 360 px phone, and large text at 375
 * and 412. In rem, so the line moves with the text size as the days' labels do.
 */
export const compactBelowRem = 21;

/**
 * True while `element` is narrower than `compactBelowRem`. `rem` is an empty box 1rem wide (journal.css
 * .sk-day-strip-rem): watched beside the element, it tells a new text size, which moves the line without moving the
 * element's width. Measured before paint, so the narrow head never flashes the week first; without layout (a test DOM,
 * width 0) it stays false.
 */
export function useCompact(
  element: RefObject<HTMLElement | null>,
  rem: RefObject<HTMLElement | null>,
  enabled: boolean,
): boolean {
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const box = element.current;
    const unit = rem.current;
    if (!enabled || !box) return undefined;
    const check = () => {
      const width = box.clientWidth;
      if (width === 0) return;
      const root = unit?.getBoundingClientRect().width || 16;
      setCompact(width < compactBelowRem * root);
    };
    check();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(check);
    observer?.observe(box);
    if (unit) observer?.observe(unit);
    return () => observer?.disconnect();
  }, [element, rem, enabled]);
  return enabled && compact;
}

/**
 * What the day's heading needs to open the day picker in the narrow head: the heading is then the button between
 * ‹ and › (day-heading.tsx, class `sk-day-pick-toggle`, which the strip gives the focus back to), and the picker
 * under it lists the week.
 */
export type DayPickToggle = {
  expanded: boolean;
  /** The picker's id, while it is open. */
  controls: string | undefined;
  /** "Välj dag", said after the date in the button's name. */
  label: string;
  onToggle: () => void;
};

/**
 * What a marked day says in its name: "has entries", or its count ("3 entries") when it holds more than one. Nothing
 * for a day without entries.
 */
export function entriesName(
  hasEntries: boolean,
  count: number | undefined,
  t: DayStripLabels,
): string | undefined {
  if (!hasEntries) return undefined;
  return count !== undefined && count > 1 ? t.entryCount(count) : t.withEntries;
}

/**
 * The week as a list of whole rows, one 48 px row a day ("Tisdag 3 november", `today` and the entry dot at the end): the
 * narrow head's picker, where seven days side by side would be narrower than a finger. The chosen day is filled as in
 * the strip, days after today cannot be chosen, and `unmarked` (a tag list) fills no row and shows no dots.
 */
export function DayPickList({
  days,
  selected,
  unmarked,
  today,
  marked,
  entryCounts,
  labels: t,
  disabled,
  onChoose,
}: {
  days: readonly string[];
  selected: string;
  unmarked: boolean;
  today: string;
  marked: ReadonlySet<string>;
  entryCounts?: Readonly<Record<string, number>>;
  labels: DayStripLabels;
  disabled: boolean;
  onChoose: (date: string) => void;
}) {
  return (
    <ol className="sk-day-pick-list">
      {days.map((date) => {
        const active = date === selected && !unmarked;
        const isToday = date === today;
        const hasEntries = marked.has(date);
        const title = formatDayHeading(date, t.dateLocale, today);
        // The name starts with the row's own words (WCAG 2.5.3), then the marks at its end in the order they are drawn
        // (today, the count), then the selection.
        const name = [
          title,
          isToday ? t.todayMarker : undefined,
          entriesName(hasEntries, entryCounts?.[date], t),
          active ? t.selected : undefined,
        ]
          .filter(Boolean)
          .join(", ");
        return (
          <li key={date}>
            <button
              type="button"
              className="sk-day-pick-day"
              data-date={date}
              data-future={date > today ? "true" : undefined}
              aria-current={active ? "date" : undefined}
              aria-label={name}
              disabled={disabled || date > today}
              onClick={() => onChoose(date)}
            >
              <span className="sk-day-pick-name">{title}</span>
              <span className="sk-day-pick-marks" aria-hidden="true">
                {isToday ? (
                  <span className="sk-day-pick-today">{t.todayMarker}</span>
                ) : null}
                {hasEntries && (entryCounts?.[date] ?? 0) > 1 ? (
                  <span className="sk-day-pick-count">
                    {entryCounts?.[date]}
                  </span>
                ) : null}
                {hasEntries ? <span className="sk-day-strip-dot" /> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
