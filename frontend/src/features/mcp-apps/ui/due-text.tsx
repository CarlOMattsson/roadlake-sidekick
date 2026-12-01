import { dueClockText, relativeDue, workDate } from "./due";

/**
 * A due date as plain text: how late it is, the `today` word or a short date, with the clock time when the value has
 * one. It starts a row's meta line (a Task's) or stands in a date chip (a matter's follow-up), so it starts with a
 * capital like every other line; red when overdue (`data-tone`). `dateLocale` is a room's label locale ("sv-SE").
 */
export function DueText({
  dueAt,
  dateLocale,
}: {
  dueAt: string;
  dateLocale: string;
}) {
  const now = new Date();
  const locale = dateLocale.startsWith("sv") ? "sv" : "en";
  const due = relativeDue(dueAt, now, locale);
  const clock = dueClockText(dueAt, dateLocale);
  return (
    <time dateTime={dueAt} data-tone={due.tone}>
      {due.tone === "overdue"
        ? due.text
        : [workDate(dueAt, now, dateLocale), clock].filter(Boolean).join(" ")}
    </time>
  );
}
