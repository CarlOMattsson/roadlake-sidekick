import { ownerDateFormat, ownerToday } from "../mcp-apps/app-timezone";

/** A calendar day (YYYY-MM-DD) or an instant, as a short date in the owner's zone: "3 dec", "3 Dec". */
export function dayText(value: string, locale: string): string {
  // A plain day is read at its noon in UTC and written in UTC, so no zone moves it to the neighbouring day.
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const when = new Date(plain ? `${value}T12:00:00Z` : value);
  if (Number.isNaN(when.getTime())) return value;
  if (plain)
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(when);
  return ownerDateFormat(locale, { day: "numeric", month: "short" }).format(
    when,
  );
}

/** The owner's calendar day `days` after today. */
export function dayAfter(days: number, now: Date = new Date()): string {
  const today = ownerToday(undefined, now);
  const at = new Date(`${today}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** The owner's calendar day `count` weekdays after today (Saturday and Sunday are skipped): a follow-up's first guess. */
export function weekdaysAfter(count: number, now: Date = new Date()): string {
  const at = new Date(`${ownerToday(undefined, now)}T12:00:00Z`);
  let left = count;
  while (left > 0) {
    at.setUTCDate(at.getUTCDate() + 1);
    const weekday = at.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left--;
  }
  return at.toISOString().slice(0, 10);
}

/** The Monday after today in the owner's calendar: "Next week", as in Work. */
export function nextMonday(now: Date = new Date()): string {
  const at = new Date(`${ownerToday(undefined, now)}T12:00:00Z`);
  do at.setUTCDate(at.getUTCDate() + 1);
  while (at.getUTCDay() !== 1);
  return at.toISOString().slice(0, 10);
}

/** Whether a follow-up day has come (today or before). */
export function isDue(day: string | null, now: Date = new Date()): boolean {
  return day !== null && day <= ownerToday(undefined, now);
}
