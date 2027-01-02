import { afterEach, beforeEach, vi } from "vitest";

/**
 * Pins the clock for every test in the file or `describe` that calls it, so a date label is the same whatever year
 * the suite runs in: the app adds the year to a date that is not in the current one. Only `Date` is faked.
 */
export function installFixedClock(now: string): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}
