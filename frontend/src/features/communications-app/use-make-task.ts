import { useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import {
  isStale,
  type CommunicationsTransport,
  type ItemDetail,
  type MadeTask,
} from "./transport";

/**
 * Makes a Task of the matter in Work (create_task, with its project and contact) and links it. The new Task is kept, so
 * a link that failed is tried again without making a second Task.
 */
export function useMakeTask(
  item: ItemDetail | undefined,
  createTask: CommunicationsTransport["createTask"],
  link: (task: MadeTask, name: string) => Promise<"saved" | "stale" | "failed">,
) {
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<PendingKey | undefined>(undefined);
  const made = useRef<{ signature: string; task: MadeTask } | undefined>(
    undefined,
  );
  async function make(title: string) {
    if (!createTask || !item) return;
    const task = {
      title,
      projectId: item.project_id,
      contactId: item.contact_id,
    };
    const signature = JSON.stringify([item.id, task]);
    setCreating(true);
    setFailed(false);
    try {
      if (made.current?.signature !== signature) {
        pending.current = keyFor(pending.current, signature);
        const answer = await createTask(task, pending.current.key);
        made.current = { signature, task: answer };
        pending.current = undefined;
      }
      const result = await link(made.current.task, title);
      if (result === "saved") made.current = undefined;
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setCreating(false);
    }
  }
  return { make, creating, failed };
}

/**
 * Ångra of a Task just made: it goes to the trash, as Work's own delete, and only then the link. The other way round a
 * Task that could not be moved would be left in Work with nothing here that says so, and the next press make another.
 * `kept` says that it is still there, with the way to try again unless Work has changed it meanwhile. Undefined where the host cannot.
 */
export function undoOfMade(
  made: MadeTask,
  trashTask: CommunicationsTransport["trashTask"],
  on: {
    unlink: () => Promise<unknown>;
    busy: (busy: boolean) => void;
    kept: (again: (() => Promise<void>) | undefined) => void;
  },
): (() => Promise<void>) | undefined {
  if (!trashTask) return undefined;
  const { key } = keyFor(undefined, made.id);
  const undo = async () => {
    on.busy(true);
    try {
      await trashTask(made, key);
    } catch (error) {
      on.kept(isStale(error) ? undefined : undo);
      return;
    } finally {
      on.busy(false);
    }
    await on.unlink();
  };
  return undo;
}
