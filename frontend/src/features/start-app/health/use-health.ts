import { useCallback, useEffect, useRef, useState } from "react";

import { keyFor } from "../../mcp-apps/idempotency";
import type { CheckIn, HealthRead, Moment } from "./model";
import { afterRun, notShared, type HealthApi } from "./transport";

export type HealthState = {
  read?: HealthRead;
  /** The read failed and nothing is on screen from before. */
  failed?: { cause: unknown };
  reload: () => void;
  /**
   * Each write shows at once and is taken back when it fails; the promise then rejects. `record` is there only while the
   * server would take an answer. It holds the answers given now: the others of its part of the day stay as they are.
   */
  record?: (checkIn: CheckIn) => Promise<unknown>;
  remove?: (day: string) => Promise<unknown>;
  skipped?: (moment: Moment) => void;
};

/** The other views of health on the page (Start under Hälsa) read again after a write in one of them. */
const readers = new Set<() => void>();
/** What may be read has changed: every view of health on the page reads again, the ones behind the open one too. */
export const readAgain = () => {
  for (const reader of readers) reader();
};

const sameCheckIn = (a: CheckIn, b: CheckIn) =>
  a.instrument === b.instrument && a.day === b.day && a.slot === b.slot;

/**
 * Reads health for this reader, again on a new `refreshKey`, and keeps what is on screen until the answer comes. The
 * values live in this state only: nothing of them is written to the page's storage. Where the server has the feature
 * off, or does not know it, there is no read and so nothing to draw.
 */
export function useHealth(
  api: HealthApi | undefined,
  refreshKey = 0,
): HealthState {
  const [read, setRead] = useState<HealthRead>();
  const [failed, setFailed] = useState<{ cause: unknown }>();
  const latest = useRef(0);
  // Writes go in the order of the taps, so the last tapped answer is the one the server keeps.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const reload = useCallback(() => {
    if (!api) return;
    const ticket = ++latest.current;
    api.read().then(
      (value) => {
        if (ticket !== latest.current) return;
        setRead(value);
        setFailed(undefined);
      },
      (cause: unknown) => {
        if (ticket !== latest.current) return;
        setFailed({ cause });
        // Health may no longer be read here: what was read leaves the page with it.
        if (notShared(cause) || afterRun(cause)) setRead(undefined);
      },
    );
  }, [api]);
  useEffect(reload, [reload, refreshKey]);
  useEffect(() => {
    readers.add(reload);
    return () => {
      readers.delete(reload);
    };
  }, [reload]);

  const write = (
    change: (rows: readonly CheckIn[]) => readonly CheckIn[],
    send: () => Promise<unknown>,
  ) => {
    // A read on its way was asked before this write: its answer would put the old one back.
    latest.current++;
    const before = read;
    setRead((now) => now && { ...now, check_ins: change(now.check_ins ?? []) });
    const sent = queue.current.then(send);
    queue.current = sent.catch(() => undefined);
    return sent.then(
      () => {
        for (const reader of readers) if (reader !== reload) reader();
      },
      (cause: unknown) => {
        setRead(before);
        reload();
        throw cause;
      },
    );
  };
  const { record, remove, skipped } = api ?? {};
  return {
    read,
    failed: read ? undefined : failed,
    reload,
    skipped,
    record:
      record && read?.recording
        ? (next) =>
            write(
              (rows) => [
                ...rows.filter((row) => !sameCheckIn(row, next)),
                {
                  ...next,
                  answers: {
                    ...rows.find((row) => sameCheckIn(row, next))?.answers,
                    ...next.answers,
                  },
                },
              ],
              // Every tap is a write with a key of its own: an earlier key would replay and write nothing.
              () => record(next, keyFor(undefined, next.day).key),
            )
        : undefined,
    remove:
      remove &&
      ((day) =>
        write(
          (rows) => rows.filter((row) => row.day !== day),
          () => remove(day),
        )),
  };
}
