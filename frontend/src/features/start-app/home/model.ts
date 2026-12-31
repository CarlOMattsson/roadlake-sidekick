/**
 * The home view's model (pure): what get_start answered, put in the order of urgency and in words. Nothing here
 * invents a part: a block is drawn only when the server sent it, and no count of nothing is shown.
 */
import type { RoomTarget } from "../../mcp-apps/room-types";
import type { RecordRef } from "../../mcp-apps/ui/split-layout";
import {
  ownerClockTime,
  ownerDayNumber,
  parseDueDay,
  relativeDue,
} from "../../mcp-apps/ui/due";
import type { RowPriorityTier } from "../../mcp-apps/ui/priority-mark";
import type { ToolResults } from "@/lib/mcp/tool-results.generated";
import type { HomeLabels } from "./labels";

type Generated = ToolResults["get_start"];

/**
 * get_start's answer: `day`, then each part only when the scopes allowed it and it had something to say. `priorities`
 * (issue #62) is always sent with priorities:read, its tiers empty when the board is, and drawn as Start's "Viktigast
 * nu" line; absent without the scope, and Start then says nothing of priorities.
 */
export type StartHome = { day: string } & Partial<
  Omit<Generated, "day" | "today">
> & {
    today?: StartToday;
    review?: StartReview | null;
    /** The server has the health features on (ADR-018). Absent or false: the page says and asks nothing of health. */
    health?: boolean;
  };
/** The day's review in get_start: counts alone, never a card (added to the generated answer with the library). */
export type StartReview = { due: number; done_today: number };
type GeneratedToday = NonNullable<Generated["today"]>;
/** The part of today with its rows typed as StartTodayRow. */
export type StartToday = Omit<GeneratedToday, "items"> & {
  items: StartTodayRow[];
};
/**
 * One row of today. `priority_tier` is optional on purpose: the server adds it to get_start's `today.items` when it
 * has one (issue #62), and an older contract or server leaves it out; Start draws the top-priority mark only when it is there.
 */
export type StartTodayRow = GeneratedToday["items"][number] & {
  priority_tier?: RowPriorityTier;
};
export type StartWaiting = NonNullable<Generated["waiting"]>;
export type StartWaitingRow = StartWaiting["items"][number];
export type StartReadyRow = NonNullable<Generated["ready"]>["items"][number];
export type StartSinceLast = NonNullable<Generated["since_last"]>;
export type StartCommunications = NonNullable<Generated["communications"]>;
export type StartPart = NonNullable<Generated["unavailable"]>[number]["part"];

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A get_start answer: a day and no list of its own (the suggestion page and the others carry `items`). */
export function isStartHome(value: unknown): value is StartHome {
  return (
    isObj(value) &&
    typeof value.day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.day) &&
    !("items" in value)
  );
}

/**
 * The parts the page names when they could not be read. The insight and the menu counts are left out: a missing
 * sentence or count is not a block of its own, and the rest of the page says what it can.
 */
const NAMED_FAILURES: readonly StartPart[] = [
  "ready",
  "suggestions",
  "today",
  "waiting",
  "since_last",
  "communications",
  "priorities",
  "next_step",
  "pace",
  "workload",
];

export function failedParts(start: StartHome): StartPart[] {
  const failed = new Set((start.unavailable ?? []).map((item) => item.part));
  // The workload is drawn on a calmer day only, so on any other a failed read of it is not on the page either.
  return NAMED_FAILURES.filter(
    (part) =>
      failed.has(part) && (part !== "workload" || start.pace === "calmer"),
  );
}

/** The ready conversations still to show: those the owner has not skipped here while the page waits for the server. */
export function readyRows(
  start: StartHome,
  hidden: ReadonlySet<string>,
): StartReadyRow[] {
  return (start.ready?.items ?? []).filter((row) => !hidden.has(row.id));
}

/**
 * The page without the tasks of today the owner ticked done here while the page waits for the server: those rows
 * and their share of the counts are gone, so the heading and "n till" stay true.
 */
export function withoutDone(
  start: StartHome,
  done: ReadonlySet<string>,
): StartHome {
  const today = start.today;
  if (!today || done.size === 0) return start;
  const gone = today.items.filter((row) => done.has(row.id));
  if (gone.length === 0) return start;
  const count = (group: StartTodayRow["agenda_group"]) =>
    gone.filter((row) => row.agenda_group === group).length;
  return {
    ...start,
    today: {
      ...today,
      items: today.items.filter((row) => !done.has(row.id)),
      overdue_count: Math.max(0, today.overdue_count - count("overdue")),
      today_count: Math.max(0, today.today_count - count("today")),
      today_total: Math.max(0, today.today_total - count("today")),
    },
  };
}

/**
 * True when nothing on the page asks for the owner: no sentence, no ready conversation, no next step, no task of today
 * and none that waits, and no part that failed. The ways to the suggestions and the automations stay under it.
 */
export function isQuiet(start: StartHome, hidden: ReadonlySet<string>) {
  return (
    !start.insight?.text.trim() &&
    readyRows(start, hidden).length === 0 &&
    !start.next_step?.items.length &&
    !start.today?.items.length &&
    !start.waiting?.items.length &&
    !start.communications &&
    dueCards(start) === 0 &&
    failedParts(start).length === 0
  );
}

/** "Måndag 23 november", "Monday 23 November": the day get_start is for, as the page's title. */
export function homeHeading(day: string, locale: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  // A plain date: formatted at noon UTC in UTC, so no zone moves it to another day.
  const text = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, date, 12)));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "17:00" from the cadence's local time ("17:00" or "17:00:00"); anything else is shown as it came. */
export function readyTime(localTime: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(localTime);
  return match ? `${match[1]!.padStart(2, "0")}:${match[2]}` : localTime;
}

/** How many of today's tasks (overdue included) the rows do not show. */
export function todayMore(today: StartToday): number {
  return Math.max(
    0,
    today.overdue_count + today.today_count - today.items.length,
  );
}

/**
 * The Agenda groups that hold the tasks of today the list does not show, in the Agenda's order: Försenade, then Idag.
 * Empty when the counts do not say (an older server), and the line then gives only how many.
 */
export function todayMoreIn(
  today: StartToday,
): StartTodayRow["agenda_group"][] {
  const shown = (group: StartTodayRow["agenda_group"]) =>
    today.items.filter((row) => row.agenda_group === group).length;
  const groups: StartTodayRow["agenda_group"][] = [];
  if (today.overdue_count > shown("overdue")) groups.push("overdue");
  if (today.today_count > shown("today")) groups.push("today");
  return groups;
}

/** The record a row opens: a Task or a Project in Work. Another kind opens nothing. */
export function recordTarget(item: {
  kind: string;
  id: string;
  title: string;
}): (RoomTarget & RecordRef) | undefined {
  if (item.kind === "task")
    return { room: "work", view: "task", id: item.id, label: item.title };
  if (item.kind === "project")
    return { room: "work", view: "project", id: item.id, label: item.title };
  return undefined;
}

/** A waiting row opens its Task. */
export function waitingTarget(row: StartWaitingRow): RoomTarget {
  return { room: "work", view: "task", id: row.id, label: row.title };
}

/**
 * The meta line of a row of today: how late it is ("8 dagar försenad", the overdue tone) or "Idag" and, apart, its time
 * (the view draws the time in the text colour: it says what comes next), then the project when the scope gave it.
 */
export function todayMeta(
  row: StartTodayRow,
  now: Date,
  t: HomeLabels,
): { due: string; time?: string; overdue: boolean; project?: string } {
  const sv = t.dateLocale.startsWith("sv");
  const project = row.project_title ?? undefined;
  if (row.agenda_group === "overdue") {
    const due = relativeDue(row.due_at, now, sv ? "sv" : "en");
    return { due: due.text || t.dueToday, overdue: due.text !== "", project };
  }
  const time = ownerClockTime(row.due_at) || undefined;
  return { due: t.dueToday, time, overdue: false, project };
}

/**
 * "Erik Sjöstrand · 10 dagar": who it waits on and for how long (the date is in the Task), or only how long when the
 * contact's name was not readable.
 */
export function waitingMeta(row: StartWaitingRow, t: HomeLabels): string {
  const waited = t.waitedDays(row.days);
  return row.contact_name ? `${row.contact_name} · ${waited}` : waited;
}

/**
 * The waiting Task the insight speaks of, when that is known: "Du har väntat på Erik Sjöstrand i 10 dagar." is written
 * from the first waiting Task with a named contact (get_start's composer), so the row with that name and that count of
 * days is its source, and the sentence can open it. Any other insight, or no such row on the page, gives undefined.
 */
export function insightSource(start: StartHome): StartWaitingRow | undefined {
  const insight = start.insight;
  if (insight?.code !== "waiting_long") return undefined;
  const named = start.waiting?.items.find((row) => row.contact_name !== null);
  if (!named?.contact_name) return undefined;
  const text = insight.text;
  return text.includes(named.contact_name) && text.includes(String(named.days))
    ? named
    : undefined;
}

/** How many waiting tasks the rows do not show. */
export function waitingMore(waiting: StartWaiting): number {
  return Math.max(0, waiting.total - waiting.items.length);
}

/** One Task of get_work_agenda's waiting view, as far as the waiting rows of Start read it. */
export type WaitingAgendaItem = {
  id: string;
  title: string;
  version?: number;
  waiting_since?: string | null;
  waiting_on_contact_id?: string | null;
  waiting_on_contact_name?: string | null;
};

/**
 * The whole waiting list from get_work_agenda's waiting view, as Start's rows: the Tasks with a waiting date (the ones
 * Start counts), the longest wait first, and the days counted on the owner's calendar as get_start counts them.
 */
export function waitingFromAgenda(
  items: readonly WaitingAgendaItem[],
  now: Date,
): StartWaitingRow[] {
  const today = ownerDayNumber(now);
  return items
    .filter((item) => item.waiting_since)
    .map((item) => {
      const since = item.waiting_since!;
      const day = parseDueDay(since);
      return {
        id: item.id,
        title: item.title,
        version: item.version ?? 0,
        waiting_since: since,
        days: day === null ? 0 : Math.max(0, today - day),
        contact_id: item.waiting_on_contact_id ?? null,
        contact_name: item.waiting_on_contact_name?.trim() || null,
      };
    })
    .sort(
      (a, b) =>
        Date.parse(a.waiting_since) - Date.parse(b.waiting_since) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

/**
 * What the automations did since the owner last looked, in one line: "Sedan sist: 3 körningar · 1 misslyckades · 5 nya
 * förslag". A count of nothing is left out, and a window with nothing in it gives undefined.
 */
export function sinceLastLine(
  since: StartSinceLast | undefined | null,
  t: HomeLabels,
): string | undefined {
  if (!since) return undefined;
  const parts = [
    since.runs > 0 ? t.runs(since.runs) : null,
    since.failed_runs > 0 ? t.failedRuns(since.failed_runs) : null,
    since.suggestions_created > 0 ? t.created(since.suggestions_created) : null,
    since.suggestions_decided > 0 ? t.decided(since.suggestions_decided) : null,
  ].filter((part): part is string => part !== null);
  return parts.length ? `${t.sinceLast}: ${parts.join(" · ")}` : undefined;
}

/**
 * The automations row's line: what failed today first (it asks for the owner), else what happened since the last
 * look. Nothing when neither has anything to say.
 */
export function automationsMeta(
  start: StartHome,
  t: HomeLabels,
): { text: string; failed: boolean } | undefined {
  const failed = start.more?.automations_failed_today ?? 0;
  if (failed > 0) return { text: t.failedToday(failed), failed: true };
  const line = sinceLastLine(start.since_last, t);
  return line ? { text: line, failed: false } : undefined;
}

/** The suggestions row's line, when suggestions wait: "5 väntar på ditt svar" (one line, also at 320). */
export function suggestionsMeta(
  start: StartHome,
  t: HomeLabels,
): string | undefined {
  const pending = start.suggestions?.pending_count ?? 0;
  if (pending <= 0) return undefined;
  return t.suggestionsWaiting(pending);
}

/** How many cards the day's review still holds; 0 when there is none or the server did not say. */
export function dueCards(start: StartHome): number {
  return start.review?.due ?? 0;
}

/** Where the Communications row leads: the room's own home. */
export function communicationsTarget(t: HomeLabels): RoomTarget {
  return { room: "communications", label: t.communications };
}

/**
 * The Communications row's line: "3 väntar på dig · 1 uppföljning idag". A count of nothing is left out, and a part
 * with neither count gives undefined.
 */
export function communicationsMeta(
  start: StartHome,
  t: HomeLabels,
): string | undefined {
  const part = start.communications;
  if (!part) return undefined;
  const line = [
    part.waiting_on_me > 0 ? t.communicationsWaiting(part.waiting_on_me) : null,
    part.follow_up_due > 0
      ? t.communicationsFollowUp(part.follow_up_due)
      : null,
  ].filter((piece): piece is string => piece !== null);
  return line.length ? line.join(" · ") : undefined;
}

/** The longest a title may be in the phrase sent to Claude; the rest is cut at a word with "…". */
export const PHRASE_TITLE_MAX = 80;

/**
 * The title as it stands in the phrase: on one line, without the quotes the phrase puts around it, and cut when long.
 * The title is the owner's or Claude's own words; the phrase names the conversation and asks for nothing more.
 */
export function phraseTitle(title: string): string {
  const flat = title.replace(/\s+/g, " ").replace(/[”“"]/g, "'");
  const clean = flat.trim();
  if (clean.length <= PHRASE_TITLE_MAX) return clean;
  const cut = clean.slice(0, PHRASE_TITLE_MAX);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
