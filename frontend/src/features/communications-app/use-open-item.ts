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
import { momentNow, serverClock, type ServerClock } from "./server-clock";
import {
  useSourceText,
  withoutSourceText,
  type SourceText,
} from "./use-source-text";

/** What is known of the time the owner was away: it is being read, or it could not be read. */
export type News = "fetching" | "unknown";

export type OpenItem = {
  phase: "reading" | "ready" | "failed" | "gone";
  /** The matter as read, without its source text: that is only in `sourceText`. */
  read: ItemRead | undefined;
  /** The temporary source text; it leaves the view when its time comes (use-source-text.ts). */
  sourceText: SourceText;
  /**
   * Lets go of the source text at once (the matter went to the trash). A read on its way may carry the text as it was:
   * its answer is not used, and the matter is read again in its place.
   */
  dropSourceText: () => void;
  /** Lets go of it through `erase`, the same way; rejects when `erase` does, and the matter is then read again. */
  eraseSourceText: (erase: () => Promise<void>) => Promise<void>;
  /** The server's time as the latest read told it: what the owner's approval is counted from (server-clock.ts). */
  clock: ServerClock | undefined;
  /** The last try to read the matter again failed: what is shown may be older than what the server holds. */
  behind: boolean;
  /** The owner came back to the matter (see `refresh`) and what happened meanwhile is not known yet. */
  news: News | undefined;
  cause?: unknown;
  /** Reads the matter again in place (a poll said it changed, Try again). */
  reload: () => void;
  /** The same when the owner comes back to the app: until the answer, what is shown is said as what may be past. */
  refresh: () => void;
  /**
   * A write of the owner's was saved: a read still on its way may be from before it and would put back what was there,
   * so it is asked again.
   */
  overtake: () => void;
  /**
   * Changes the open matter at the version read. Resolves "saved", "stale" (someone else changed it: it is read again
   * and the caller says so) or "failed". `since` names an earlier version the change was made on.
   */
  write: (
    changes: ItemChanges,
    clear?: ItemChangeRow["clear"],
    since?: number,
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
    clock?: ServerClock;
    behind?: boolean;
    news?: News;
    cause?: unknown;
  }>({ id, phase: "reading" });
  const asked = useRef(0);
  const reading = useRef(false);
  const pending = useRef<PendingKey | undefined>(undefined);
  const apiRef = useRef(api);
  useEffect(() => {
    apiRef.current = api;
  });

  const { text: sourceText, take, drop } = useSourceText();

  const fetch = useCallback(
    (target: string, keep: boolean) => {
      const ticket = ++asked.current;
      const sent = momentNow();
      reading.current = true;
      apiRef.current.item(target).then(
        (read) => {
          if (ticket !== asked.current) return;
          reading.current = false;
          take(read, sent);
          setState({
            id: target,
            phase: "ready",
            read: withoutSourceText(read),
            clock: serverClock(read.server_now, sent),
          });
        },
        (cause: unknown) => {
          if (ticket !== asked.current) return;
          reading.current = false;
          if (isGone(cause)) drop();
          setState((prev) =>
            isGone(cause)
              ? { id: target, phase: "gone", clock: prev.clock }
              : keep && prev.read
                ? {
                    ...prev,
                    behind: true,
                    news: prev.news && "unknown",
                  }
                : { id: target, phase: "failed", cause },
          );
        },
      );
    },
    [drop, take],
  );

  // The matter is read when it opens. The caller mounts this once per matter, so `id` does not change.
  useEffect(() => {
    fetch(id, true);
  }, [id, fetch]);

  const reload = useCallback(() => fetch(id, true), [fetch, id]);
  const refresh = useCallback(() => {
    setState((prev) => (prev.read ? { ...prev, news: "fetching" } : prev));
    reload();
  }, [reload]);

  /** Makes the read on its way count for nothing; whether there was one. */
  const stopReading = useCallback(() => {
    const was = reading.current;
    asked.current += 1;
    reading.current = false;
    return was;
  }, []);
  const overtake = useCallback(() => {
    if (stopReading()) reload();
  }, [reload, stopReading]);
  const dropSourceText = useCallback(() => {
    drop();
    overtake();
  }, [drop, overtake]);
  const eraseSourceText = useCallback(
    async (erase: () => Promise<void>) => {
      const stopped = stopReading();
      try {
        await erase();
      } catch (error) {
        // The answer may be all that was lost: the server says whether the text is still there.
        reload();
        throw error;
      }
      drop();
      // A read that began while the erasure was out is as old as one from before it.
      if (stopReading() || stopped) reload();
    },
    [drop, reload, stopReading],
  );

  const readRef = useRef(state.read);
  useEffect(() => {
    readRef.current = state.read;
  });
  const write = useCallback(
    async (
      changes: ItemChanges,
      clear?: ItemChangeRow["clear"],
      since?: number,
    ) => {
      const held = readRef.current?.item;
      if (!held) return "failed" as const;
      const row: ItemChangeRow = {
        item_id: held.id,
        expected_version: since ?? held.version,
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
        overtake();
        const rows = saved.items.map((one) => one.item);
        onRows(rows);
        const fresh = rows.find((one) => one.id === held.id);
        // The server erased the source text when the matter was resolved.
        if (fresh?.state === "resolved") dropSourceText();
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
        // Another device may have thrown the matter away: the read says so, and what was written stays.
        if (isGone(error)) reload();
        return "failed" as const;
      }
    },
    [dropSourceText, onRows, overtake, reload],
  );

  return {
    phase: state.phase,
    read: state.read,
    sourceText,
    dropSourceText,
    eraseSourceText,
    clock: state.clock,
    behind: state.behind === true,
    news: state.news,
    cause: state.cause,
    reload,
    refresh,
    overtake,
    write,
  };
}
