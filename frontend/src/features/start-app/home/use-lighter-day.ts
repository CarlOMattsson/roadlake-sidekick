import { useEffect, useRef, useState, type RefObject } from "react";

import { isConflict, isNotFound } from "../../../lib/mcp/errors";
import type { useReceipt } from "../../mcp-apps/ui/receipt";
import type { HomeLabels } from "./labels";
import {
  nextProposal,
  proposalDay,
  type MoveProposal,
  type Workload,
} from "./lighter-day-model";
import type { StartHome } from "./model";
import type { DayPace } from "./next-step-model";
import { withId, withoutId } from "./sets";
import type { HomeTransport } from "./transport";
import { useRecordWrites } from "./use-record-writes";

/**
 * What the owner has left as it is today, kept in the app's memory only: `kept` are the Tasks left on their day, and
 * `resting` says that no proposal is shown until one is asked for. Nothing of it is stored or sent to the server.
 */
type Left = { day: string; kept: ReadonlySet<string>; resting: boolean };

let held: Left | undefined;

/** Forgets what was left, as a newly opened app has it. */
export function forgetLeft(): void {
  held = undefined;
}

export type LighterDayState = {
  load: Workload;
  /** The one proposal on the page; absent while the day rests as it is. */
  item: MoveProposal | undefined;
  /** A move is under way, or the page is read again after one: the proposal cannot be answered. */
  busy: boolean;
  move: (item: MoveProposal) => void;
  keep: (item: MoveProposal) => void;
  /** Shows the next proposal after one was left; absent when there is none. */
  more?: () => void;
};

/** The proposal's buttons as a record: an Ångra puts the focus on the first of them (ui/reveal.ts). */
export const LIGHTER_RECORD = "lighter-day";

/**
 * The lighter day on Start: only on a calmer pace the owner chose, and only when the server proposes something. One
 * press is one move of one Task (reschedule_tasks against the version the page read, one idempotency key per press and
 * the same key when a failed press is repeated). Then the page is read again before another proposal can be answered, so
 * no press reaches a proposal the owner has not seen. Leaving a Task writes nothing and ends the proposals until the
 * owner asks for the next; Ångra of a move puts the day back and counts as leaving it.
 */
export function useLighterDay({
  start,
  pace,
  api,
  t,
  receipt,
  reread,
  goneTasks,
  headingRef,
  titleRef,
}: {
  start: StartHome | undefined;
  /** Today's pace as the page shows it: the tapped one until the server has answered. */
  pace: DayPace | null | undefined;
  api: HomeTransport;
  t: HomeLabels;
  receipt: ReturnType<typeof useReceipt>;
  /** Reads the page again; settles when the answer, or its failure, is in. */
  reread: () => Promise<void>;
  goneTasks: ReadonlySet<string>;
  /** The block's heading: the focus goes there when the pressed button leaves. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** The page's title: the focus goes there when the block itself leaves. */
  titleRef: RefObject<HTMLHeadingElement | null>;
}): LighterDayState | undefined {
  const [left, setLeft] = useState<Left | undefined>(() => held);
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());
  const [settling, setSettling] = useState<MoveProposal>();
  const { busy, write } = useRecordWrites();
  const send = api.reschedule;

  const calmer = pace === "calmer";
  // A pace that is not calmer ends the day's choices: chosen again, it proposes anew. State that follows the answer.
  if (start && !calmer && left) setLeft(undefined);
  const day = start?.day ?? "";
  const mine = left?.day === day ? left : undefined;
  const leave = (next: (now: Left) => Left) =>
    setLeft((now) =>
      next(
        now?.day === day
          ? now
          : { day, kept: new Set<string>(), resting: false },
      ),
    );
  useEffect(() => {
    if (start) held = left;
  }, [start, left]);

  const load =
    calmer && send && start?.workload?.proposals.length
      ? start.workload
      : undefined;
  const visible = load !== undefined;
  // The last move takes the block with it, and with the block the focus: it goes to the page's title.
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !visible && document.activeElement === document.body)
      titleRef.current?.focus({ preventScroll: true });
    was.current = visible;
  }, [visible, titleRef]);
  if (!load || !send) return undefined;

  const toHeading = () => headingRef.current?.focus({ preventScroll: true });
  const stamp = (item: MoveProposal) => `${item.task_id}:${item.version}`;
  const next = nextProposal(
    load,
    (item) =>
      mine?.kept.has(item.task_id) ||
      goneTasks.has(item.task_id) ||
      moved.has(stamp(item)),
  );
  /** Reads the page again with the proposal still in its place, so nothing moves under the thumb meanwhile. */
  const settle = async (item: MoveProposal) => {
    setSettling(item);
    await reread();
    setSettling(undefined);
  };
  const changed = () =>
    receipt.show({ message: t.lighter.changed, tone: "warning" });

  const putBack = (item: MoveProposal, version: number): Promise<void> =>
    write(
      item.task_id,
      `${item.task_id}:${version}:${item.current_date}`,
      (key) => send(item.task_id, version, item.current_date, key),
      () => {
        leave((now) => ({
          ...now,
          kept: withId(now.kept, item.task_id),
          resting: true,
        }));
        receipt.show({
          message: t.lighter.back(
            item.title,
            proposalDay(item.current_date, new Date(), t),
          ),
        });
        void reread();
      },
      (cause) => {
        if (isConflict(cause) || isNotFound(cause)) {
          changed();
          void reread();
        } else
          receipt.show({
            message: t.reopenFailed,
            tone: "warning",
            undo: { label: t.undo, onUndo: () => putBack(item, version) },
          });
      },
    );

  const move = (item: MoveProposal) => {
    void write(
      item.task_id,
      `${stamp(item)}:${item.proposed_date}`,
      (key) => send(item.task_id, item.version, item.proposed_date, key),
      (reply) => {
        setMoved((now) => withId(now, stamp(item)));
        toHeading();
        const version = reply.tasks[0]?.version;
        receipt.show({
          message: t.lighter.moved(
            item.title,
            proposalDay(item.proposed_date, new Date(), t),
          ),
          ...(version === undefined
            ? {}
            : {
                undo: { label: t.undo, onUndo: () => putBack(item, version) },
              }),
        });
        void settle(item);
      },
      (cause) => {
        if (isConflict(cause) || isNotFound(cause)) {
          toHeading();
          changed();
          void settle(item);
        } else receipt.show({ message: t.lighter.moveFailed, tone: "warning" });
      },
    );
  };

  const keep = (item: MoveProposal) => {
    leave((now) => ({
      ...now,
      kept: withId(now.kept, item.task_id),
      resting: true,
    }));
    toHeading();
    receipt.show({
      message: t.lighter.kept,
      undo: {
        label: t.undo,
        record: LIGHTER_RECORD,
        onUndo: () =>
          leave((now) => ({
            ...now,
            kept: withoutId(now.kept, item.task_id),
            resting: false,
          })),
      },
    });
  };

  return {
    load,
    item: settling ?? (mine?.resting ? undefined : next),
    busy: settling !== undefined || (next ? busy.has(next.task_id) : false),
    move,
    keep,
    ...(mine?.resting && next
      ? {
          more: () => {
            leave((now) => ({ ...now, resting: false }));
            toHeading();
          },
        }
      : {}),
  };
}
