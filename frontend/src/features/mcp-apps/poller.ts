/**
 * The live refresh of a room: one cheap poll at a time, every few seconds while the room is seen (4, or the pace the
 * room gives). After a failure it waits 8, 15, then 30 seconds; after 2 minutes without news and without the
 * owner's input it slows down the same way. A focus, the room shown again, or the owner's own write polls at once.
 * Hidden (the document, or the room behind another), it stops.
 *
 * No React here: the hook in use-shown-poller.ts drives it, and the tests drive it with fake timers.
 */

export const POLL_MS = 4_000;
export const BACKOFF_MS = [8_000, 15_000, 30_000] as const;
export const CALM_AFTER_MS = 120_000;

export type PollTick = () => Promise<"news" | "calm">;

export type Poller = {
  /** Starts polling (or keeps it going); polls at once when it was stopped. */
  start: () => void;
  /** Stops: no timer stands and an answer in flight starts nothing. */
  stop: () => void;
  /** Polls now: at once when idle, right after the call in flight otherwise. Counts as the owner's activity. */
  kick: () => void;
  /** The owner typed or chose something: the pace goes back to the base. */
  touch: () => void;
  /** Whether a call is in flight (for tests). */
  busy: () => boolean;
};

export type PollerOptions = {
  tick: PollTick;
  /** The base pace; POLL_MS without it. */
  paceMs?: number;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

/** The wait before the next poll: the base pace, or the backoff after failures or a long calm. */
export function nextDelay(
  failures: number,
  calmSteps: number,
  paceMs: number = POLL_MS,
): number {
  const step = failures > 0 ? failures : calmSteps;
  if (step <= 0) return paceMs;
  return BACKOFF_MS[Math.min(step, BACKOFF_MS.length) - 1] ?? paceMs;
}

export function createPoller({
  tick,
  paceMs = POLL_MS,
  now = () => Date.now(),
  setTimer = (run, ms) => setTimeout(run, ms),
  clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}: PollerOptions): Poller {
  let running = false;
  let inFlight = false;
  let again = false;
  let timer: unknown;
  let failures = 0;
  let calmSteps = 0;
  let lastActivity = now();

  const clear = () => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  };

  const schedule = () => {
    clear();
    if (!running) return;
    timer = setTimer(run, nextDelay(failures, calmSteps, paceMs));
  };

  const run = () => {
    timer = undefined;
    if (!running) return;
    if (inFlight) {
      again = true;
      return;
    }
    inFlight = true;
    again = false;
    tick().then(
      (outcome) => {
        failures = 0;
        if (outcome === "news") {
          calmSteps = 0;
          lastActivity = now();
        } else if (now() - lastActivity >= CALM_AFTER_MS) {
          calmSteps = Math.min(calmSteps + 1, BACKOFF_MS.length);
        }
        settle();
      },
      () => {
        failures = Math.min(failures + 1, BACKOFF_MS.length);
        settle();
      },
    );
  };

  const settle = () => {
    inFlight = false;
    if (!running) return;
    if (again) {
      again = false;
      clear();
      run();
      return;
    }
    schedule();
  };

  return {
    start() {
      if (running) return;
      running = true;
      run();
    },
    stop() {
      running = false;
      again = false;
      clear();
    },
    kick() {
      lastActivity = now();
      calmSteps = 0;
      if (!running) return;
      if (inFlight) {
        again = true;
        return;
      }
      clear();
      run();
    },
    touch() {
      lastActivity = now();
      // A wait stretched by a long calm is cut back to the base pace; a wait after a failure is kept.
      const slowed = calmSteps > 0 && failures === 0;
      calmSteps = 0;
      if (slowed && running && !inFlight) schedule();
    },
    busy: () => inFlight,
  };
}
