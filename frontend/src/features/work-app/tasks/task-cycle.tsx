import { useContext, useMemo, useState, type Ref } from "react";
import { RoomSurfaceContext } from "../../mcp-apps/ui/room-context";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import type { ReceiptState } from "../../mcp-apps/ui/receipt";
import { recordKey } from "../../mcp-apps/ui/split-layout";
import {
  recurringDoneText,
  type RecurringCycle,
} from "../agenda/parts/agenda-helpers";
import { statusUndo } from "../board/board-writes";
import type { DoneHandoff } from "../shared/done-handoff";
import { taskStatusLabel, type WorkLabels } from "../shared/labels";
import {
  rowReceipt,
  useUndoReceipts,
  type UndoReceipt,
} from "../shared/use-undo-receipts";
import {
  isTaskStatus,
  type TaskStatusValue,
  type WorkTask,
  type WorkTaskChanges,
} from "../transport/transport";
import type { useTaskOffers } from "./use-task-offers";
import type { TaskDone } from "./use-task-writes";

/**
 * What the last `markDone` left to undo: a recurring Task's cycle, or the status any other Task had before, with how
 * many open Steps the completion closed with it (`steps`, the count the button named before the press; absent when the
 * view did not know it). The server opens exactly those Steps again when the status is written back: a Step done
 * before the press stays done, and a Step added after it (`addedAfter`, counted in this view) stays as it is.
 */
export type DoneReceipt =
  | ({ kind: "cycle" } & RecurringCycle)
  | {
      kind: "finished";
      was: TaskStatusValue;
      steps?: number;
      addedAfter?: number;
    };

/**
 * What Ångra of the last `markDone` writes back, or nothing where the host cannot answer that write: a recurring
 * Task's earlier due date (and last completion), or the status any other Task had.
 */
export function receiptUndo(
  receipt: DoneReceipt,
  offers: ReturnType<typeof useTaskOffers>["offers"],
): WorkTaskChanges | undefined {
  if (receipt.kind === "cycle")
    return offers("update_task", { changes: { due_at: null } })
      ? {
          due_at: receipt.from,
          ...(receipt.lastCompleted !== undefined
            ? { last_completed_at: receipt.lastCompleted }
            : {}),
        }
      : undefined;
  return offers("update_task", {
    changes: { status: receipt.was },
    from_status: "completed",
  })
    ? { status: receipt.was }
    : undefined;
}

/**
 * What a Task marked done hands the board its view goes back to: the Task, and the Ångra the board offers where the
 * host can write the change back (the same check as the receipt here, see receiptUndo).
 */
export function doneHandoff(
  { task, was, receipt }: TaskDone,
  offers: ReturnType<typeof useTaskOffers>["offers"],
  t: WorkLabels,
): DoneHandoff {
  if (!receipt || !isTaskStatus(was) || !receiptUndo(receipt, offers))
    return { task };
  const before =
    receipt.kind === "cycle"
      ? { due: receipt.from, lastCompleted: receipt.lastCompleted ?? null }
      : { due: null, lastCompleted: null };
  return {
    task,
    undo: {
      ...statusUndo(t, was, task, before, true),
      ...(receipt.kind === "finished" && receipt.steps
        ? { closedSteps: receipt.steps }
        : {}),
    },
  };
}

/**
 * The receipt bar's words for the last `markDone` (designsystem §0.6): "Klar: {title}", or for a recurring Task, which the
 * server opened again for its next date, `recurringDone` ("Klar · nästa: 22 nov"). Ångra writes the earlier status, or the
 * earlier due date, through `write`; where the host cannot answer that write the bar only says what happened.
 */
export function doneBarReceipt(
  receipt: DoneReceipt,
  task: WorkTask,
  offers: ReturnType<typeof useTaskOffers>["offers"],
  t: WorkLabels,
  write: (changes: WorkTaskChanges) => void,
): UndoReceipt {
  // Steps added since the marking: Ångra is no longer about the latest action, so the bar names the marking it undoes,
  // says it shorter, and says the new Steps are not part of what Ångra puts back.
  const after = receipt.kind === "finished" ? (receipt.addedAfter ?? 0) : 0;
  const marked =
    receipt.kind === "cycle"
      ? recurringDoneText(t, task.due_at, new Date())
      : receipt.steps
        ? after > 0
          ? t.doneWithStepsShort(receipt.steps)
          : t.doneWithSteps(receipt.steps)
        : rowReceipt(taskStatusLabel(t, "completed"), task.title);
  const message = after > 0 ? `${marked} ${t.stepsAddedAfter(after)}` : marked;
  const changes = receiptUndo(receipt, offers);
  return {
    message,
    ...(changes
      ? {
          undo: {
            label: after > 0 ? t.undoDoneMarking : t.agendaUndo,
            onUndo: () => write(changes),
            record: recordKey({ room: "work", view: "task", id: task.id }),
          },
        }
      : {}),
  };
}

/**
 * How many Steps this view added to the Task while the receipt of its last `markDone` (`done`) is shown, and the call
 * that counts one more. A new `markDone`, or its end, starts the count over.
 */
function useStepsAddedAfter(
  done: DoneReceipt | undefined,
): [number, () => void] {
  const [added, setAdded] = useState<{ after?: DoneReceipt; count: number }>({
    count: 0,
  });
  const count = done && added.after === done ? added.count : 0;
  function stepAdded() {
    if (done?.kind !== "finished") return;
    setAdded((now) => ({
      after: done,
      count: (now.after === done ? now.count : 0) + 1,
    }));
  }
  return [count, stepAdded];
}

/**
 * Puts the last `markDone` in the view's receipt bar (doneBarReceipt) while it can be undone: the control stays as it is,
 * showing its new state, and the receipt ends with the bar's time (`onEnd`) or when a new write ends it (`done` goes).
 * Returns the call the Steps list makes when it added a Step: the receipt then shows again, now saying that Ångra
 * leaves that Step as it is (the server opens only the Steps the marking closed).
 */
export function useDoneReceipt({
  done,
  task,
  offers,
  labels: t,
  bar,
  write,
  onEnd,
}: {
  done: DoneReceipt | undefined;
  task: WorkTask | undefined;
  offers: ReturnType<typeof useTaskOffers>["offers"];
  labels: WorkLabels;
  bar: ReceiptState;
  /** Writes what Ångra puts back. */
  write: (changes: WorkTaskChanges) => void;
  onEnd: () => void;
}): () => void {
  const [addedAfter, stepAdded] = useStepsAddedAfter(done);
  const undos = useMemo((): Record<string, DoneReceipt> => {
    if (!done) return {};
    return {
      done:
        done.kind === "finished" && addedAfter > 0
          ? { ...done, addedAfter }
          : done,
    };
  }, [done, addedAfter]);
  useUndoReceipts({
    undos,
    receipt: bar,
    describe: (_key, entry) =>
      task ? doneBarReceipt(entry, task, offers, t, write) : undefined,
    onEnd,
  });
  return stepAdded;
}

/**
 * How many open Steps completing the Task completes with it, and the setter the Steps list reports its count to
 * (undefined until it is read): the list's count, else the Task's own (get_task), else none known. None once it is done.
 */
export function useOpenSteps(
  task: WorkTask | undefined,
): [number, (count: number | undefined) => void] {
  const [listed, setListed] = useState<number>();
  const own =
    task?.steps_total !== undefined
      ? Math.max(0, task.steps_total - (task.steps_done ?? 0))
      : 0;
  return [task?.status === "completed" ? 0 : (listed ?? own), setListed];
}

/**
 * How the Task's done control is drawn: beside its list in a wide frame (a detail or drawer pane) the list's ring before
 * the title, else "Markera klar" (desktop spec 3.1).
 */
export function useDoneForm(): "button" | "ring" {
  const { pane } = useContext(RoomSurfaceContext);
  return pane === "detail" || pane === "drawer" ? "ring" : "button";
}

/**
 * The Task's `markDone` slot, last in the control row: the screen's one primary, compact ink; on a done Task
 * `reopenTask` as a secondary, which sets it back to `todo`. It shows its new state at once after `markDone` and moves
 * nothing; the change is confirmed, with Ångra, in the receipt bar (see doneBarReceipt). `buttonRef` lets the frame keep
 * focus on it after the write.
 */
export function TaskDoneControl({
  task,
  labels: t,
  disabled,
  onChoose,
  buttonRef,
  form = "button",
  openSteps = 0,
}: {
  task: WorkTask;
  labels: WorkLabels;
  disabled: boolean;
  /**
   * How many open Steps the press also completes (the server completes them with the Task): named on the control before
   * the press, "Markera uppgiften och 2 steg som klara", so the consequence is not first found further down the page.
   */
  openSteps?: number;
  onChoose: (status: TaskStatusValue) => void;
  buttonRef?: Ref<HTMLButtonElement>;
  /**
   * `ring`: the list's ring before the title (a detail beside its list in a wide frame, desktop spec 3.1), the same
   * press as the button, named by its action. `button` (default): "Markera klar" as the screen's one primary.
   */
  form?: "button" | "ring";
}) {
  const finished = task.status === "completed";
  const doneWord = openSteps > 0 ? t.markDoneWithSteps(openSteps) : t.markDone;
  if (form === "ring")
    return (
      <button
        ref={buttonRef}
        type="button"
        className="work-agenda-glyph work-task-ring"
        aria-label={finished ? t.reopenTask : doneWord}
        disabled={disabled}
        onClick={() => onChoose(finished ? "todo" : "completed")}
      >
        <StatusGlyph kind="task" status={task.status} />
      </button>
    );
  return (
    <button
      ref={buttonRef}
      type="button"
      className={
        finished
          ? "sk-btn--secondary sk-btn--compact work-task-done"
          : "sk-btn--primary sk-btn--compact work-task-done"
      }
      disabled={disabled}
      onClick={() => onChoose(finished ? "todo" : "completed")}
    >
      {finished ? t.reopenTask : doneWord}
    </button>
  );
}
