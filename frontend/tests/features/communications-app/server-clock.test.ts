import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  momentNow,
  serverClock,
  useServerAlarm,
  watchTime,
} from "@/features/communications-app/server-clock";

const NOW = "2026-12-11T09:00:00Z";
const after = (seconds: number) =>
  new Date(Date.parse(NOW) + seconds * 1000).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the wait for a moment on the server's clock", () => {
  it("rings once and leaves no timer, when the state it rang for stays", () => {
    const ring = vi.fn();
    const clock = serverClock(NOW, momentNow());
    renderHook(() => useServerAlarm(clock, after(60), ring));
    vi.advanceTimersByTime(59_000);
    expect(ring).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(ring).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10 * 60_000);
    window.dispatchEvent(new Event("focus"));
    expect(ring).toHaveBeenCalledTimes(1);
  });

  it("waits half a minute before it rings again for the same end, on a newer reading of the time", () => {
    const ring = vi.fn();
    const at = () => serverClock(after(60), momentNow());
    const { rerender } = renderHook(
      ({ clock }) => useServerAlarm(clock, after(60), ring),
      { initialProps: { clock: at() } },
    );
    vi.advanceTimersByTime(1);
    expect(ring).toHaveBeenCalledTimes(1);
    rerender({ clock: at() });
    vi.advanceTimersByTime(29_000);
    expect(ring).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000);
    expect(ring).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("looks at its slow pace, not over and over, while a moment that has passed is still waited for", () => {
    const look = vi.fn();
    const stop = watchTime(() => -1, look);
    vi.advanceTimersByTime(1);
    expect(look).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(look).toHaveBeenCalledTimes(5);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
