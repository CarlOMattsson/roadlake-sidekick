import { useCallback, useEffect, useState } from "react";

import type { ContextRow, ItemRead } from "./transport";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** How long a text is shown when the server does not say what time it is: the device's clock may be hours off. */
const UNKNOWN_MS = 5 * MINUTE_MS;
/** How often the view looks again while it holds a text: a sleep can stop the timer and send no event on waking. */
const LOOK_MS = 15_000;

/**
 * The temporary source text of the open matter. `ended`: there was text here in this view and there is none now (its
 * time came, or it was erased), which the view says in other words than when there never was any.
 */
export type SourceText = { rows: readonly ContextRow[]; ended: boolean };

/**
 * A moment on both of the device's clocks. The steady one cannot be set but may stand still while the device sleeps;
 * the wall clock runs on in sleep but can be wrong, or set back. A text goes at the first of the two to say so.
 */
export type Moment = { wall: number; steady: number };
export const momentNow = (): Moment => ({
  wall: Date.now(),
  steady: performance.now(),
});

/** A row with the moment this view drops it. */
type Held = ContextRow & { until: Moment };

const msLeft = ({ until }: Held, now: Moment): number =>
  Math.min(until.wall - now.wall, until.steady - now.steady);

const alive = (rows: readonly Held[]): readonly Held[] => {
  const now = momentNow();
  // A time that cannot be read is no time left (NaN compares false): the text goes rather than stays.
  const left = rows.filter((row) => msLeft(row, now) > 0);
  return left.length === rows.length ? rows : left;
};

/** A read of a matter without its source text, so nothing else in the view can keep or pass it on. */
export function withoutSourceText(read: ItemRead): ItemRead {
  return { ...read, item: { ...read.item, context: [] } };
}

/**
 * The rows of a read that was asked for at `sent`, each with the moment it goes. What is left is counted on the server's
 * clock, from when the question was sent, so the time the answer took is not given to the text. The end is the start of
 * the minute the view names ("Rensas idag 14:30"): the text is never there after it. Without the server's time the
 * latest time known is taken for it (the device's clock or a stamp in the answer), and for UNKNOWN_MS at most.
 */
function heldRows({ item, server_now }: ItemRead, sent: Moment) {
  const context = item.context ?? [];
  const server = Date.parse(server_now ?? "");
  const told = !Number.isNaN(server);
  const stamps = [item.changed_at, ...context.map((row) => row.observed_at)]
    .map((stamp) => Date.parse(stamp))
    .filter((stamp) => !Number.isNaN(stamp));
  const now = told ? server : Math.max(sent.wall, ...stamps);
  const rows = context.map((row) => {
    const end = Math.floor(Date.parse(row.expires_at) / MINUTE_MS) * MINUTE_MS;
    const left = Math.min(end - now, told ? DAY_MS : UNKNOWN_MS);
    return {
      ...row,
      until: { wall: sent.wall + left, steady: sent.steady + left },
    };
  });
  return { rows, told };
}

/**
 * Holds the source text apart from the matter it belongs to, in memory only, and lets go of it when its time comes
 * (ADR-015 §2: at most 24 hours). The server filters what it answers, but a view can stay open past a row's end: a
 * timer drops each row at its moment, and the view looks again when it is shown after sleeping.
 */
export function useSourceText() {
  const [held, setHeld] = useState<{
    rows: readonly Held[];
    ended: boolean;
    /** The server said its time: a row's end is then its real end, not the view's own caution. */
    told: boolean;
  }>({ rows: [], ended: false, told: true });

  /** The rows of a fresh read of the matter, asked for at `sent`. */
  const take = useCallback((read: ItemRead, sent: Moment) => {
    const { rows: all, told } = heldRows(read, sent);
    const rows = alive(all);
    setHeld((prev) => ({
      rows,
      told,
      ended: rows.length === 0 && (prev.ended || prev.rows.length > 0),
    }));
  }, []);

  /** Lets go of all of it at once: the matter was resolved, went to the trash, or the owner erased the text. */
  const drop = useCallback(
    () =>
      setHeld((prev) => ({
        rows: [],
        told: prev.told,
        ended: prev.ended || prev.rows.length > 0,
      })),
    [],
  );

  const { rows } = held;
  useEffect(() => {
    if (rows.length === 0) return undefined;
    const prune = () =>
      setHeld((prev) => {
        const left = alive(prev.rows);
        return left === prev.rows
          ? prev
          : { ...prev, rows: left, ended: left.length === 0 && prev.told };
      });
    let timer: ReturnType<typeof setTimeout>;
    const wait = () => {
      const now = momentNow();
      const next = Math.min(...rows.map((row) => msLeft(row, now)));
      timer = setTimeout(
        () => {
          prune();
          wait();
        },
        Math.min(LOOK_MS, Math.max(1, next)),
      );
    };
    wait();
    document.addEventListener("visibilitychange", prune);
    window.addEventListener("pageshow", prune);
    window.addEventListener("focus", prune);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", prune);
      window.removeEventListener("pageshow", prune);
      window.removeEventListener("focus", prune);
    };
  }, [rows]);

  const text: SourceText = held;
  return { text, take, drop };
}
