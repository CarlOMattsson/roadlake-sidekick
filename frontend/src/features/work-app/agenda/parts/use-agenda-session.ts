import { useEffect, useRef, useState } from "react";
import type { PendingKey } from "../../../mcp-apps/idempotency";
import { useRowQueue } from "../../../mcp-apps/ui/row-queue";
import {
  failureNotice,
  type BoardAction,
  type BoardNotice,
} from "../../board/board";
import { useSingleFlight } from "../../shared/use-single-flight";
import { appendAgendaPage } from "../../shared/work-items";
import {
  writeFailure,
  type WorkAgendaFrame,
  type WorkFilters,
  type WorkTransport,
} from "../../transport/transport";
import { readAgendaPage } from "./agenda-helpers";
import type { RowState } from "./use-row-state";

/**
 * The reads and the guarded actions of the agenda: the busy state and the last notice, `run` (one read or bulk write at a
 * time), `reread` and `loadMore`, the row queue and the keys and retry the row writes share. A saved Task, the caller's
 * counter and `refreshKey` ask for a read again; the value each had at mount is not a request.
 */
export function useAgendaSession({
  transport,
  frame,
  onChange,
  onRead,
  rows,
  mounted,
  stale,
  refreshTick,
  refreshKey,
}: {
  transport: WorkTransport;
  frame: WorkAgendaFrame;
  onChange: (next: WorkAgendaFrame) => void;
  onRead?: () => void;
  rows: RowState;
  mounted: { readonly current: boolean };
  /** A Task was saved since this agenda was read: it reads again once shown. */
  stale: boolean;
  /** The caller's read-again counter (absent when the agenda keeps its own filter row). */
  refreshTick: number | undefined;
  refreshKey: number | undefined;
}) {
  const [busy, setBusy] = useState<BoardAction | "idle">("idle");
  const [notice, setNotice] = useState<BoardNotice>();
  // Synchronous guard against a second read or bulk write before React re-renders. Row writes do not take it: they
  // queue per row (a performance measure), so a tap during a write waits instead of being dropped.
  const reading = useSingleFlight();
  const rowQueue = useRowQueue();
  // The row writes still running or waiting; a read waits for them (never the other way round).
  const inflight = useRef(new Set<Promise<void>>());
  // One key per attempt: a retry of the same write reuses it, as the work card does.
  const pending = useRef(new Map<string, PendingKey>());
  // The write that "Try again" repeats after a failed change.
  const retryWrite = useRef<(() => void) | undefined>(undefined);
  // A read asked for while another one runs waits for it (the asker's mark is kept, not dropped).
  const rereadAgain = useRef(false);
  const { page } = frame;
  // The filters every read asks with: the frame's at mount, then those `refilter` sets. A read that ends after a
  // refilter shows them, never the filters it was started with.
  const filters = useRef(frame.filters);

  // The newest reread, for a read that waited for the one before it and for the effects below.
  const rereadNow = useRef(() => undefined as void);

  /** Resolves when no row write is running or waiting (a read or bulk write starts after the rows are quiet). */
  async function rowsQuiet() {
    while (inflight.current.size > 0)
      await Promise.allSettled([...inflight.current]);
  }
  /** Queues a write on its row: it runs after the row's earlier writes, and rows run side by side. */
  function enqueueRow(key: string, task: () => Promise<void>) {
    const done: Promise<void> = rowQueue.enqueue(key, task).finally(() => {
      inflight.current.delete(done);
    });
    inflight.current.add(done);
  }

  /** Starts `work` unless a read or bulk write runs; false when it was dropped. */
  function run(action: BoardAction, work: () => Promise<void>): boolean {
    if (!reading.enter()) return false;
    setBusy(action);
    setNotice(undefined);
    const started = inflight.current.size > 0 ? rowsQuiet().then(work) : work();
    void started.finally(() => {
      reading.leave();
      if (mounted.current) setBusy("idle");
      if (rereadAgain.current && mounted.current) {
        rereadAgain.current = false;
        rereadNow.current();
      }
    });
    return true;
  }
  /**
   * Shows a page just read as the list now is: no triage mark, no folding or left row, and the caller told. A row that
   * still offers its Ångra stays until its time is up (see `held`).
   */
  function showRead(next: WorkAgendaFrame["page"]) {
    if (!mounted.current) return;
    rows.resetForRead();
    onChange({
      ...frame,
      filters: filters.current,
      undated: frame.undated,
      page: { ...next, items: rows.held(page.items, next.items) },
    });
    onRead?.();
  }
  /** Reads the agenda again and shows it as the list now is. */
  function reread() {
    const started = run("reload", async () => {
      try {
        showRead(
          await readAgendaPage(transport, filters.current, frame.undated),
        );
      } catch (error) {
        if (mounted.current) setNotice(failureNotice(error, "reload"));
      }
    });
    if (!started) rereadAgain.current = true;
  }
  /**
   * A write the server refused because the Task changed since the list was read (someone else moved it): the list is
   * read again and shows what stands now, instead of a notice that asks the owner to do it. True when `error` was such
   * a refusal; a read that then fails shows its own notice with Try again.
   */
  function readAfterConflict(error: unknown): boolean {
    if (writeFailure(error) !== "conflict") return false;
    reread();
    return true;
  }
  function loadMore() {
    const cursor = page.next_cursor;
    if (!cursor) return;
    run("more", async () => {
      try {
        const later = await readAgendaPage(
          transport,
          filters.current,
          frame.undated,
          cursor,
        );
        if (mounted.current)
          onChange({
            ...frame,
            filters: filters.current,
            page: appendAgendaPage(page, later),
          });
      } catch (error) {
        if (mounted.current) setNotice(failureNotice(error, "more"));
      }
    });
  }
  /**
   * Narrows the agenda to other filters (the tag filter): the frame takes them at once, so the chosen chip shows
   * pressed, and the agenda is read with them. A read already on its way is followed by one with these filters.
   */
  function refilter(next: WorkFilters) {
    filters.current = next;
    onChange({ ...frame, filters: next });
    reread();
  }
  /** Sets the write that "Try again" repeats. */
  function armRetry(again: () => void) {
    retryWrite.current = again;
  }
  function retry(action: BoardAction) {
    if (action === "move" || action === "moveAll") retryWrite.current?.();
    else if (action === "more") loadMore();
    else reread();
  }

  useEffect(() => {
    rereadNow.current = reread;
  });
  // A Task saved under this agenda is shown again with the agenda: the agenda reads again, once (the mark at mount).
  const staleAtMount = useRef(stale);
  useEffect(() => {
    if (staleAtMount.current) rereadNow.current();
  }, []);

  // The caller asks for a read again by raising the counter; the value at mount is not a request.
  const seenTick = useRef(refreshTick ?? 0);
  useEffect(() => {
    if (refreshTick === undefined || refreshTick === seenTick.current) return;
    seenTick.current = refreshTick;
    rereadNow.current();
  }, [refreshTick]);

  // The same request by a plain prop: a changed refreshKey reads again in place (the value at mount is not one).
  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === undefined || refreshKey === seenRefreshKey.current)
      return;
    seenRefreshKey.current = refreshKey;
    rereadNow.current();
  }, [refreshKey]);

  return {
    busy,
    notice,
    setNotice,
    reading,
    pending,
    retryWrite,
    armRetry,
    rowQueue,
    enqueueRow,
    run,
    reread,
    readAfterConflict,
    showRead,
    loadMore,
    refilter,
    retry,
  };
}

/** The agenda session: see `useAgendaSession`. */
export type AgendaSession = ReturnType<typeof useAgendaSession>;
