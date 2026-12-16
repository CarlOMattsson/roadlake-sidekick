import { useContext, useRef, useState } from "react";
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

/** What the last save did: `saved` once the plan is written, a closed reason when it was not. */
export type AiPlanWrite = "idle" | "busy" | "saved" | WriteFailure;

/**
 * The owner writing a Task's plan for AI steps by hand (set_ai_plan), where there is no Claude to ask: the phone. The
 * plan is written at the Task's version, as a proposal the owner then approves; a retry of the same plan keeps its
 * key. `onSaved` gets the plan the server answered with; `onStale` runs when the Task moved on meanwhile, so it is read
 * again and the next save carries the new version.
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

  return { offered, open, status, start, stop, save, menuChoice };
}
