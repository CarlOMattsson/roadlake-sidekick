import { useCallback, useEffect, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import {
  isGone,
  isStale,
  type CommunicationsTransport,
  type ItemChangeRow,
  type ItemChanges,
  type ItemRead,
  type ItemRow,
} from "./transport";

export type OpenItem = {
  phase: "reading" | "ready" | "failed" | "gone";
  read: ItemRead | undefined;
  cause?: unknown;
  /** Reads the matter again in place (a poll said it changed, Try again). */
  reload: () => void;
  /**
   * Changes the open matter at the version read. Resolves "saved", "stale" (someone else changed it: it is read again
   * and the caller says so) or "failed".
   */
  write: (
    changes: ItemChanges,
    clear?: ItemChangeRow["clear"],
  ) => Promise<"saved" | "stale" | "failed">;
};

/**
 * The matter that is open: its note, links, versions and drafts with their text (get_communication_item). It is read
 * when it opens and again on `reload`; an answer for a matter no longer open is dropped. A write answers with the row,
 * which goes to `onRows` (the queue) and into the matter held here, so the next write names the new version.
 */
export function useOpenItem(
  api: CommunicationsTransport,
  id: string,
  onRows: (rows: readonly ItemRow[]) => void,
): OpenItem {
  const [state, setState] = useState<{
    id?: string;
    phase: OpenItem["phase"];
    read?: ItemRead;
    cause?: unknown;
  }>({ id, phase: "reading" });
  const asked = useRef(0);
  const pending = useRef<PendingKey | undefined>(undefined);
  const apiRef = useRef(api);
  useEffect(() => {
    apiRef.current = api;
  });

  const fetch = useCallback((target: string, keep: boolean) => {
    const ticket = ++asked.current;
    apiRef.current.item(target).then(
      (read) => {
        if (ticket !== asked.current) return;
        setState({ id: target, phase: "ready", read });
      },
      (cause: unknown) => {
        if (ticket !== asked.current) return;
        setState((prev) =>
          isGone(cause)
            ? { id: target, phase: "gone" }
            : keep && prev.read
              ? prev
              : { id: target, phase: "failed", cause },
        );
      },
    );
  }, []);

  // The matter is read when it opens. The caller mounts this once per matter, so `id` does not change.
  useEffect(() => {
    fetch(id, true);
  }, [id, fetch]);

  const reload = useCallback(() => fetch(id, true), [fetch, id]);

  const readRef = useRef(state.read);
  useEffect(() => {
    readRef.current = state.read;
  });
  const write = useCallback(
    async (changes: ItemChanges, clear?: ItemChangeRow["clear"]) => {
      const held = readRef.current?.item;
      if (!held) return "failed" as const;
      const row: ItemChangeRow = {
        item_id: held.id,
        expected_version: held.version,
        changes,
        ...(clear && clear.length > 0 ? { clear } : {}),
      };
      pending.current = keyFor(pending.current, JSON.stringify(row));
      try {
        const saved = await apiRef.current.saveItems(
          [row],
          pending.current.key,
        );
        pending.current = undefined;
        const rows = saved.items.map((one) => one.item);
        onRows(rows);
        const fresh = rows.find((one) => one.id === held.id);
        if (fresh)
          setState((prev) =>
            prev.read && prev.read.item.id === fresh.id
              ? {
                  ...prev,
                  read: {
                    ...prev.read,
                    item: {
                      ...prev.read.item,
                      ...fresh,
                      note:
                        changes.note ??
                        (clear?.includes("note") ? null : prev.read.item.note),
                    },
                  },
                }
              : prev,
          );
        return "saved" as const;
      } catch (error) {
        if (isStale(error)) {
          pending.current = undefined;
          reload();
          return "stale" as const;
        }
        return "failed" as const;
      }
    },
    [onRows, reload],
  );

  return {
    phase: state.phase,
    read: state.read,
    cause: state.cause,
    reload,
    write,
  };
}
