import { useCallback, useEffect, useRef, useState } from "react";

import { keyFor } from "../mcp-apps/idempotency";
import type { ReceiptState } from "../mcp-apps/ui/receipt";
import { draftStays } from "./card-meta";
import { dayAfter } from "./days";
import type { CommunicationsLabels } from "./labels";
import { openedAgain, shownOrder } from "./queue-state";
import {
  isStale,
  type CommunicationsTransport,
  type ItemChangeRow,
  type ItemChanges,
  type ItemRow,
  type ItemState,
} from "./transport";
import type { LiveQueue } from "./use-live-queue";

/**
 * At most this many matters per confirmation when several are chosen. Claude's voice mode confirms at most three at a
 * time, and the room cannot tell whether it answers there (the same rule and number as Start's ApproveGroup), so the
 * cap holds everywhere; the rest stay chosen for the next press.
 */
export const MAX_PER_CONFIRMATION = 3;

/** The change that puts a row back as it stood: its state, and the day a later matter comes back. */
function restore(row: ItemRow): ItemChanges {
  return row.state === "deferred" && row.deferred_until
    ? { state: "deferred", deferred_until: row.deferred_until }
    : {
        state: row.state,
        // Opening it again named the owner: resolved, it is on whom it was.
        ...(row.state === "resolved" && row.responsibility === "other"
          ? { responsibility: row.responsibility }
          : {}),
      };
}

/**
 * What the owner does to the queue's rows without opening them (design M2, M3): the ring that resolves a matter (or
 * opens a resolved one again) and the choice of several, each confirmed in the receipt bar with Undo.
 *
 * A row resolved by its ring keeps its place while its receipt stands (`held`, the row as it stood before), whatever the
 * queue's own copy says: it leaves when the receipt ends, and Undo writes its old state back at the version the write
 * answered with. A choice acts on at most MAX_PER_CONFIRMATION rows, in the order they are shown.
 */
export function useQueueActions({
  api,
  live,
  labels,
  receipt,
}: {
  api: CommunicationsTransport;
  live: LiveQueue;
  labels: CommunicationsLabels;
  receipt: ReceiptState;
}) {
  const [held, setHeld] = useState<ReadonlyMap<string, ItemRow>>(
    () => new Map(),
  );
  const [ringBusy, setRingBusy] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [ringFailed, setRingFailed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const [bulk, setBulk] = useState({ busy: false, failed: false });
  // The version each held row's write answered with (its Undo writes against it), and the receipt that names it.
  const savedVersion = useRef(new Map<string, number>());
  const receiptOf = useRef(new Map<string, number>());

  const busy = useCallback((id: string, on: boolean) => {
    setRingBusy((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const release = useCallback((id: string) => {
    savedVersion.current.delete(id);
    receiptOf.current.delete(id);
    setHeld((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  /** Writes rows and puts the answer in the queue; the rows as saved, in order. */
  const write = useCallback(
    async (rows: ItemChangeRow[]): Promise<ItemRow[]> => {
      const saved = await api.saveItems(
        rows,
        keyFor(undefined, JSON.stringify(rows)).key,
      );
      const items = saved.items.map((one) => one.item);
      live.applyRows(items);
      live.kick();
      return items;
    },
    [api, live],
  );

  const failed = useCallback(
    (error: unknown) => {
      if (isStale(error)) live.reload();
      setRingFailed(true);
    },
    [live],
  );

  /** Undo of a ring's change: the row's old state at the version its write answered with. */
  const undoRing = useCallback(
    async (before: ItemRow, version: number) => {
      try {
        await write([
          {
            item_id: before.id,
            expected_version: version,
            changes: restore(before),
          },
        ]);
      } catch (error) {
        failed(error);
      } finally {
        release(before.id);
      }
    },
    [write, failed, release],
  );

  const ring = useCallback(
    async (row: ItemRow) => {
      live.touch();
      setRingFailed(false);
      const before = held.get(row.id);
      const version = savedVersion.current.get(row.id);
      // The ring of a row just resolved takes the change back, as the receipt's Undo does.
      if (before && version !== undefined) {
        const shown = receiptOf.current.get(row.id);
        if (shown !== undefined) receipt.dismiss(shown, true);
        busy(row.id, true);
        await undoRing(before, version);
        busy(row.id, false);
        return;
      }
      const reopen = row.state === "resolved";
      busy(row.id, true);
      if (!reopen) setHeld((prev) => new Map(prev).set(row.id, row));
      try {
        const [saved] = await write([
          {
            item_id: row.id,
            expected_version: row.version,
            changes: reopen ? openedAgain(row) : { state: "resolved" },
          },
        ]);
        const at = saved?.version ?? row.version + 1;
        if (!reopen) savedVersion.current.set(row.id, at);
        const shown = receipt.show({
          message: reopen
            ? labels.receiptReopened(row.title)
            : [labels.receiptResolved(row.title), draftStays(row.draft, labels)]
                .filter(Boolean)
                .join(". "),
          undo: {
            label: labels.undo,
            onUndo: () => undoRing(row, at),
          },
          // The row has stood in its place long enough: it goes to Resolved.
          onEnd: reopen ? undefined : () => release(row.id),
        });
        if (!reopen) receiptOf.current.set(row.id, shown);
      } catch (error) {
        release(row.id);
        failed(error);
      } finally {
        busy(row.id, false);
      }
    },
    [live, held, receipt, labels, busy, write, undoRing, release, failed],
  );

  const choose = useCallback(
    (id: string, on: boolean) => {
      live.touch();
      setBulk({ busy: false, failed: false });
      setChosen((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    [live],
  );
  const startChoosing = useCallback(() => {
    setRingFailed(false);
    setChoosing(true);
  }, []);
  /** Replaces the choice with these ids (an App Tool's change of the view); an empty list ends choosing. */
  const select = useCallback(
    (ids: readonly string[]) => {
      live.touch();
      setRingFailed(false);
      setBulk({ busy: false, failed: false });
      setChosen(new Set(ids));
      setChoosing(ids.length > 0);
    },
    [live],
  );
  const endChoosing = useCallback(() => {
    setChoosing(false);
    setChosen(new Set());
    setBulk({ busy: false, failed: false });
  }, []);

  /** The chosen rows this confirmation covers (in the order shown), and how many wait beyond it. */
  const queue = live.queue;
  const ordered = queue
    ? shownOrder(
        queue.items.filter((row) => chosen.has(row.id)),
        queue.filter.states[0] ?? "open",
      )
    : [];
  const batch = ordered.slice(0, MAX_PER_CONFIRMATION);
  const beyond = ordered.length - batch.length;

  const change = useCallback(
    async (state: ItemState) => {
      if (batch.length === 0) return;
      const changes = (row: ItemRow): ItemChanges => {
        if (state === "deferred") return { state, deferred_until: dayAfter(1) };
        return state === "open" ? openedAgain(row) : { state };
      };
      setBulk({ busy: true, failed: false });
      try {
        const saved = await write(
          batch.map((row) => ({
            item_id: row.id,
            expected_version: row.version,
            changes: changes(row),
          })),
        );
        const done = new Set(batch.map((row) => row.id));
        const left = [...chosen].filter((id) => !done.has(id));
        setChosen(new Set(left));
        if (left.length === 0) setChoosing(false);
        setBulk({ busy: false, failed: false });
        const versions = new Map(saved.map((row) => [row.id, row.version]));
        receipt.show({
          message: labels.bulkDone(batch.length, state),
          undo: {
            label: labels.undo,
            onUndo: async () => {
              try {
                await write(
                  batch.map((row) => ({
                    item_id: row.id,
                    expected_version: versions.get(row.id) ?? row.version + 1,
                    changes: restore(row),
                  })),
                );
              } catch (error) {
                failed(error);
              }
            },
          },
        });
      } catch (error) {
        if (isStale(error)) live.reload();
        setBulk({ busy: false, failed: true });
      }
    },
    [batch, chosen, write, receipt, labels, failed, live],
  );

  return {
    held,
    ringBusy,
    ringFailed,
    ring: (row: ItemRow) => void ring(row),
    choosing,
    chosen,
    choose,
    select,
    startChoosing,
    endChoosing,
    batch,
    beyond,
    bulk,
    change: (state: ItemState) => void change(state),
  };
}

export type QueueActions = ReturnType<typeof useQueueActions>;

/**
 * The nearest day a later matter comes back, for the "all done" state ("1 matter comes back Mon 7 Dec"): read once
 * when the open queue is empty and something waits under Later. Undefined while unknown, when the read fails, and when
 * more wait than one page holds (the nearest may not be among them); the state then only says how many.
 */
export function useNextReturn(
  api: CommunicationsTransport,
  wanted: boolean,
  deferred: number,
): string | undefined {
  const [day, setDay] = useState<string | undefined>();
  useEffect(() => {
    if (!wanted || deferred === 0) return;
    let live = true;
    api.list({ states: ["deferred"] }).then(
      (read) => {
        if (!live) return;
        const days = read.items
          .map((row) => row.deferred_until)
          .filter((value): value is string => Boolean(value))
          .sort();
        setDay(read.next_cursor === null ? days[0] : undefined);
      },
      () => {
        if (live) setDay(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [api, wanted, deferred]);
  return wanted ? day : undefined;
}
