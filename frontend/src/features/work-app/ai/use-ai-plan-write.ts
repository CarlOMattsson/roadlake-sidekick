import { useCallback, useContext, useRef, useState } from "react";
import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { useToolSupport } from "../../mcp-apps/tool-support";
import type { MenuChoice } from "../../mcp-apps/ui/detail-menu";
import { RoomMessageContext } from "../../mcp-apps/ui/room-context";
import { useMounted } from "../../mcp-apps/ui/use-mounted";
import { useSingleFlight } from "../shared/use-single-flight";
import {
  writeFailure,
  type WorkAiPlan,
  type WorkAiPlanItem,
  type WorkTask,
  type WorkTransport,
  type WriteFailure,
} from "../transport/transport";
import { keepPlanDraft, usePlanDraft, type PlanDraft } from "./plan-draft";

/** What the last save did: `saved` once the plan is written, a closed reason when it was not. */
export type AiPlanWrite = "idle" | "busy" | "saved" | WriteFailure;

/**
 * The owner writing a Task's plan for AI steps by hand (set_ai_plan), where there is no Claude to ask: the phone. The
 * plan is written at the Task's version, as a proposal the owner then approves; a retry of the same plan keeps its
 * key. `onSaved` gets the plan the server answered with; `onStale` runs when the Task moved on meanwhile, so it is read
 * again and the next save carries the new version. A form left with changes (a room change, Back, a reload of the
 * frame) stays as the Task's `draft` (plan-draft.ts) until it is saved or discarded; it is kept here, never sent.
 */
export function useAiPlanWrite(
  transport: WorkTransport,
  task: WorkTask | undefined,
  onSaved: (plan: WorkAiPlan) => void,
  onStale: () => void,
) {
  // Only where there is no Claude to ask: a host that can send a message has the owner ask Claude to plan.
  const send = useContext(RoomMessageContext);
  const offered = useToolSupport(transport)("set_ai_plan") && !send;
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AiPlanWrite>("idle");
  const pending = useRef<PendingKey | undefined>(undefined);
  const mounted = useMounted();
  const flight = useSingleFlight();
  const taskId = task?.id;
  const draft = usePlanDraft(offered ? taskId : undefined);
  /** The form's changes kept as the Task's draft, or dropped (`undefined`). */
  const keepDraft = useCallback(
    (next: PlanDraft | undefined) => {
      if (taskId) keepPlanDraft(taskId, next);
    },
    [taskId],
  );

  function start() {
    setStatus("idle");
    setOpen(true);
  }
  function stop() {
    setOpen(false);
    setStatus("idle");
  }
  function save(steps: WorkAiPlanItem[]) {
    if (!task || !flight.enter()) return;
    const claimed = keyFor(
      pending.current,
      JSON.stringify([task.id, task.version, steps]),
    );
    pending.current = claimed;
    setStatus("busy");
    transport
      .setAiPlan(task.id, task.version, steps, claimed.key)
      .then(
        (result) => {
          pending.current = undefined;
          keepPlanDraft(task.id, undefined);
          if (!mounted.current) return;
          setOpen(false);
          setStatus("saved");
          onSaved(result.plan);
        },
        (error: unknown) => {
          if (!mounted.current) return;
          const kind = writeFailure(error);
          setStatus(kind);
          if (kind === "conflict") {
            pending.current = undefined;
            onStale();
          }
        },
      )
      .finally(() => flight.leave());
  }

  /**
   * The ⋯ entry that opens the form on a Task not yet marked, where the mark cannot be set (`markUnavailable`):
   * writing the plan is what marks it.
   */
  function menuChoice(
    markUnavailable: boolean,
    label: string,
    close: () => void,
  ): MenuChoice | undefined {
    if (!markUnavailable || !offered || task?.ai_possible) return undefined;
    return {
      label,
      onChoose: () => {
        close();
        start();
      },
    };
  }

  return {
    offered,
    open,
    status,
    start,
    stop,
    save,
    menuChoice,
    /** The form the owner left with changes, to take up again; only where the form is offered. */
    draft,
    keepDraft,
  };
}
