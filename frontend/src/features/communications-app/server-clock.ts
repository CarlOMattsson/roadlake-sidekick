import { useEffect, useRef } from "react";

/** How often the view looks again while it waits for a moment: a sleep can stop the timer and send no event on waking. */
const LOOK_MS = 15_000;

/**
 * A moment on both of the device's clocks. The steady one cannot be set but may stand still while the device sleeps;
 * the wall clock runs on in sleep but can be wrong, or set back. What ends, ends at the first of the two to say so.
 */
export type Moment = { wall: number; steady: number };
export const momentNow = (): Moment => ({
  wall: Date.now(),
  steady: performance.now(),
});

/**
 * The server's time as a read told it, and when that read was asked for. The device's own clock is never taken for the
 * time (it may be hours off); it only counts what has passed since.
 */
export type ServerClock = { server: number; asked: Moment };

export function serverClock(
  told: string | undefined,
  asked: Moment,
): ServerClock | undefined {
  const server = Date.parse(told ?? "");
  return Number.isNaN(server) ? undefined : { server, asked };
}

/** The server's time now, at the latest it can be: a limit is then never held to be further off than it is. */
export function serverTime({ server, asked }: ServerClock): number {
  const now = momentNow();
  return server + Math.max(0, now.wall - asked.wall, now.steady - asked.steady);
}

/**
 * Calls `look` when `msLeft` has run out, at least every LOOK_MS until then and after it, and whenever the view is shown
 * again after sleeping. Returns what stops it.
 */
export function watchTime(msLeft: () => number, look: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const wait = (ms: number) => {
    timer = setTimeout(
      () => {
        // Asked before the look: the time can run out between the look and the next count, and the look that did not
        // see it would then be followed by a long wait.
        const due = !(msLeft() > 0);
        look();
        if (stopped) return;
        // A moment that had passed at the look and is still waited for is no reason to hurry: it would be looked at
        // without a pause.
        wait(due ? LOOK_MS : msLeft());
      },
      Math.min(LOOK_MS, Math.max(1, ms)),
    );
  };
  wait(msLeft());
  document.addEventListener("visibilitychange", look);
  window.addEventListener("pageshow", look);
  window.addEventListener("focus", look);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", look);
    window.removeEventListener("pageshow", look);
    window.removeEventListener("focus", look);
  };
}

/** The same end does not ring again sooner: the server may read a moment it is close to a little differently. */
const RING_AGAIN_MS = 30_000;

/**
 * Calls `ring` once when the server's time has come to `end` (an ISO time; null: nothing to wait for). Without a clock
 * the end cannot be told, so it counts as come.
 */
export function useServerAlarm(
  clock: ServerClock | undefined,
  end: string | null | undefined,
  ring: () => void,
): void {
  const latest = useRef(ring);
  const last = useRef<{ end: string; at: number } | null>(null);
  useEffect(() => {
    latest.current = ring;
  });
  useEffect(() => {
    if (!end) return undefined;
    const left = () =>
      Math.max(
        clock ? Date.parse(end) - serverTime(clock) : 0,
        last.current?.end === end
          ? last.current.at + RING_AGAIN_MS - performance.now()
          : 0,
      );
    const stop = watchTime(left, () => {
      if (left() > 0) return;
      stop();
      last.current = { end, at: performance.now() };
      latest.current();
    });
    return stop;
  }, [clock, end]);
}
