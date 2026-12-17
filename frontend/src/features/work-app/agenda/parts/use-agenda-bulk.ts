import { useCallback, useMemo, useRef, useState } from "react";
import { keyFor, type PendingKey } from "../../../mcp-apps/idempotency";
import { failureNotice } from "../../board/board";
import {
  writeFailure,
  type WorkFilters,
  type WorkItemRecord,
  type WorkTaskChanges,
  type WorkTransport,
} from "../../transport/transport";
import { cardKey } from "../../shared/work-items";
import { remindAt } from "../../shared/waiting";
import { readAgendaPage } from "./agenda-helpers";
import type { AgendaSession } from "./use-agenda-session";
import type { RowState } from "./use-row-state";

/** How many Tasks one reschedule_tasks call takes at most. */
const RESCHEDULE_CHUNK = 20;

/**
 * A Task a move-all moved: the version the move left and, for Ångra, the due date it had (null for none) and the
 * follow-up it had (null for none). A date the move did not touch is absent.
 */
type MovedTask = {
  id: string;
  version: number;
  was?: string | null;
  followWas?: string | null;
};

/** Whether a Task stands in Overdue by a follow-up that has come: waiting, and the follow-up time has passed. */
export function followUpReached(item: WorkItemRecord, now: Date): boolean {
  return (
    !!item.waiting &&
    !!item.follow_up_at &&
    new Date(item.follow_up_at).getTime() <= now.getTime()
  );
}

/** Whether the Task's own due date (not its follow-up) is what makes it overdue; a Task with none, or a later one, is not. */
function dueOverdue(item: WorkItemRecord, now: Date): boolean {
  return !!item.due_at && new Date(item.due_at).getTime() <= now.getTime();
}

/**
 * Which date a move-all changes for each of `items`: `dates`, the Tasks whose own due date moves, and `followUps`, the
 * Tasks in Overdue only by a follow-up that has come, whose follow-up moves and whose due date stays.
 */
export function moveAllKinds(
  items: readonly WorkItemRecord[],
  now: Date,
): { dates: number; followUps: number } {
  const followUps = items.filter(
    (item) => followUpReached(item, now) && !dueOverdue(item, now),
  ).length;
  return { dates: items.length - followUps, followUps };
}

/**
 * A move-all that stopped halfway, while it is unresolved: how many Tasks moved of how many it set out to move, how
 * many did not, and the one that did not by its title when it is a single one, with whether only its follow-up was to
 * move.
 */
export type MoveAllPartial = {
  count: number;
  total: number;
  left: number;
  first?: { title: string; followUp: boolean };
};

/**
 * The two writes that are not one status change: `remind` in the waiting view and `moveAllOverdue`
 * in the Overdue group, with its Ångra.
 */
export function useAgendaBulk({
  transport,
  filters,
  undated,
  now,
  session,
  rows,
  mounted,
}: {
  transport: WorkTransport;
  filters: WorkFilters;
  /** The agenda frame was read with its undated Tasks: every read after a move reads them too. */
  undated?: boolean;
  now: Date;
  session: AgendaSession;
  rows: RowState;
  mounted: { readonly current: boolean };
}) {
  const {
    reading,
    pending,
    retryWrite,
    setNotice,
    enqueueRow,
    run,
    readAfterConflict,
  } = session;
  // Waiting view: the Tasks whose reminder this view set, by row key.
  const [reminded, setReminded] = useState<Record<string, boolean>>({});
  const remindedRef = useRef(new Set<string>());
  // The key of `moveAllOverdue`: the same group, unchanged, sends the same key again.
  const bulkPending = useRef<PendingKey | undefined>(undefined);
  // The Tasks of the last move-all while Ångra is offered, and how many it set out to move; undefined when there is
  // nothing to undo. A move that stopped halfway also keeps the Tasks that did not move (`rest`), for Try again.
  const [moved, setMoved] = useState<{
    tasks: MovedTask[];
    total: number;
    rest?: WorkItemRecord[];
  }>();
  const dismissMoveUndo = useCallback(() => setMoved(undefined), []);
  // A whole move: its receipt is the bar's, with Ångra.
  const moveUndo = useMemo(
    () =>
      moved && !moved.rest
        ? { count: moved.tasks.length, total: moved.total }
        : undefined,
    [moved],
  );
  // A move that stopped halfway: one result in the Overdue group, with Try again and Ångra, until one of them is used.
  const movePartial = useMemo((): MoveAllPartial | undefined => {
    if (!moved?.rest) return undefined;
    const only = moved.rest.length === 1 ? moved.rest[0] : undefined;
    return {
      count: moved.tasks.length,
      total: moved.total,
      left: Math.max(moved.rest.length, moved.total - moved.tasks.length),
      ...(only
        ? {
            first: {
              title: only.title,
              followUp: moveAllKinds([only], now).followUps === 1,
            },
          }
        : {}),
    };
  }, [moved, now]);

  /**
   * `remind` in the waiting view: sets the Task's follow-up time to 09:00 tomorrow with update_task, so
   * it comes back to the owner as a follow-up then. The key is kept for a retry of the same write.
   */
  function remind(record: WorkItemRecord) {
    if (reading.isRunning()) return;
    const key = cardKey(record);
    const changes: WorkTaskChanges = { follow_up_at: remindAt(now) };
    setNotice(undefined);
    enqueueRow(key, async () => {
      // A second tap queued behind a reminder that went through has nothing left to set.
      if (remindedRef.current.has(key)) return;
      try {
        const item = rows.latest(record);
        const version =
          item.version ?? (await transport.getTask(record.id)).task.version;
        const signature = JSON.stringify([record.id, version, changes]);
        const attempt = keyFor(pending.current.get(key), signature);
        pending.current.set(key, attempt);
        await transport.updateTask(record.id, version, changes, attempt.key);
        pending.current.delete(key);
        remindedRef.current.add(key);
        if (mounted.current) setReminded((all) => ({ ...all, [key]: true }));
      } catch (error) {
        if (writeFailure(error) !== "failed") pending.current.delete(key);
        if (!mounted.current || readAfterConflict(error)) return;
        retryWrite.current = () => remind(record);
        setNotice(failureNotice(error, "move", { key, title: record.title }));
      }
    });
  }

  /**
   * `moveAllOverdue`, at the owner's tap (no question first, the receipt offers Ångra): every open Task of the overdue group moves to 23:59
   * tomorrow with reschedule_tasks, which takes 20 at most, so the group goes in chunks. A waiting Task whose follow-up
   * has come also gets its follow-up moved to 09:00 tomorrow (update_task), or it would stay in the group; one that is
   * there only by its follow-up keeps its due date. Then the agenda is read
   * again, so the rows show the new dates, and the move can be undone for a while. A refused or stale write shows the
   * notice; "Try again" repeats the move. Each chunk is one transaction, so a move of more than 20 (or one whose
   * follow-up write fails) can stop halfway: what moved is then offered for Ångra ("3 av 5 flyttades"), the agenda is
   * read again so the Tasks that did not move stay in Overdue, and the notice names them, with Try again for those.
   */
  function moveAllOverdue(
    records: WorkItemRecord[],
    carry?: readonly MovedTask[],
  ) {
    if (reading.isRunning()) return;
    const openRows = () =>
      records
        .map(rows.latest)
        .filter(
          (item) =>
            item.kind === "task" &&
            item.status !== "completed" &&
            !rows.isTriagedNow(cardKey(item)),
        );
    if (openRows().length === 0) return;
    run("moveAll", async () => {
      // What has landed so far (with what an earlier, halfway move of the group landed), and how many Tasks the move
      // set out to move: a failure halfway keeps both.
      const landed: MovedTask[] = (carry ?? []).map((task) => ({ ...task }));
      const landedOf = (id: string) =>
        landed.find((task) => task.id.toLowerCase() === id.toLowerCase());
      let total = landed.length;
      /** A Task this move changed: one entry per Task, the earliest dates kept for Ångra, the latest version. */
      const land = (task: MovedTask) => {
        const known = landedOf(task.id);
        if (!known) landed.push(task);
        else {
          known.version = task.version;
          if (known.was === undefined) known.was = task.was;
          if (known.followWas === undefined) known.followWas = task.followWas;
        }
      };
      try {
        // The rows' own writes have settled (run waits for them), so this is each row as it now stands.
        const open = openRows();
        if (open.length === 0) return;
        total =
          landed.length + open.filter((item) => !landedOf(item.id)).length;
        const targets = await Promise.all(
          open.map(async (item) => ({
            id: item.id,
            version:
              item.version ?? (await transport.getTask(item.id)).task.version,
            was: item.due_at ?? null,
            // A Task in Overdue only by its follow-up keeps its due date; one overdue by a follow-up that has come
            // moves the follow-up too, or it would stand in Overdue still.
            reschedule: dueOverdue(item, now) || !followUpReached(item, now),
            followWas: followUpReached(item, now)
              ? (item.follow_up_at ?? null)
              : undefined,
          })),
        );
        const signature = JSON.stringify(
          targets.map((row) => [row.id, row.version]),
        );
        const attempt = keyFor(bulkPending.current, signature);
        bulkPending.current = attempt;
        const byId = new Map(targets.map((row) => [row.id.toLowerCase(), row]));
        const dueTargets = targets.filter((row) => row.reschedule);
        for (
          let start = 0;
          start < dueTargets.length;
          start += RESCHEDULE_CHUNK
        ) {
          const { tasks } = await transport.rescheduleTasks(
            dueTargets.slice(start, start + RESCHEDULE_CHUNK).map((row) => ({
              taskId: row.id,
              version: row.version,
              when: "tomorrow" as const,
            })),
            `${attempt.key}-${start}`,
          );
          for (const task of tasks)
            land({
              id: task.id,
              version: task.version,
              was: byId.get(task.id.toLowerCase())?.was ?? null,
            });
        }
        // The follow-ups that have come move to tomorrow 09:00, each with its own key, against the version the
        // reschedule left (the read version for a Task whose due date stayed).
        for (const row of targets) {
          if (row.followWas === undefined) continue;
          const { task } = await transport.updateTask(
            row.id,
            landedOf(row.id)?.version ?? row.version,
            { follow_up_at: remindAt(now) },
            `${attempt.key}-follow-${row.id}`,
          );
          land({
            id: row.id,
            version: task.version,
            followWas: row.followWas,
          });
        }
        bulkPending.current = undefined;
        session.showRead(await readAgendaPage(transport, filters, undated));
        if (mounted.current && landed.length > 0)
          setMoved({ tasks: landed, total });
      } catch (error) {
        if (!mounted.current) return;
        // Stopped halfway: the Tasks that moved can be undone, and the rest are read again for Try again. The Overdue
        // group then shows one result with both (movePartial), in place of the move button and of a notice.
        let rest = records;
        if (landed.length > 0) {
          bulkPending.current = undefined;
          try {
            const fresh = await readAgendaPage(transport, filters, undated);
            session.showRead(fresh);
            rest = fresh.items.filter(
              (item) => item.agenda_group === "overdue",
            );
          } catch {
            // The rows keep what they showed; Try again then moves from them.
          }
          if (!mounted.current) return;
          setMoved({
            tasks: [...landed],
            total,
            rest: rest.filter(
              (item) => item.kind === "task" && item.status !== "completed",
            ),
          });
          if (readAfterConflict(error)) return;
          setNotice(undefined);
          return;
        }
        if (readAfterConflict(error)) return;
        retryWrite.current = () => moveAllOverdue(rest);
        setNotice(failureNotice(error, "moveAll"));
      }
    });
  }

  /**
   * Ångra of the move: each Task gets its old due date (and its old follow-up, when the move moved it) back with its own key, against the version the move left. A
   * Task that is back stays back; "Try again" after a failure carries on with those that are not.
   */
  function restoreDates(
    back: MovedTask[],
    onRestored?: (count: number) => void,
  ) {
    run("moveAll", async () => {
      if (mounted.current) setMoved(undefined);
      const left = [...back];
      const undoKey = () => `undo-all:${left[0]?.id}`;
      try {
        while (left.length > 0) {
          const { id, version, was, followWas } = left[0]!;
          const changes: WorkTaskChanges = {
            ...(was !== undefined ? { due_at: was } : {}),
            ...(followWas !== undefined ? { follow_up_at: followWas } : {}),
          };
          const attempt = keyFor(
            pending.current.get(undoKey()),
            JSON.stringify([id, version, changes]),
          );
          pending.current.set(undoKey(), attempt);
          await transport.updateTask(id, version, changes, attempt.key);
          pending.current.delete(undoKey());
          left.shift();
        }
        session.showRead(await readAgendaPage(transport, filters, undated));
        if (mounted.current) onRestored?.(back.length);
      } catch (error) {
        if (writeFailure(error) !== "failed") pending.current.delete(undoKey());
        if (!mounted.current || readAfterConflict(error)) return;
        retryWrite.current = () => restoreDates(left, onRestored);
        setNotice(failureNotice(error, "moveAll"));
      }
    });
  }

  return {
    reminded,
    remind,
    moveAllOverdue,
    /**
     * The last move-all while Ångra is offered: how many Tasks it moved, of how many it set out to move (the same object
     * until it changes).
     */
    moveUndo,
    /** A move-all that stopped halfway, until its Try again or its Ångra is used (the same object until it changes). */
    movePartial,
    /** Ångra of the last move-all; `onRestored` gets how many Tasks have their earlier dates back. */
    undoMoveAll: (onRestored?: (count: number) => void) => {
      if (moved) restoreDates(moved.tasks, onRestored);
    },
    /** Try again for the Tasks a halfway move left: what moved before stays offered for Ångra together with them. */
    retryMoveAll: () => {
      if (moved?.rest) moveAllOverdue(moved.rest, moved.tasks);
    },
    dismissMoveUndo,
  };
}
