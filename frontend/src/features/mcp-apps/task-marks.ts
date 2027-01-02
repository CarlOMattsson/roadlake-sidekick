/**
 * Marking Tasks in the lists, so that the owner can say "the ones I have marked" to Claude. Only a host that reports
 * the marks gives the means (the browser workspace, ADR-019); elsewhere there is no context, and the rows draw nothing.
 * A mark never changes a Task and has nothing to do with the ring that ticks it done.
 */
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  type ReactNode,
} from "react";

export type TaskMarks = {
  /** A row's own box, drawn last in its `li`. */
  box: (task: { id: string; title: string }) => ReactNode;
  /** Says which records a list holds now; `whole` when nothing is left to read. */
  list: (name: string, ids: readonly string[], whole: boolean) => void;
  /** The list is gone from the page. */
  drop: (name: string) => void;
  /** `stand` puts a list's own selection on a Task and gives its row the focus. Returns what takes it away. */
  follow: (stand: (id: string) => void) => () => void;
};

export const TaskMarksContext = createContext<TaskMarks | undefined>(undefined);

export function TaskMark({ task }: { task: { id: string; title: string } }) {
  return useContext(TaskMarksContext)?.box(task) ?? null;
}

/** Names a list whose rows have a TaskMark: a mark stays while a list holds its Task. `items`: undefined until read. */
export function useMarkable(
  name: string,
  items: readonly { id: string }[] | undefined,
  whole: boolean,
): void {
  const marks = useContext(TaskMarksContext);
  useEffect(() => {
    if (items)
      marks?.list(
        name,
        items.map(({ id }) => id),
        whole,
      );
  }, [marks, name, items, whole]);
  useEffect(() => () => marks?.drop(name), [marks, name]);
}

/** For a list with a selection of its own (j, k): it goes along with the row that was marked. */
export function useFollowMarks(stand: (id: string) => void): void {
  const marks = useContext(TaskMarksContext);
  const now = useEffectEvent(stand);
  useEffect(() => marks?.follow((id) => now(id)), [marks]);
}
