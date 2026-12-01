import { parseDueDay } from "../../mcp-apps/ui/due";
import type { RecurrenceRecord } from "../../../lib/mcp/tool-results.generated";

/**
 * The next occurrence of a repeat rule, on the owner's wall clock. A mirror of `RecurrenceRule.next_due_at` in
 * backend/src/sidekick/tasks/domain/recurrence.py, which the server runs when the Task is completed (`now` here, as if
 * it were completed now). Keep the two in step:
 * - from the completion (the default): the days count from `now`, at the due date's time of day (23:59 stays 23:59),
 *   or the completion's without a due date; a monthly rule counts its months from the month the Task is due;
 * - fixed calendar: the due date (`now` without one) sets the grid and the time of day, and the result is the first
 *   occurrence after `now` to the minute, so a Task completed before its time on a grid day stays on that day.
 */
export type NextRule = Pick<RecurrenceRecord, "frequency"> &
  Partial<
    Pick<
      RecurrenceRecord,
      | "interval"
      | "weekdays"
      | "day_of_month"
      | "last_weekday"
      | "until"
      | "mode"
    >
  >;

/** A moment on the owner's wall clock: the owner calendar day (epoch days, as `ownerDayNumber`) and minutes since midnight. */
export type WallTime = { day: number; minute: number };

/** 23:59, how a due date without a time of day is stored. */
export const BARE_DATE_MINUTE = 23 * 60 + 59;

const DAY_MS = 86_400_000;
/** Stepping a monthly rule past a long-overdue due date stops after a century of months (as the server does). */
const MAX_MONTHLY_STEPS = 1200;
/** A fixed-calendar rule starts at a step already at or before today, so the answer is at most a few steps on. */
const FIXED_LOOKAHEAD = 4;

type Civil = { year: number; month: number; day: number };

function civil(day: number): Civil {
  const date = new Date(day * DAY_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function epochDay(year: number, month: number, day: number): number {
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS);
}

/** Monday is 0, as in the rule's weekdays (1970-01-01 was a Thursday). */
export function weekdayOf(day: number): number {
  return (((day + 3) % 7) + 7) % 7;
}

function lastDayOfMonth(year: number, month: number): number {
  return epochDay(year, month + 1, 1) - 1;
}

function after(a: WallTime, b: WallTime): boolean {
  return a.day > b.day || (a.day === b.day && a.minute > b.minute);
}

/** The occurrence `months` after the month of `base`, as the server's `_monthly_candidate`. */
function monthlyCandidate(rule: NextRule, base: Civil, months: number): number {
  const total = base.year * 12 + base.month - 1 + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = lastDayOfMonth(year, month);
  if (rule.last_weekday) return last - Math.max(0, weekdayOf(last) - 4);
  const wanted = rule.day_of_month || base.day;
  return epochDay(year, month, Math.min(wanted, civil(last).day));
}

/** The same date `years` on; 29 February in a year without one falls on the 28th. */
function yearsOn(from: Civil, years: number): number {
  const year = from.year + years;
  const same = epochDay(year, from.month, from.day);
  return civil(same).month === from.month
    ? same
    : epochDay(year, from.month, 28);
}

/** The `step`-th occurrence after `base`, as the server's `_fixed_candidate`. */
function fixedCandidateDay(
  rule: NextRule,
  base: number,
  interval: number,
  step: number,
): number {
  if (rule.frequency === "daily") return base + interval * step;
  if (rule.frequency === "weekly") return base + 7 * interval * step;
  if (rule.frequency === "monthly")
    return monthlyCandidate(rule, civil(base), interval * step);
  return yearsOn(civil(base), interval * step);
}

/** The server's `_next_fixed`: the first occurrence on `base`'s grid, at `base`'s time, after both `base` and `now`. */
function nextFixed(
  rule: NextRule,
  now: WallTime,
  base: WallTime,
  interval: number,
  weekdays: number[],
): WallTime | null {
  if (rule.frequency === "weekly" && weekdays.length > 0) {
    // The allowed weekdays in the weeks the interval counts from `base`'s week; today counts while its time is ahead.
    const baseMonday = base.day - weekdayOf(base.day);
    const first = Math.max(base.day + 1, now.day);
    for (let ahead = 0; ahead < 7 * interval + 2; ahead += 1) {
      const day = first + ahead;
      const weeks = (day - weekdayOf(day) - baseMonday) / 7;
      if (!weekdays.includes(weekdayOf(day)) || weeks % interval !== 0)
        continue;
      const candidate = { day, minute: base.minute };
      if (after(candidate, now)) return candidate;
    }
    return null;
  }
  const from = civil(base.day);
  const today = civil(now.day);
  let elapsed: number;
  let period = interval;
  if (rule.frequency === "daily" || rule.frequency === "weekly") {
    elapsed = now.day - base.day;
    if (rule.frequency === "weekly") period = 7 * interval;
  } else if (rule.frequency === "monthly") {
    elapsed = (today.year - from.year) * 12 + today.month - from.month;
  } else {
    elapsed = today.year - from.year;
  }
  // Every step before this one falls on a day before today, so it cannot be the answer.
  const first = Math.max(1, Math.floor(elapsed / period));
  for (let step = first; step < first + FIXED_LOOKAHEAD; step += 1) {
    const candidate = {
      day: fixedCandidateDay(rule, base.day, interval, step),
      minute: base.minute,
    };
    if (after(candidate, now)) return candidate;
  }
  return null;
}

/** The server's from-completion schedule: the day after `now` the rule names. `nextOccurrence` sets the time of day. */
function nextFromCompletion(
  rule: NextRule,
  now: WallTime,
  dueDay: number | null,
  interval: number,
  weekdays: number[],
): number {
  const today = now.day;
  if (rule.frequency === "daily") return today + interval;
  if (rule.frequency === "weekly") {
    if (weekdays.length === 0) return today + 7 * interval;
    const weekday = weekdayOf(today);
    if (interval > 1) {
      // Stay in this week while an allowed weekday is still ahead; otherwise jump `interval` weeks to the earliest one.
      const weekStart = today - weekday;
      const later = weekdays.filter((day) => day > weekday);
      return later.length > 0
        ? weekStart + Math.min(...later)
        : weekStart + 7 * interval + Math.min(...weekdays);
    }
    for (let ahead = 1; ahead <= 14; ahead += 1) {
      if (weekdays.includes(weekdayOf(today + ahead))) return today + ahead;
    }
    return today;
  }
  if (rule.frequency === "monthly") {
    // The months count from the one the Task is due in; an occurrence on or before today has already passed.
    const base = civil(dueDay ?? today);
    let candidate = today;
    for (let steps = 1; steps <= MAX_MONTHLY_STEPS; steps += 1) {
      candidate = monthlyCandidate(rule, base, steps * interval);
      if (candidate > today) break;
    }
    return candidate;
  }
  return yearsOn(civil(today), interval);
}

/**
 * When the rule falls next if the Task is completed at `now`, or null when the rule has ended (`until` passed), a
 * fixed-calendar rule finds no occurrence, or its numbers are not ones the server accepts. `due` is the Task's due
 * date on the owner's wall clock (null without one); a bare date is 23:59 (`BARE_DATE_MINUTE`).
 */
export function nextOccurrence(
  rule: NextRule,
  now: WallTime,
  due: WallTime | null,
): WallTime | null {
  const interval = rule.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) return null;
  const weekdays = rule.weekdays ?? [];
  const next =
    rule.mode === "fixed_calendar"
      ? nextFixed(rule, now, due ?? now, interval, weekdays)
      : {
          day: nextFromCompletion(
            rule,
            now,
            due?.day ?? null,
            interval,
            weekdays,
          ),
          // The due date's time of day (backend 20289ebb), the completion's without one.
          minute: due?.minute ?? now.minute,
        };
  if (next === null) return null;
  const until = parseDueDay(rule.until ?? null);
  return until !== null && next.day > until ? null : next;
}

/** The owner calendar day as `YYYY-MM-DD`, the form `workDate` reads. */
export function dayText(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The minutes since midnight as `HH:MM`, the form `ownerDueAt` reads. */
export function minuteText(minute: number): string {
  const hours = String(Math.floor(minute / 60)).padStart(2, "0");
  return `${hours}:${String(minute % 60).padStart(2, "0")}`;
}
