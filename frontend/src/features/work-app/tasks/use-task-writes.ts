import { useCallback, useRef, useState } from "react";
import type { ReceiptState } from "../../mcp-apps/ui/receipt";
import { isRecurringCycle } from "../agenda/parts/agenda-helpers";
import type { WorkLabels } from "../shared/labels";
import {
  isTaskStatus,
  type TaskStatusValue,
  type WorkTask,
  type WorkTaskChanges,
  type WorkTaskUpdate,
  type WorkTransport,
} from "../transport/transport";
import { seenSteps, stepsClosedBy } from "../../mcp-apps/step-moves";
import { detailDate } from "../view/parts/detail-date";
import type { DetailFrame } from "../view/parts/use-detail-frame";
import type { DoneReceipt } from "./task-cycle";

/** A `markDone` that succeeded: the Task as the answer left it, the status it had, and what its Ångra writes back. */
export type TaskDone = {
  task: WorkTask;
  was: string;
  receipt: DoneReceipt | undefined;
};

/**
 * The Task as an update_task answer left it, with what only get_task carries (the Project's name) kept from the Task the
 * view held: the write did not change it, unless it moved the Task to another Project.
 */
function withCarried(held: WorkTask | undefined, next: WorkTask): WorkTask {
  if (!held || next.project_id !== held.project_id) return next;
  return { ...next, project_title: next.project_title ?? held.project_title };
}

/**
 * What the receipt bar says after a stored change: "Sparat", and for a change of the due date or clock time which date
 * the chip now shows ("Sparat: fre 20 nov kl 14:30"). The record the answer left decides, not what was asked for.
 */
function savedMessage(
  t: WorkLabels,
  changes: WorkTaskChanges,
  next: WorkTask,
): string {
  return "due_at" in changes && next.due_at
    ? `${t.saved}: ${detailDate(next.due_at, t)}`
    : t.saved;
}

/** Which write a failure line names. */
export type TaskWriteKind = "trash" | "save" | "done";

/**
 * Every write of the open Task frame: the quick status and date choices, the editor's save, the tag set, the move
 * to the trash and its restore. The Task itself stays with the frame (`task`, `setTask`); this keeps what the
 * writes leave behind: the receipt of the last "done", the trash record's version, and the retry of a failed write.
 * The same action keeps its key, so the server replays a retry.
 */
export function useTaskWrites({
  frame,
  transport,
  labels: t,
  bar,
  id,
  task,
  setTask,
  refreshTags,
  onStepsChanged,
  onSaved,
  onTrashStart,
  onDone,
  onDoneWritten,
  openSteps = 0,
}: {
  frame: DetailFrame;
  transport: WorkTransport;
  labels: WorkLabels;
  /** The view's receipt bar: every stored change is confirmed there ("Sparat"), never as a line in the content. */
  bar: ReceiptState;
  id: string;
  task: WorkTask | undefined;
  setTask: (task: WorkTask | undefined) => void;
  refreshTags: () => void;
  /** Runs after a write that changed the Task's Steps too (a status change reaches them on the server). */
  onStepsChanged: () => void;
  onSaved: () => void;
  /** Runs when the Task is about to be moved to the trash (the frame closes its ⋯ panel). */
  onTrashStart: () => void;
  /**
   * Given where the view goes back once the Task is done: a `markDone` that succeeded hands it the Task, the status it
   * had and the receipt, and no receipt is shown here (the view is left).
   */
  onDone?: (done: TaskDone) => void;
  /**
   * Runs after a `markDone` or its Ångra is stored, in place of the focus going to the title: the frame puts focus back
   * on the done control once it is drawn with its new state.
   */
  onDoneWritten: () => void;
  /**
   * How many open Steps the Task has now: a completion closes them with the Task, so the receipt of a `markDone` names
   * the count the done control showed at the press.
   */
  openSteps?: number;
}) {
  // What the last `markDone` left to undo: the line under the button and the earlier value its Ångra puts back.
  const [receipt, setReceipt] = useState<DoneReceipt>();
  const endReceipt = useCallback(() => setReceipt(undefined), []);
  // Set once the Task has moved to the trash: the trash record's version, which the restore needs.
  const [trashed, setTrashed] = useState<{ version: number }>();
  // Runs the last failed trash, restore, quick change or tag change again.
  const retryWrite = useRef<(() => void) | undefined>(undefined);
  const [writeWhat, setWriteWhat] = useState<TaskWriteKind>("trash");
  const { heading } = frame;

  /**
   * Reads the Task again after a write that put it in a Project: the answer does not carry the Project's name. It shows
   * unless a newer read or write owns the record by then; a failed read keeps what the answer showed.
   */
  function readTaskAgain() {
    const read = frame.takeTicket();
    transport
      .getTask(id)
      .then((result) => {
        if (frame.isLatest(read)) setTask(result.task);
      })
      .catch(() => undefined);
  }
  /**
   * Writes only the changed fields against the version the view holds; the key follows the action. Every write ends
   * the receipt of an earlier one; `then` sees the reply once it is shown. `receipt`: the reply is confirmed by the
   * done control and its own receipt ("Klar", with Ångra), so no plain "Sparat" is shown for it.
   */
  function saveTask(
    changes: WorkTaskChanges,
    then?: (next: WorkTask, answer: WorkTaskUpdate) => void,
    receipt = false,
  ) {
    if (!task || frame.flight.isRunning()) return;
    if (Object.keys(changes).length === 0) {
      frame.stopEdit();
      return;
    }
    setReceipt(undefined);
    retryWrite.current = () => saveTask(changes, then, receipt);
    setWriteWhat(receipt && changes.status === "completed" ? "done" : "save");
    frame.sendWrite(
      JSON.stringify([task.id, task.version, changes]),
      "save",
      (key) =>
        transport.updateTask(
          task.id,
          task.version,
          changes,
          key,
          ...seenSteps(changes.status, openSteps),
        ),
      (result) => {
        retryWrite.current = undefined;
        setTask(withCarried(task, result.task));
        if (changes.status !== undefined) onStepsChanged();
        if (changes.project_id) readTaskAgain();
        then?.(result.task, result);
        frame.setEditing(false);
        onSaved();
        if (receipt) onDoneWritten();
        else {
          bar.show({ message: savedMessage(t, changes, result.task) });
          heading.current?.focus();
        }
      },
      receipt,
    );
  }
  /**
   * Writes the Task's whole tag set (update_task changes.tags) in place: the focus stays in the tag field, and `done`
   * runs once it is stored. A failure keeps the typed tag and offers Försök igen.
   */
  function setTags(next: string[], done: () => void) {
    if (!task || frame.flight.isRunning()) return;
    retryWrite.current = () => setTags(next, done);
    setWriteWhat("save");
    setReceipt(undefined);
    frame.sendWrite(
      JSON.stringify(["tags", task.id, task.version, next]),
      "write",
      (key) => transport.updateTask(task.id, task.version, { tags: next }, key),
      (result) => {
        retryWrite.current = undefined;
        setTask(withCarried(task, result.task));
        onSaved();
        refreshTags();
        bar.show({ message: t.saved });
        done();
      },
    );
  }
  /** Moves the Task to the trash at the version the view holds; no question first, since Ångra undoes it. */
  function trashTask() {
    if (!task || frame.flight.isRunning()) return;
    onTrashStart();
    retryWrite.current = trashTask;
    setWriteWhat("trash");
    frame.sendWrite(
      JSON.stringify(["trash", task.id, task.version]),
      "write",
      (key) => transport.trashTask(task.id, task.version, key),
      (result) => {
        retryWrite.current = undefined;
        setTrashed({ version: result.version });
        onSaved();
        heading.current?.focus();
      },
    );
  }
  /** Takes the Task out of the trash and reads it again, so the view holds the version the restore left. */
  function restoreTask() {
    if (!trashed || frame.flight.isRunning()) return;
    retryWrite.current = restoreTask;
    setWriteWhat("trash");
    frame.sendWrite(
      JSON.stringify(["restore", id, trashed.version]),
      "write",
      (key) =>
        transport
          .restoreTask(id, trashed.version, key)
          .then(() => transport.getTask(id)),
      (result) => {
        retryWrite.current = undefined;
        setTask(result.task);
        setTrashed(undefined);
        onSaved();
        bar.show({ message: t.saved });
        heading.current?.focus();
      },
    );
  }
  /** The Ångra of a `markDone`: the status and the button go back in place, with no "Sparat" beside them. */
  function undoDone(changes: WorkTaskChanges) {
    saveTask(changes, undefined, true);
  }
  /** A quick status choice writes through saveTask, the same path as Spara. Off while the editor is open. */
  function chooseStatus(status: TaskStatusValue) {
    if (!task || task.status === status) return;
    // Done on a recurring Task: the reply is the Task open again with its next date (see isRecurringCycle).
    const before = task.due_at ?? null;
    const lastCompleted = task.last_completed_at ?? null;
    const was = task.status;
    saveTask(
      { status },
      (next, answer) => {
        if (status !== "completed") return;
        // The Steps the server closed with the Task, by the answer's list; the count at the press where it lists none.
        const steps = stepsClosedBy(answer, openSteps);
        const done: DoneReceipt | undefined = isRecurringCycle(next, before)
          ? { kind: "cycle", from: before, lastCompleted }
          : isTaskStatus(was)
            ? { kind: "finished", was, ...(steps ? { steps } : {}) }
            : undefined;
        if (onDone) onDone({ task: next, was, receipt: done });
        else if (done) setReceipt(done);
      },
      status === "completed",
    );
  }

  return {
    receipt,
    endReceipt,
    trashed,
    writeWhat,
    retryLast: () => retryWrite.current?.(),
    saveTask,
    setTags,
    trashTask,
    restoreTask,
    undoDone,
    chooseStatus,
  };
}
