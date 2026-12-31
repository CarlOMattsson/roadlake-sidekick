/** What differs between the Task as its owner saw it and as it is now, in words. Pure, no React. */
import { placeOf, placeValue } from "../hierarchy/group-choices";
import {
  priorityLabel,
  taskStatusLabel,
  type WorkLabels,
} from "../shared/labels";
import type { WorkStep, WorkTask } from "../transport/transport";
import { detailDate } from "../view/parts/detail-date";
import { changedLabelsFor, type ChangedLabels } from "./task-changed-labels";
import { flexibleChoice } from "./task-draft";

/** Steps a notice names one by one; the list under it holds them all, so the rest are only counted. */
const NAMED_STEPS = 3;

const sameTags = (left: WorkTask, right: WorkTask) =>
  [...(left.tags ?? [])].sort().join("\n") ===
  [...(right.tags ?? [])].sort().join("\n");

function fieldLines(
  was: WorkTask,
  now: WorkTask,
  t: WorkLabels,
  { changed }: ChangedLabels,
): string[] {
  const lines: string[] = [];
  if (now.title !== was.title) lines.push(changed.title(now.title));
  if (now.status !== was.status)
    lines.push(
      changed.status(
        taskStatusLabel(t, now.status),
        taskStatusLabel(t, was.status),
      ),
    );
  if ((now.due_at ?? null) !== (was.due_at ?? null)) {
    const before = was.due_at ? detailDate(was.due_at, t) : null;
    if (now.due_at) lines.push(changed.due(detailDate(now.due_at, t), before));
    else if (before) lines.push(changed.dueGone(before));
  }
  if ((now.description ?? "") !== (was.description ?? ""))
    lines.push(changed.description);
  if (placeValue(placeOf(now)) !== placeValue(placeOf(was)))
    lines.push(
      now.project_id && now.project_title
        ? changed.placeNamed(now.project_title)
        : changed.place,
    );
  if (
    JSON.stringify(now.recurrence ?? null) !==
    JSON.stringify(was.recurrence ?? null)
  )
    lines.push(changed.recurrence);
  const [priority, earlier] = [
    now.priority ?? "normal",
    was.priority ?? "normal",
  ];
  if (priority !== earlier)
    lines.push(
      changed.priority(priorityLabel(t, priority), priorityLabel(t, earlier)),
    );
  const [movable, before] = [
    flexibleChoice(now.flexible),
    flexibleChoice(was.flexible),
  ];
  if (movable !== before)
    lines.push(
      changed.flexible(t.flexibleChoice[movable], t.flexibleChoice[before]),
    );
  if (
    (["waiting_since", "follow_up_at", "waiting_on_contact_id"] as const).some(
      (field) => (now[field] ?? null) !== (was[field] ?? null),
    )
  )
    lines.push(changed.waiting);
  if (!sameTags(now, was)) lines.push(changed.tags);
  return lines;
}

function stepLines(
  was: readonly WorkStep[],
  now: readonly WorkStep[],
  { steps }: ChangedLabels,
): string[] {
  const earlier = new Map(was.map((step) => [step.id, step]));
  const left = new Set(now.map((step) => step.id));
  const lines = now.flatMap((step) => {
    const before = earlier.get(step.id);
    if (!before) return [steps.added(step.title)];
    if (before.title !== step.title) return [steps.changed(step.title)];
    if (before.status === step.status) return [];
    return [
      step.status === "completed"
        ? steps.done(step.title)
        : steps.changed(step.title),
    ];
  });
  for (const step of was)
    if (!left.has(step.id)) lines.push(steps.removed(step.title));
  const rest = lines.length - NAMED_STEPS;
  // One more than the limit is named too: "Ett steg till" would take the line its name takes.
  return rest > 1 ? [...lines.slice(0, NAMED_STEPS), steps.more(rest)] : lines;
}

/** One line per field and Step that changed, the fields first. */
export function taskChanges(
  was: { task: WorkTask; steps: readonly WorkStep[] },
  now: { task: WorkTask; steps: readonly WorkStep[] },
  t: WorkLabels,
): string[] {
  const words = changedLabelsFor(t.dateLocale);
  return [
    ...fieldLines(was.task, now.task, t, words),
    ...stepLines(was.steps, now.steps, words),
  ];
}
