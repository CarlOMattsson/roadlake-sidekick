/** The Task editor's draft: the fields as the form shows them, what is wrong with them, and what a save sends. No React. */
import {
  isCompleteDate,
  keepEdits,
  titleProblem,
  type TitleProblem,
} from "../shared/fields";
import { DESCRIPTION_MAX_LENGTH } from "../hierarchy/project-edit";
import {
  parseDueDay,
  ownerClockTime,
  ownerDayPlus,
  ownerDaysToNextMonday,
  ownerDueAt,
  ownerEndOfDay,
} from "../../mcp-apps/ui/due";
import type { WorkTask, WorkTaskChanges } from "../transport/transport";
import { followUpAtOf, waitingSinceOf } from "../shared/waiting";
import type { WaitingDraft } from "./task-edit-waiting";

/** The priorities the form offers; a Task with urgent keeps that value, shown as an extra option. */
type PriorityChoice = NonNullable<WorkTaskChanges["priority"]>;
/** The priorities a Task can be given here; the editor and the priority chip offer these. */
export const PRIORITY_CHOICES = [
  "low",
  "normal",
  "high",
] as const satisfies readonly PriorityChoice[];
export function isPriorityChoice(value: string): value is PriorityChoice {
  return (PRIORITY_CHOICES as readonly string[]).includes(value);
}

/** Whether a Task may move to another day, as the form offers it. */
export const FLEXIBLE_CHOICES = ["yes", "no", "unknown"] as const;
export type FlexibleChoice = (typeof FLEXIBLE_CHOICES)[number];
/** The server's mark as the form's choice: null and absent are not known. */
export function flexibleChoice(
  value: boolean | null | undefined,
): FlexibleChoice {
  if (value === true) return "yes";
  return value === false ? "no" : "unknown";
}

/**
 * Editable Task fields as the form shows them; due is an owner-zone YYYY-MM-DD or "", time the owner-zone HH:MM the
 * Task is due at or "" for a bare date. Priority is the raw
 * value ("normal" when the Task has none). The status is not here: the status choice in the Task
 * view writes it. `flexible` says whether the Task may move to another day: "yes", "no", or "unknown" until the owner
 * has said. The waiting fields are owner-zone days and the waiting Contact's id, "" for none.
 */
export type TaskDraft = {
  title: string;
  description: string;
  priority: string;
  due: string;
  time: string;
  flexible: FlexibleChoice;
} & WaitingDraft;
/**
 * `base` is the Task as the user last saw it (opening the editor, or the latest reload). A field
 * counts as changed only while it differs from base, so an edit reverted by hand is not sent.
 * `dueIncomplete`, `timeIncomplete` and `waitingIncomplete` are set while the date or time input holds a partial entry the
 * browser cannot read. `contested` names the fields someone else changed too while the user's own change stood in the
 * form: the user chooses between the two.
 */
export type DraftState = {
  values: TaskDraft;
  base: TaskDraft;
  contested?: readonly DraftField[];
  dueIncomplete: boolean;
  timeIncomplete?: boolean;
  waitingIncomplete?: boolean;
};
export type FieldProblem =
  | TitleProblem
  | "descriptionTooLong"
  | "dueIncomplete"
  | "timeIncomplete"
  | "waitingIncomplete";
export type DraftField = keyof TaskDraft;
/** The date shortcuts above the due date field: today, tomorrow, the next Monday, or no date. */
export type DueShortcut = "today" | "tomorrow" | "nextWeek" | "none";

export function draftFromTask(task: WorkTask): TaskDraft {
  return {
    title: task.title,
    description: task.description ?? "",
    priority: task.priority ?? "normal",
    due: dateInputValue(task.due_at),
    time: ownerClockTime(task.due_at) ?? "",
    flexible: flexibleChoice(task.flexible),
    waitingSince: dateInputValue(task.waiting_since ?? null),
    followUp: dateInputValue(task.follow_up_at ?? null),
    waitingContact: task.waiting_on_contact_id ?? "",
  };
}

/** The owner calendar day of a due instant as YYYY-MM-DD for a date input; "" when there is no due date. */
export function dateInputValue(iso: string | null): string {
  const day = parseDueDay(iso);
  if (day === null) return "";
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The date input value a shortcut sets, counted from `now`. The next Monday is the same day the
 * agenda's "Next week" moves an overdue Task to (the Monday after this week's Monday).
 */
export function dueShortcutValue(shortcut: DueShortcut, now: Date): string {
  if (shortcut === "none") return "";
  const days =
    shortcut === "today"
      ? 0
      : shortcut === "tomorrow"
        ? 1
        : ownerDaysToNextMonday(now);
  return ownerDayPlus(now, days);
}

/**
 * due_at is an instant (date-time), not a calendar date. The chosen day is stored as 23:59 on that day in
 * the owner's zone, the one the app shows dates in, whatever the browser's zone is; `dateInputValue`
 * reads the same owner day back, so an untouched field never changes the due. "" clears the date and yields null.
 */
export function dueAtFromDateInput(value: string): string | null {
  if (!value) return null;
  return ownerEndOfDay(value);
}

/**
 * The due instant of a draft: the day with its time (23:59 for a bare date, as `dueAtFromDateInput`), or null when there
 * is no date. The time is kept when only the day changes, so a Task that reminds at 17:30 still does.
 */
function dueAtFromDraft(values: TaskDraft): string | null {
  return values.due ? ownerDueAt(values.due, values.time) : null;
}

/** The first field problem that blocks Save, or none. */
export function fieldProblem(state: DraftState): FieldProblem | undefined {
  const title = titleProblem(state.values.title);
  if (title) return title;
  if (Array.from(state.values.description).length > DESCRIPTION_MAX_LENGTH)
    return "descriptionTooLong";
  if (
    state.dueIncomplete ||
    (state.values.due !== "" && !isCompleteDate(state.values.due))
  )
    return "dueIncomplete";
  if (state.timeIncomplete) return "timeIncomplete";
  if (state.waitingIncomplete) return "waitingIncomplete";
  return undefined;
}

/**
 * The waiting fields that differ from base. A Contact and a follow-up day only exist while the Task waits, so an emptied
 * "waiting since" ends the wait, emptying all three; the editor never leaves a day or a Contact without a wait.
 */
function waitingChanges(
  { values, base }: Pick<DraftState, "values" | "base">,
  now: Date,
): WorkTaskChanges {
  if (values.waitingSince === "")
    return base.waitingSince === ""
      ? {}
      : {
          waiting_since: null,
          follow_up_at: null,
          waiting_on_contact_id: null,
        };
  const changes: WorkTaskChanges = {};
  if (values.waitingSince !== base.waitingSince)
    changes.waiting_since = waitingSinceOf(values.waitingSince, now);
  if (values.followUp !== base.followUp)
    changes.follow_up_at = values.followUp
      ? followUpAtOf(values.followUp)
      : null;
  if (values.waitingContact !== base.waitingContact)
    changes.waiting_on_contact_id = values.waitingContact || null;
  return changes;
}

/**
 * Only the fields that differ from what the user last saw. A field the user did not change is
 * never sent, so a reload cannot overwrite someone else's change. An incomplete date is not a
 * change; Save is blocked for it instead. An emptied description is sent as null, which clears it.
 */
export function changedFields(
  state: DraftState,
  now: Date = new Date(),
): WorkTaskChanges {
  const { values, base } = state;
  const changes: WorkTaskChanges = {};
  if (values.title.trim() !== base.title.trim())
    changes.title = values.title.trim();
  if (values.description.trim() !== base.description.trim())
    changes.description = values.description.trim() || null;
  if (values.priority !== base.priority && isPriorityChoice(values.priority))
    changes.priority = values.priority;
  if (values.flexible !== base.flexible)
    changes.flexible =
      values.flexible === "unknown" ? null : values.flexible === "yes";
  if (
    !state.dueIncomplete &&
    !state.timeIncomplete &&
    (values.due !== base.due ||
      (values.due !== "" && values.time !== base.time))
  )
    changes.due_at = dueAtFromDraft(values);
  if (!state.waitingIncomplete)
    Object.assign(changes, waitingChanges(state, now));
  return changes;
}

/**
 * After a reload the base becomes the latest Task. A field the user changed keeps the user's
 * value so it can be saved again; an untouched field follows the latest Task. A field both changed is `contested`.
 */
export function follow(current: DraftState, task: WorkTask): DraftState {
  const fresh = draftFromTask(task);
  const { values, base, contested = [] } = current;
  const merged = keepEdits(current, fresh);
  // A half-typed date or time reads as "" and stays as typed, not filled in from the saved Task.
  if (current.dueIncomplete) merged.due = values.due;
  if (current.timeIncomplete) merged.time = values.time;
  return {
    values: merged,
    base: fresh,
    contested: (Object.keys(fresh) as DraftField[]).filter(
      (field) =>
        contested.includes(field) ||
        (values[field] !== base[field] && fresh[field] !== base[field]),
    ),
    dueIncomplete: current.dueIncomplete,
    timeIncomplete: current.timeIncomplete,
    waitingIncomplete: current.waitingIncomplete,
  };
}
