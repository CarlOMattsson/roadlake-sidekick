import { useCallback, useState } from "react";
import type { WorkStep, WorkTask } from "../transport/transport";

/** What the Task's Step list holds, as TaskSteps tells it. */
export type TaskStepList = {
  steps: readonly WorkStep[];
  /** How many of them are open; undefined while it is not known (not read, or more Steps than the list holds). */
  open: number | undefined;
  /** The list is being read again: what it holds may be old. */
  reading: boolean;
};

/** A write the server refused because the Task had changed: what the owner saw, and what stands now. */
export type TaskChanged = {
  /** The refused write was the editor's save, whose text is still in the form. */
  editing: boolean;
  was: { task: WorkTask; steps: readonly WorkStep[] };
  /** The Task as it was read after the refusal. */
  task?: WorkTask;
  /** The Steps as they were read after it; frozen then, so the owner's own ticks are not told as changes. */
  steps?: readonly WorkStep[];
};

/**
 * What a refused write leaves behind until the Task is written again or left: the Task and its Steps as the owner saw
 * them, and as they were read after the refusal. `settling` while that read has not brought the Steps yet: the Task
 * must not be marked done on the list from before. `shown` is the change once both are read, for the version it is about.
 */
export function useTaskChanged(task: WorkTask | undefined) {
  const [list, setList] = useState<TaskStepList>();
  const [changed, setChanged] = useState<TaskChanged>();

  /** The Step list was read, written or left (undefined: no list is drawn). */
  const stepsTold = useCallback((next: TaskStepList | undefined) => {
    setList(next);
    if (!next?.reading)
      setChanged((held) =>
        held && !held.steps
          ? { ...held, steps: next?.steps ?? held.was.steps }
          : held,
      );
  }, []);
  /** A write was refused: what is on screen is what the owner acted on. */
  function refused(editing: boolean) {
    if (!task) return;
    setChanged({
      editing,
      was: { task, steps: list?.steps ?? [] },
      // No list is drawn: there are no Steps to wait for or to compare.
      ...(list ? {} : { steps: [] }),
    });
    setList((now) => now && { ...now, reading: true });
  }
  /** The Task as it was read again after the refusal. */
  function readAgain(next: WorkTask) {
    setChanged((held) => (held && !held.task ? { ...held, task: next } : held));
  }

  const settling = Boolean(changed && !changed.steps);
  return {
    openSteps: list?.open,
    stepsTold,
    refused,
    readAgain,
    forget: () => setChanged(undefined),
    settling,
    shown:
      changed?.task && changed.steps && changed.task.version === task?.version
        ? { ...changed, task: changed.task, steps: changed.steps }
        : undefined,
  };
}
