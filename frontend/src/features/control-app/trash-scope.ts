import type { EmptyScopeText } from "./erase-labels";
import { kindName, type ControlLabels } from "./labels";
import type { TrashItem, TrashList } from "./transport";

/** Records that stay are named one by one up to this many; more are told by kind and count. */
const NAMED_KEPT = 3;

/**
 * What emptying the trash covers, from the rows the view has read: the server removes every trashed Task it can and
 * leaves every other record (`empty_owner_trash`). `whole`: every record of the whole trash is a Task, so the button may
 * say "Töm papperskorgen"; otherwise it names how many Tasks go.
 */
export function emptyScope(list: TrashList): {
  tasks: TrashItem[];
  kept: TrashItem[];
  whole: boolean;
} {
  const tasks = list.items.filter((row) => row.kind === "task");
  const kept = list.items.filter((row) => row.kind !== "task");
  return { tasks, kept, whole: kept.length === 0 && !list.has_more };
}

/** The question's words for what goes and what stays: the kept records by title while they are few, else by kind. */
export function emptyScopeText(
  list: TrashList,
  labels: ControlLabels,
): EmptyScopeText {
  const { tasks, kept } = emptyScope(list);
  const kind = (row: TrashItem) =>
    kindName(labels, row.kind).toLocaleLowerCase(labels.locale);
  const named = kept.length <= NAMED_KEPT && !list.has_more;
  const byKind = new Map<string, number>();
  for (const row of kept)
    byKind.set(kind(row), (byKind.get(kind(row)) ?? 0) + 1);
  return {
    tasks: tasks.length,
    more: list.has_more,
    kept: named
      ? kept.map((row) =>
          labels.keptItem(row.label ?? labels.hiddenTitle, kind(row)),
        )
      : [...byKind].map(([name, count]) => `${name} (${count})`),
    keptCount: kept.length,
    named,
  };
}

/**
 * Whether the Tasks that emptying would remove are no longer the ones the question named: a Task was trashed, restored,
 * removed or changed elsewhere since the list was read. `fresh` is the first page read again just before the call.
 *
 * A Task on that page the question did not show is a change, unless the question already spoke of every Task (`shownMore`:
 * "all tasks", "at least N"). A shown Task missing from `fresh` is a change when `fresh` is the whole trash. Beyond the
 * first page nothing is compared: the server's `empty_trash` takes no list of what to remove, so a change in the moment between this read and the call
 * is not caught either.
 */
export function emptyScopeChanged(
  shown: readonly TrashItem[],
  shownMore: boolean,
  fresh: TrashList,
): boolean {
  const key = (row: TrashItem) => `${row.id}:${row.version}`;
  const before = new Set(shown.filter((row) => row.kind === "task").map(key));
  const after = new Set(
    fresh.items.filter((row) => row.kind === "task").map(key),
  );
  if (!shownMore) for (const task of after) if (!before.has(task)) return true;
  if (!fresh.has_more)
    for (const task of before) if (!after.has(task)) return true;
  return false;
}
