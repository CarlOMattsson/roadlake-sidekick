import type { ComponentProps } from "react";
import { TagField } from "../../mcp-apps/ui/tags";
import type { WorkLabels } from "../shared/labels";
import { useKeptFor } from "../shared/use-kept-for";
import type {
  WorkFrame,
  WorkTask,
  WorkTaskChanges,
  WorkTransport,
} from "../transport/transport";
import { TaskPlace } from "./task-place";
import { TaskWaiting } from "./task-waiting";

type PropOrder = {
  stepsFirst: boolean;
  waitingNow: boolean;
  placeNow: boolean;
};

/**
 * Where the Task's property rows stand. A Task with Steps is opened again to go on with them: its Steps come right
 * under the date and the done button, and the rows that mostly hold their usual values (where it belongs, the
 * priority, the wait, the tags) stand under them. A wait that runs and a priority other than normal stay up top, as
 * the things to know before going on. The order is taken when the Task is first read (useKeptFor).
 */
export function usePropOrder(task: WorkTask | undefined): PropOrder {
  return useKeptFor(task?.id, {
    stepsFirst: (task?.steps_total ?? 0) > 0,
    waitingNow: Boolean(task?.waiting_on_contact_id || task?.waiting_since),
    placeNow: (task?.priority ?? "normal") !== "normal",
  });
}

/**
 * The Task's property rows that stand `at` the top (under the date) or under the Steps, by `order`: where it belongs
 * and how it repeats, who it waits on, and its tags. Each change is one update_task.
 */
export function TaskPropRows({
  at,
  order,
  task,
  transport,
  labels,
  busy,
  projectOpenable,
  onChoose,
  onOpen,
  waitingWritable,
  tagSuggestions,
  tagsEditable,
  onTags,
}: {
  at: "top" | "under";
  order: PropOrder;
  task: WorkTask;
  transport: WorkTransport;
  labels: WorkLabels;
  busy: boolean;
  projectOpenable: boolean;
  onChoose: (changes: WorkTaskChanges) => void;
  onOpen: (frame: WorkFrame, label?: string) => void;
  waitingWritable: boolean;
  tagSuggestions: ComponentProps<typeof TagField>["suggestions"];
  tagsEditable: boolean;
  onTags: (next: string[], done: () => void) => void;
}) {
  const top = at === "top";
  const here = (upTop: boolean) => (order.stepsFirst ? upTop === top : top);
  return (
    <>
      {here(order.placeNow) ? (
        <TaskPlace
          task={task}
          transport={transport}
          labels={labels}
          busy={busy}
          projectOpenable={projectOpenable}
          onChoose={onChoose}
          onOpen={onOpen}
        />
      ) : null}
      {here(order.waitingNow) ? (
        <TaskWaiting
          task={task}
          labels={labels}
          transport={transport}
          writable={waitingWritable}
          busy={busy}
          onWrite={onChoose}
        />
      ) : null}
      {/* The tags under where the Task belongs, as on a Contact: the pills and one quiet button that edits them. */}
      {here(false) ? (
        <TagField
          tags={task.tags ?? []}
          suggestions={tagSuggestions}
          editable={tagsEditable}
          busy={busy}
          name={task.title}
          onChange={onTags}
          locale={labels.dateLocale}
        />
      ) : null}
    </>
  );
}
