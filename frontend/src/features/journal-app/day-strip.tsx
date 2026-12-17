import {
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "../mcp-apps/ui/icons";
import {
  formatCalendarDate,
  formatShortDate,
  shiftDate,
  weekDates,
} from "./dates";
import {
  DayPickList,
  type DayPickToggle,
  entriesName,
  useCompact,
} from "./day-pick";
import type { DayStripLabels } from "./day-strip-labels";
import "./journal.css";

/**
 * Every day cell is at least 56 px high in px (weekday or `today`, the number, and an 8 px marker row for the entry dot;
 * 104–160 at 412, it was 3.5rem, 61.6 at 110 %), and grows with its rows at large text. Its width
 * comes from the grid in journal.css.
 */
const dayStyle = { minHeight: "56px" };
/** A horizontal swipe of at least this many px steps one week. Shorter or mostly vertical moves do nothing. */
const swipeMinimum = 48;

export type DayStripProps = {
  /** The selected day, YYYY-MM-DD. The strip shows the seven days of `stripDays(selected)`. */
  selected: string;
  /**
   * No day is chosen: the view lists entries from many days (a tag filter). No cell is filled or read as selected;
   * `selected` still picks the week and holds the strip's tab stop, and a tap on a day opens that day. No dots either:
   * they mark days with any entry, which in a list of tagged entries would read as hits.
   */
  unmarked?: boolean;
  /** Today, YYYY-MM-DD. Passed in so the strip never reads the clock. */
  today: string;
  /** Days (YYYY-MM-DD) with at least one entry. Days outside the shown seven are ignored. */
  daysWithEntries: readonly string[];
  /** How many entries each of those days holds. Shown beside the dot, and said in the day's name, only above 1. */
  entryCounts?: Readonly<Record<string, number>>;
  labels: DayStripLabels;
  disabled?: boolean;
  onSelect: (date: string) => void;
  /**
   * The day's heading. Without `head` it stands on the head's first row with the tools; with `head` it stands under
   * the strip, so the first two rows are the same in the day and the week view. In the narrow head (day-pick.tsx) it
   * stands between ‹ and ›, which step a day, and opens the week as a list of days: a function gets the toggle for
   * that, a node is drawn as it is.
   */
  heading?: ReactNode | ((toggle: DayPickToggle | undefined) => ReactNode);
  /**
   * The room head (ui/room-head.tsx: Dag | Vecka with + and ⋯) in fullscreen, in place of the title row; then `actions`
   * and `more` are the head's and not drawn here.
   */
  head?: ReactNode;
  /** The week row's name between ‹ and › ("Vecka 47 · 16–22 nov"). Absent: the range alone. */
  weekLabel?: ReactNode;
  /** A quiet control before + and ⋯ on the first row: the view's `today` button, shown when the week lacks today. */
  actions?: ReactNode;
  /** The room's ⋯ on the title row (x 383 as in every room head). */
  more?: ReactNode;
  /** What ⋯ opens, under the title row and above the week. */
  panel?: ReactNode;
  /** What + opens: under the week, where the day's content starts, so opening it never moves the week. */
  below?: ReactNode;
};

/**
 * The shown week in words, between ‹ and ›: "2–8 nov" in one month, "29 okt–4 nov" across two (the
 * arrows step a week, and the line names it). Empty for an empty week.
 */
export function weekRange(days: readonly string[], locale: string): string {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return "";
  const end = formatShortDate(last, locale);
  const start =
    first.slice(0, 7) === last.slice(0, 7)
      ? String(Number(first.slice(8, 10)))
      : formatShortDate(first, locale);
  return `${start}–${end}`;
}

/**
 * The seven days (YYYY-MM-DD, Monday first) the strip shows for `selected`: its calendar week, Monday to Sunday, the
 * same week the week view shows, so ‹ › step the same weeks in both views and the strip never slides. Days after
 * today are drawn but cannot be chosen. Empty for a malformed date.
 */
export function stripDays(selected: string): string[] {
  return weekDates(selected);
}

/** The short weekday name, "mån" in Swedish and "Mon" in English. */
export function weekdayShort(date: string, locale: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
}

/** The month in full in lower case, "oktober". */
function monthLong(date: string, locale: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    month: "long",
    timeZone: "UTC",
  });
}

/** Gives the focus back to the button that opens the narrow head's week list (day-pick.tsx). */
function focusPickToggle(head: HTMLElement | null) {
  head
    ?.querySelector<HTMLButtonElement>(".sk-day-pick-toggle")
    ?.focus({ preventScroll: true });
}

/** The day of the month without a leading zero: "26", "1". */
function dayOfMonth(date: string): string {
  return String(Number(date.slice(8, 10)));
}

/**
 * A seven-day strip for the journal day view (`stripDays`). Each day shows its short weekday and day number; today's
 * number stands on an inked disc as in the month calendar, the selected day is filled, and a 6 px dot under the number
 * marks each day with entries (journal.css). The strip chooses the day; ‹ › on the title row and a horizontal swipe on
 * the strip step a week (day steps beside a strip of days would be two ways to do one thing), and the arrow keys
 * step a day. A day after today is never offered: a step forward stops at today.
 *
 * On a head narrower than seven 48 px days (day-pick.tsx) the strip is one row instead: the day's heading between ‹ and
 * ›, which step a day, and the heading opens the week as a list of whole rows under it, with the week's own ‹ › over the
 * list. Inline, without the room head, the heading stays on the title row with + and ⋯, and
 * "Välj dag ⌄" between the arrows opens the list. Journal text never reaches the component: it only receives dates, so
 * nothing here can send text to the model.
 */
export function DayStrip({
  selected,
  unmarked = false,
  today,
  daysWithEntries,
  entryCounts,
  labels: t,
  disabled = false,
  onSelect,
  heading,
  head,
  weekLabel,
  actions,
  more,
  panel,
  below,
}: DayStripProps) {
  const strip = useRef<HTMLDivElement>(null);
  const weekList = useRef<HTMLOListElement>(null);
  // Set by an arrow key so focus follows the day to its new button after the parent re-renders.
  const followFocus = useRef(false);
  // Where the current touch started, for a swipe that steps one week.
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const days = stripDays(selected);
  const marked = new Set(unmarked ? [] : daysWithEntries);
  // Today when it is in the shown week, otherwise the selected day. Below ~250 px, and at large text in a phone frame,
  // the week scrolls (journal.css); then this day is centred in it. Keyed on this value, so a tap in the same week does not move it.
  const scrollTarget = days.includes(today) ? today : selected;
  // › is off in the week that holds today. Both arrows always show.
  const atToday = days.includes(today) || selected >= today;
  const headBox = useRef<HTMLDivElement>(null);
  const remBox = useRef<HTMLSpanElement>(null);
  const compact = useCompact(headBox, remBox, true);
  // The narrow head's week list: open or not, and its id. Closed, it gives the focus back to the button that opens it.
  const [picking, setPicking] = useState(false);
  const pickId = useId();
  const showPick = compact && picking;

  function closePick() {
    setPicking(false);
    focusPickToggle(headBox.current);
  }

  // Escape anywhere in the head closes the open list, and goes no further (not to the room or the host).
  useEffect(() => {
    const box = headBox.current;
    if (!showPick || !box) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setPicking(false);
      focusPickToggle(box);
    };
    box.addEventListener("keydown", onKey);
    return () => box.removeEventListener("keydown", onKey);
  }, [showPick]);

  useEffect(() => {
    if (!followFocus.current) return;
    followFocus.current = false;
    const buttons =
      strip.current?.querySelectorAll<HTMLButtonElement>("button[data-date]");
    for (const button of buttons ?? []) {
      if (button.dataset.date === selected) button.focus();
    }
  }, [selected]);

  useEffect(() => {
    const list = weekList.current;
    const button = list?.querySelector<HTMLElement>(
      `button[data-date="${scrollTarget}"]`,
    );
    if (list && button)
      list.scrollLeft =
        button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2;
  }, [scrollTarget]);

  function step(from: string, delta: number, keepFocus: boolean) {
    // A day after today is not selectable, so a step past today stops on today (ISO dates compare as text).
    const ahead = shiftDate(from, delta);
    const target = ahead > today ? today : ahead;
    if (target === from) return;
    followFocus.current = keepFocus;
    onSelect(target);
  }

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    if (disabled) return;
    step(date, event.key === "ArrowLeft" ? -1 : 1, true);
  }

  function onSwipeStart(event: TouchEvent<HTMLDivElement>) {
    const touch = event.touches[0];
    touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  }

  // Swiping left shows the next week, swiping right the previous one. A mostly vertical move is a page scroll.
  function onSwipeEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStart.current;
    touchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || disabled) return;
    // A week that scrolls inside itself (large text, a narrow frame) takes a sideways swipe as its own scroll.
    const list = weekList.current;
    if (list && list.scrollWidth > list.clientWidth + 1) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < swipeMinimum || Math.abs(dx) < Math.abs(dy) * 2) return;
    // A swipe forward in the week that holds today does what › does there: nothing.
    if (dx < 0 && atToday) return;
    step(selected, dx < 0 ? 7 : -7, false);
  }

  // The week row under the title row: "‹ 29 okt–4 nov ›", the
  // arrows (48 × 48, glyph 24) right beside the week they step, at the start of the row with ‹'s glyph on the content
  // edge, the same form at every width and text size. On today › is aria-disabled in the tertiary tone (journal.css)
  // and stays drawn; step() ignores a press past today. `today`, when the week lacks today, follows ›.
  const arrows = (
    <div className="sk-day-strip-weekrow">
      <button
        type="button"
        className="sk-iconbtn sk-day-strip-arrow"
        aria-label={t.previousWeek}
        disabled={disabled}
        onClick={() => step(selected, -7, false)}
      >
        <ChevronLeftIcon />
      </button>
      {days.length > 0 && (
        <p className="journal-day-range">
          {weekLabel ?? weekRange(days, t.dateLocale)}
        </p>
      )}
      <button
        type="button"
        className="sk-iconbtn sk-day-strip-arrow"
        aria-label={t.nextWeek}
        aria-disabled={atToday || undefined}
        disabled={disabled}
        onClick={() => !atToday && step(selected, 7, false)}
      >
        <ChevronRightIcon />
      </button>
    </div>
  );

  const headingFor = (toggle: DayPickToggle | undefined) =>
    typeof heading === "function" ? heading(toggle) : heading;
  const togglePick = () => setPicking((open) => !open);
  // A day chosen in the list closes it; the shown day chosen again only closes it, except in a tag list, where it
  // opens that day as a tap on the strip does.
  const choosePick = (date: string) => {
    closePick();
    if (date !== selected || unmarked) onSelect(date);
  };

  // "Välj dag ⌄": opens the week as a list where the day's heading is not the button for it.
  const chooseDay = (
    <button
      type="button"
      className="sk-day-pick-toggle"
      aria-expanded={showPick}
      aria-controls={showPick ? pickId : undefined}
      disabled={disabled}
      onClick={togglePick}
    >
      <span className="sk-day-pick-text">{t.chooseDay}</span>
      <ChevronDownIcon />
    </button>
  );

  // The narrow head's one row: ‹ the day's heading ⌄ ›, the arrows a day back and forth on the content edges, the
  // heading the button that opens the week. Without the room head (an inline day) the heading keeps its own row beside
  // + and ⋯, so the middle is "Välj dag ⌄". A tag list has no day to step from: the row is "Välj dag ⌄" alone.
  const dayRow = (
    <div className="sk-day-strip-dayrow">
      {unmarked ? (
        chooseDay
      ) : (
        <>
          <button
            type="button"
            className="sk-iconbtn sk-day-strip-arrow"
            aria-label={t.previousDay}
            disabled={disabled}
            onClick={() => step(selected, -1, false)}
          >
            <ChevronLeftIcon />
          </button>
          {head ? (
            <div className="sk-day-strip-title">
              {headingFor({
                expanded: showPick,
                controls: showPick ? pickId : undefined,
                label: t.chooseDay,
                onToggle: togglePick,
              })}
            </div>
          ) : (
            chooseDay
          )}
          <button
            type="button"
            className="sk-iconbtn sk-day-strip-arrow"
            aria-label={t.nextDay}
            aria-disabled={selected >= today || undefined}
            disabled={disabled}
            onClick={() => selected < today && step(selected, 1, false)}
          >
            <ChevronRightIcon />
          </button>
        </>
      )}
    </div>
  );

  return (
    <>
      {/* The first row: the room head (or, without it, the title "Tisdag 3 november" with `today`, + and ⋯ at its
          end); under it the week row, or in the narrow head the day row and, open, the week as a list. One element in
          both forms, so the width it is measured by stays observed. */}
      {head}
      <div
        ref={headBox}
        className="sk-day-strip-head"
        data-tabs={head ? "true" : undefined}
        data-compact={compact ? "true" : undefined}
      >
        <span ref={remBox} className="sk-day-strip-rem" aria-hidden="true" />
        {head ? null : (
          <>
            <div className="sk-day-strip-title">{headingFor(undefined)}</div>
            <div className="sk-day-strip-tools">
              {actions}
              {more}
            </div>
          </>
        )}
        {compact ? dayRow : arrows}
        {showPick && (
          <div
            id={pickId}
            className="sk-day-pick"
            role="group"
            aria-label={t.chooseDay}
          >
            {arrows}
            <DayPickList
              days={days}
              selected={selected}
              unmarked={unmarked}
              today={today}
              marked={marked}
              entryCounts={entryCounts}
              labels={t}
              disabled={disabled}
              onChoose={choosePick}
            />
          </div>
        )}
      </div>
      {panel}
      <div
        ref={strip}
        className="sk-day-strip"
        data-unmarked={unmarked ? "true" : undefined}
        data-compact={compact ? "true" : undefined}
        role={compact ? undefined : "group"}
        aria-label={compact ? undefined : t.group}
        onTouchStart={onSwipeStart}
        onTouchEnd={onSwipeEnd}
        onTouchCancel={() => {
          touchStart.current = null;
        }}
      >
        {!compact && days.length > 0 && (
          <ol ref={weekList} className="sk-day-strip-week">
            {days.map((date) => {
              const anchor = date === selected;
              const active = anchor && !unmarked;
              const hasEntries = marked.has(date);
              const isToday = date === today;
              // The name starts with the two words the cell shows (its weekday and the day number) so it contains the
              // visible label (WCAG 2.5.3), then the month, `today` for today's inked number, `selected` for the
              // selected day and `withEntries` for a marked day.
              const name = [
                `${weekdayShort(date, t.dateLocale)} ${dayOfMonth(date)} ${monthLong(date, t.dateLocale)}`,
                isToday ? t.todayMarker : undefined,
                active ? t.selected : undefined,
                entriesName(hasEntries, entryCounts?.[date], t),
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <li key={date}>
                  <button
                    type="button"
                    className="sk-day-strip-day"
                    data-date={date}
                    data-has-entries={hasEntries ? "true" : undefined}
                    data-today={isToday ? "true" : undefined}
                    data-future={date > today ? "true" : undefined}
                    aria-current={active ? "date" : undefined}
                    aria-label={name}
                    aria-keyshortcuts="ArrowLeft ArrowRight"
                    tabIndex={anchor ? 0 : -1}
                    disabled={disabled || date > today}
                    style={dayStyle}
                    onClick={() => onSelect(date)}
                    onKeyDown={(event) => onDayKey(event, date)}
                  >
                    {/* Every day keeps its weekday, today too: today is its inked number (journal.css). */}
                    <span className="sk-day-strip-weekday" aria-hidden="true">
                      {weekdayShort(date, t.dateLocale)}
                    </span>{" "}
                    <span className="sk-day-strip-number" aria-hidden="true">
                      {dayOfMonth(date)}
                    </span>
                    {/* The marker row is always there, so the numbers line up; the dot is centred under the number. */}
                    <span className="sk-day-strip-marker" aria-hidden="true">
                      {hasEntries ? (
                        <span className="sk-day-strip-dot" />
                      ) : null}
                      {hasEntries && (entryCounts?.[date] ?? 0) > 1 ? (
                        <span
                          className="sk-day-strip-count"
                          data-count={entryCounts?.[date]}
                        />
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {/* The date is in the view heading; this region only announces a change to screen readers. */}
        <span className="sk-day-strip-live" aria-live="polite">
          {unmarked ? "" : formatCalendarDate(selected, t.dateLocale)}
        </span>
      </div>
      {/* With the room head the heading stands under the strip; in the narrow head it is the day row's button, except
          over a tag list, which keeps its heading here. */}
      {head && heading && (!compact || unmarked) ? (
        <div className="sk-day-strip-title sk-day-strip-title--below">
          {headingFor(undefined)}
        </div>
      ) : null}
      {below}
    </>
  );
}
