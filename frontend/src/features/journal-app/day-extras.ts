import { isPlainObject } from "../../lib/mcp/shape";
import type {
  JournalCommunications,
  JournalDay,
  JournalDone,
  JournalDonePurchase,
  JournalDoneStep,
  JournalDoneTask,
} from "./transport";

/**
 * What a day result carries besides its entries: `done` («Gjort»), `communications` («Kommunikation») and
 * `priorities_then` («Viktigast då»), each checked here so a malformed or older answer never draws. All are optional on a day.
 */
type DayExtras = {
  done?: JournalDone;
  communications?: JournalCommunications;
  priorities_then?: string;
};

const count = (n: unknown, shown: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.max(n, shown) : shown;

/**
 * The day's `done` when it has the shape the journal read returns: `tasks`, `steps` and `purchases`, each a list of objects whose id, title and time
 * (`completed_at`, or `purchased_at` for purchases) are strings. `counts` falls back to the list lengths and `truncated` to false. Anything else, or an older server
 * without the field, gives no `done`, and the day shows no Gjort section.
 */
export function doneFrom(value: unknown): JournalDone | undefined {
  if (!isPlainObject(value)) return undefined;
  const list = <T>(items: unknown, time: string): T[] | undefined =>
    Array.isArray(items) &&
    items.every(
      (item) =>
        isPlainObject(item) &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        typeof item[time] === "string",
    )
      ? (items as T[])
      : undefined;
  const tasks = list<JournalDoneTask>(value.tasks, "completed_at");
  const steps = list<JournalDoneStep>(value.steps, "completed_at");
  const purchases = list<JournalDonePurchase>(value.purchases, "purchased_at");
  if (!tasks || !steps || !purchases) return undefined;
  const counts = isPlainObject(value.counts) ? value.counts : {};
  return {
    tasks,
    steps,
    purchases,
    counts: {
      tasks: count(counts.tasks, tasks.length),
      steps: count(counts.steps, steps.length),
      purchases: count(counts.purchases, purchases.length),
    },
    truncated: value.truncated === true,
  };
}

const matterStates = new Set(["open", "deferred", "resolved"]);
const text = (value: unknown) => (typeof value === "string" ? value : null);

/**
 * The day's `communications` when its matters have the shape the read returns: an id, a title, a known state and the
 * time it was touched. The names and the deferred day are null where the actor may not read them. `counts` falls back
 * to the list. An older server, or a malformed answer, gives none, and the day shows no Kommunikation section.
 */
export function communicationsFrom(
  value: unknown,
): JournalCommunications | undefined {
  if (!isPlainObject(value) || !Array.isArray(value.matters)) return undefined;
  const matters: JournalCommunications["matters"] = [];
  for (const item of value.matters as unknown[]) {
    if (
      !isPlainObject(item) ||
      typeof item.id !== "string" ||
      typeof item.title !== "string" ||
      typeof item.state !== "string" ||
      !matterStates.has(item.state) ||
      typeof item.touched_at !== "string"
    )
      return undefined;
    matters.push({
      id: item.id,
      title: item.title,
      state: item.state as JournalCommunications["matters"][number]["state"],
      deferred_on: text(item.deferred_on),
      touched_at: item.touched_at,
      contact_name: text(item.contact_name),
      task_title: text(item.task_title),
      project_title: text(item.project_title),
    });
  }
  const counts = isPlainObject(value.counts) ? value.counts : {};
  const resolved = matters.filter((m) => m.state === "resolved").length;
  return {
    matters,
    counts: {
      ongoing: count(counts.ongoing, matters.length - resolved),
      resolved: count(counts.resolved, resolved),
    },
    truncated: value.truncated === true,
  };
}

/** The checked `done`, `communications` and `priorities_then` of a day result, each left out when absent or malformed. */
export function extrasOf(data: unknown): DayExtras {
  const { done, communications, priorities_then } = (data ?? {}) as Record<
    string,
    unknown
  >;
  const checkedDone = doneFrom(done);
  const checkedCommunications = communicationsFrom(communications);
  const then =
    typeof priorities_then === "string" ? priorities_then.trim() : "";
  return {
    ...(checkedDone ? { done: checkedDone } : {}),
    ...(checkedCommunications ? { communications: checkedCommunications } : {}),
    ...(then ? { priorities_then: then } : {}),
  };
}

/** A day read with its `done`, `communications` and `priorities_then` replaced by the checked ones. */
export function withExtras(day: JournalDay): JournalDay {
  const { done, communications, priorities_then, ...rest } = day;
  void done;
  void communications;
  void priorities_then;
  return { ...rest, ...extrasOf(day) };
}
