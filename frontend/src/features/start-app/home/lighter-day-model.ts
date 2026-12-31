/**
 * The lighter day in words (pure): how much a day holds, and the move a proposal offers. It speaks of tasks, estimated
 * time and dates only; nothing here knows why the owner chose a calmer pace.
 */
import { hoursAndMinutes } from "../../mcp-apps/ui/duration";
import { workDate } from "../../mcp-apps/ui/due";
import type { HomeLabels } from "./labels";
import type { StartHome } from "./model";

export type Workload = NonNullable<StartHome["workload"]>;
export type MoveProposal = Workload["proposals"][number];
export type DayLoad = Workload["today"];

/**
 * "4 uppgifter · cirka 1 h 30 min · 1 utan tidsuppskattning": a part with nothing to say is left out. A line
 * that wraps does so after a dot, never between a number and its word.
 */
export function loadLine(load: DayLoad, t: HomeLabels): string {
  const words = t.lighter;
  const minutes = load.planned_minutes;
  return [
    words.tasks(load.task_count),
    minutes > 0
      ? words.about(hoursAndMinutes(Math.floor(minutes / 60), minutes % 60))
      : null,
    load.unestimated_count > 0
      ? words.unestimated(load.unestimated_count)
      : null,
  ]
    .filter((part) => part !== null)
    .map((part) => part.replaceAll(" ", "\u00a0"))
    .join("\u00a0· ");
}

/** A day of a proposal inside a sentence: "idag", "imorgon", "ons 25 nov". */
export function proposalDay(day: string, now: Date, t: HomeLabels): string {
  return workDate(day, now, t.dateLocale, { inline: true });
}

/** The proposal to show: the first one the owner has not left where it is, moved or ticked done on this page. */
export function nextProposal(
  load: Workload | undefined,
  gone: (item: MoveProposal) => boolean,
): MoveProposal | undefined {
  return load?.proposals.find((item) => !gone(item));
}
