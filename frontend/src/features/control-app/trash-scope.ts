import type { EmptyScopeText } from "./erase-labels";
import { kindName, type ControlLabels } from "./labels";
import type { ExpectedTask, TrashItem, TrashList } from "./transport";

/** Records that stay are named one by one up to this many; more are told by kind and count. */
const NAMED_KEPT = 3;

/**
 * What emptying the trash covers, from the rows the view has read: the server removes every trashed Task it can and
 * leaves every other record (`empty_owner_trash`). `whole`: every record of the whole trash is a Task, so the button may
 * say "Töm papperskorgen"; otherwise it names how many Tasks go. `several`: two Tasks or more, or more pages behind;
 * with one Task its own "Delete permanently" does the same, so only then is there an emptying button.
 */
export function emptyScope(list: TrashList): {
  tasks: TrashItem[];
  kept: TrashItem[];
  whole: boolean;
  several: boolean;
} {
  const tasks = list.items.filter((row) => row.kind === "task");
  const kept = list.items.filter((row) => row.kind !== "task");
  return {
    tasks,
    kept,
    whole: kept.length === 0 && !list.has_more,
    several: tasks.length > 1 || (tasks.length > 0 && list.has_more),
  };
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
 * first page nothing is compared, and a change in the moment between this read and the call is not caught either. It is
 * the guard only for a trash with more Tasks than `expected` may name (see `expectedTasks`); otherwise the server checks.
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

/** The most Tasks `expected` may name (`MAX_EXPECTED_ITEMS` of the server, `MAX_EXPECTED_TASKS` of the phone). */
export const MAX_EXPECTED = 1000;
/** Past the rows read, at most this many more pages are read to name every Task; a longer trash names none. */
const MAX_EXTRA_PAGES = 25;

/**
 * The Tasks emptying names in `expected`, so the server removes nothing unless the trash holds exactly these: each Task
 * the question was asked over, with the version the owner was shown. When the list holds only its first rows (the
 * question said "all tasks", "at least N") the rest of the trash is read on from the last cursor and its Tasks are
 * added as they are now: the owner said yes to all of them. A Task trashed, restored or changed among the rows shown is
 * still caught, because the shown id or version no longer matches.
 *
 * Undefined when the list cannot be named: more than `MAX_EXPECTED` Tasks, or more than `MAX_EXTRA_PAGES` pages to
 * read. Then emptying sends no `expected` and keeps reading the first page again before it removes
 * (`emptyScopeChanged`), the weaker guard.
 */
export async function expectedTasks(
  list: TrashList,
  read: (cursor: string) => Promise<TrashList>,
): Promise<ExpectedTask[] | undefined> {
  const named = new Map<string, number>();
  const add = (rows: readonly TrashItem[]) => {
    for (const row of rows)
      if (row.kind === "task" && !named.has(row.id))
        named.set(row.id, row.version);
  };
  add(list.items);
  let more = list.has_more;
  let cursor = list.next_cursor;
  for (let pages = 0; more; pages++) {
    if (!cursor || pages === MAX_EXTRA_PAGES || named.size > MAX_EXPECTED)
      return undefined;
    const page = await read(cursor);
    add(page.items);
    more = page.has_more;
    cursor = page.next_cursor;
  }
  if (named.size > MAX_EXPECTED) return undefined;
  return [...named].map(([id, version]) => ({ id, version }));
}

/**
 * What emptying sends, decided just before the call: `expected` naming the Tasks (`expectedTasks`), and the action's
 * signature for its idempotency key. A trash with more Tasks than `expected` may name sends none; then the first page is
 * read again first, as the only guard left, and `changed` holds it when its Tasks are no longer the ones the question
 * named (`emptyScopeChanged`): nothing is to be removed.
 */
export async function emptyPlan(
  list: TrashList,
  shown: readonly TrashItem[],
  read: (cursor?: string) => Promise<TrashList>,
): Promise<
  | { changed: TrashList }
  | { expected: ExpectedTask[] | undefined; signature: string }
> {
  const expected = await expectedTasks(list, read);
  if (expected === undefined) {
    const fresh = await read();
    if (emptyScopeChanged(shown, list.has_more, fresh))
      return { changed: fresh };
  }
  const named = (expected ?? shown).map((row) => `${row.id}:${row.version}`);
  return { expected, signature: `empty:${named.join(",")}` };
}
