import type { RoomTransport } from "../../mcp-apps/room-types";
import type { StepMoves } from "../../mcp-apps/step-moves";
import { toolOffered } from "../../mcp-apps/tool-support";
import type { ToolResults } from "@/lib/mcp/tool-results.generated";
import type { StartHome, WaitingAgendaItem } from "./model";
import type { DayPace, MatterRead } from "./next-step-model";

/**
 * What update_task answers: the Task as the server holds it now, and the Steps the write closed with it. A host that
 * sends no lists (the phone's routes, an older server) leaves them out.
 */
export type TaskReply = Omit<
  ToolResults["update_task"],
  "steps_closed" | "steps_reopened"
> &
  StepMoves;

/** What reschedule_tasks answers: the moved Tasks with their new versions (an undo writes against them). */
export type MoveReply = Pick<ToolResults["reschedule_tasks"], "tasks">;

/**
 * The home view's reads and writes, each an existing tool called through the room's transport (the host's
 * tools/call): no credential and no request of the app's own. `offered` is false where the host cannot answer
 * get_start, and the room then opens on the suggestion inbox as before. Skipping a ready conversation is offered only
 * where the host has skip_ready_conversation. Ticking a Task of today done is update_task with the status "completed"
 * against the row's version, as the Agenda's ring writes it; `reopen` (Ångra) is offered only where the host also
 * writes a done Task back to "todo". `matter` reads one Communications matter with its drafts (get_communication_item),
 * for the draft a "Nästa steg" card opens to read; it is offered only where the host answers that tool, and it writes
 * nothing. `reschedule` moves one Task to a day (reschedule_tasks with one item), for the proposals of a calmer day and
 * their Ångra. `waiting` reads the rest of "Väntar på andra" when the owner asks for it, and also writes nothing.
 */
export type HomeTransport = {
  offered: boolean;
  read: () => Promise<StartHome>;
  skip?: (id: string, undo: boolean, key: string) => Promise<unknown>;
  complete?: (
    id: string,
    version: number,
    key: string,
    openSteps?: number | null,
  ) => Promise<TaskReply>;
  reopen?: (id: string, version: number, key: string) => Promise<unknown>;
  /** Moves one Task to `day` (YYYY-MM-DD) against its version. */
  reschedule?: (
    id: string,
    version: number,
    day: string,
    key: string,
  ) => Promise<MoveReply>;
  matter?: (id: string) => Promise<MatterRead>;
  /** Chooses today's pace (set_day_pace); offered only where the host answers that tool. */
  setPace?: (pace: DayPace, key: string) => Promise<unknown>;
  /** The waiting Tasks beyond the rows get_start sends: get_work_agenda's waiting view, one page. */
  waiting?: () => Promise<{ items: WaitingAgendaItem[] }>;
};

/** How many waiting Tasks one read of the rest lists; more than this is rare, and the Agenda has them all. */
const WAITING_PAGE = 25;

const statusChange = (
  id: string,
  version: number,
  key: string,
  status: "completed" | "todo",
) => ({
  task_id: id,
  version,
  idempotency_key: key,
  changes: { status },
});

export function createHomeTransport(transport: RoomTransport): HomeTransport {
  const { call } = transport;
  return {
    offered: toolOffered(transport, "get_start"),
    read: () => call<StartHome>("get_start", {}),
    ...(toolOffered(transport, "skip_ready_conversation")
      ? {
          skip: (id: string, undo: boolean, key: string) =>
            call("skip_ready_conversation", {
              conversation_id: id,
              idempotency_key: key,
              ...(undo ? { undo: true } : {}),
            }),
        }
      : {}),
    ...(toolOffered(transport, "update_task", {
      changes: { status: "completed" },
    })
      ? {
          complete: (
            id: string,
            version: number,
            key: string,
            openSteps?: number | null,
          ) =>
            call<TaskReply>("update_task", {
              ...statusChange(id, version, key, "completed"),
              open_steps: openSteps,
            }),
        }
      : {}),
    ...(toolOffered(transport, "update_task", {
      changes: { status: "todo" },
      from_status: "completed",
    })
      ? {
          reopen: (id: string, version: number, key: string) =>
            call("update_task", statusChange(id, version, key, "todo")),
        }
      : {}),
    ...(toolOffered(transport, "reschedule_tasks")
      ? {
          reschedule: (id: string, version: number, day: string, key: string) =>
            call<MoveReply>("reschedule_tasks", {
              items: [{ task_id: id, expected_version: version, when: day }],
              idempotency_key: key,
            }),
        }
      : {}),
    ...(toolOffered(transport, "get_work_agenda")
      ? {
          waiting: () =>
            call<{ items: WaitingAgendaItem[] }>("get_work_agenda", {
              kind: "task",
              waiting: "waiting",
              limit: WAITING_PAGE,
              cursor: null,
            }),
        }
      : {}),
    // Offered wherever the transport names the tool. Neither Claude nor the phone tells the app which scopes the
    // connection holds, so without the write scope the row stands and a tap answers with the failure receipt.
    ...(toolOffered(transport, "set_day_pace")
      ? {
          setPace: (pace: DayPace, key: string) =>
            call("set_day_pace", { pace, idempotency_key: key }),
        }
      : {}),
    ...(toolOffered(transport, "get_communication_item")
      ? {
          matter: (id: string) =>
            call<MatterRead>("get_communication_item", { item_id: id }),
        }
      : {}),
  };
}
