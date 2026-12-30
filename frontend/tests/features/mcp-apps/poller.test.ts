import { describe, expect, it } from "vitest";
import {
  BACKOFF_MS,
  CALM_AFTER_MS,
  createPoller,
  nextDelay,
  POLL_MS,
  type Poller,
  type PollTick,
} from "@/features/mcp-apps/poller";

type Answer = "news" | "calm";
type Pending = {
  resolve: (answer: Answer) => void;
  reject: (error: unknown) => void;
};
type Timer = { id: number; ms: number; run: () => void };

/**
 * A poller with injected fakes: `tick` calls wait until the test answers them, timers are a list the test fires,
 * and the clock is a number the test sets.
 */
class Harness {
  now = 0;
  made = 0;
  readonly poller: Poller;
  private readonly open: Pending[] = [];
  private timers: Timer[] = [];
  private nextId = 1;

  constructor() {
    const tick: PollTick = () =>
      new Promise<Answer>((resolve, reject) => {
        this.made += 1;
        this.open.push({ resolve, reject });
      });
    this.poller = createPoller({
      tick,
      now: () => this.now,
      setTimer: (run, ms) => {
        const id = this.nextId++;
        this.timers.push({ id, ms, run });
        return id;
      },
      clearTimer: (timer) => {
        this.timers = this.timers.filter((one) => one.id !== timer);
      },
    });
  }

  /** How many timers stand now (the poller keeps at most one). */
  get standing(): number {
    return this.timers.length;
  }

  /** The delay of the one standing timer. */
  delay(): number | undefined {
    expect(this.timers.length).toBeLessThanOrEqual(1);
    return this.timers[0]?.ms;
  }

  /** Runs the standing timer, as if its delay had passed. */
  fire(): void {
    const timer = this.timers.shift();
    if (!timer) throw new Error("no timer stands");
    timer.run();
  }

  /** Answers the oldest poll still in flight, then lets its callbacks run. */
  async answer(answer: Answer): Promise<void> {
    const pending = this.open.shift();
    if (!pending) throw new Error("no poll in flight");
    pending.resolve(answer);
    await flush();
  }

  /** Fails the oldest poll still in flight, then lets its callbacks run. */
  async fail(): Promise<void> {
    const pending = this.open.shift();
    if (!pending) throw new Error("no poll in flight");
    pending.reject(new Error("offline"));
    await flush();
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe("createPoller: starting and pacing", () => {
  it("polls at once when started", () => {
    const h = new Harness();
    h.poller.start();
    expect(h.made).toBe(1);
    expect(h.poller.busy()).toBe(true);
  });

  it("does not poll twice when started twice", () => {
    const h = new Harness();
    h.poller.start();
    h.poller.start();
    expect(h.made).toBe(1);
  });

  it("polls again POLL_MS (4 seconds) after an answer, not before", async () => {
    expect(POLL_MS).toBe(4_000);
    const h = new Harness();
    h.poller.start();
    await h.answer("news");
    expect(h.poller.busy()).toBe(false);
    expect(h.delay()).toBe(4_000);
    expect(h.made).toBe(1);
    h.fire();
    expect(h.made).toBe(2);
  });

  it("keeps the pace a room gives, and the same backoff", () => {
    expect(nextDelay(0, 0, 3_000)).toBe(3_000);
    expect(nextDelay(1, 0, 3_000)).toBe(BACKOFF_MS[0]);
  });

  it("never has two ticks in flight: a kick during a tick runs exactly one more after it settles", async () => {
    const h = new Harness();
    h.poller.start();
    h.poller.kick();
    h.poller.kick();
    expect(h.made).toBe(1);
    expect(h.poller.busy()).toBe(true);

    await h.answer("news");
    expect(h.made).toBe(2);
    expect(h.poller.busy()).toBe(true);

    await h.answer("news");
    expect(h.made).toBe(2);
    expect(h.poller.busy()).toBe(false);
    expect(h.delay()).toBe(4_000);
  });
});

describe("createPoller: failures", () => {
  it("backs off 8, 15, then 30 seconds, and stays at 30 seconds", async () => {
    const h = new Harness();
    h.poller.start();
    const delays: (number | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      await h.fail();
      delays.push(h.delay());
      h.fire();
    }
    expect(delays).toEqual([8_000, 15_000, 30_000, 30_000]);
    expect(BACKOFF_MS).toEqual([8_000, 15_000, 30_000]);
  });

  it("returns to 4 seconds after a success", async () => {
    const h = new Harness();
    h.poller.start();
    await h.fail();
    h.fire();
    await h.fail();
    expect(h.delay()).toBe(15_000);
    h.fire();
    await h.answer("news");
    expect(h.delay()).toBe(4_000);
  });
});

describe("createPoller: calm slows down, news and touch speed up", () => {
  it("does not slow down before CALM_AFTER_MS of calm", async () => {
    expect(CALM_AFTER_MS).toBe(120_000);
    const h = new Harness();
    h.poller.start();
    h.now = CALM_AFTER_MS - 1;
    await h.answer("calm");
    expect(h.delay()).toBe(4_000);
  });

  it("steps down 8, 15, then 30 seconds after CALM_AFTER_MS of calm answers", async () => {
    const h = new Harness();
    h.poller.start();
    h.now = CALM_AFTER_MS;
    const delays: (number | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      await h.answer("calm");
      delays.push(h.delay());
      h.fire();
    }
    expect(delays).toEqual([8_000, 15_000, 30_000, 30_000]);
  });

  it("counts the calm from the last touch", async () => {
    const h = new Harness();
    h.poller.start();
    h.now = 100_000;
    h.poller.touch();
    h.now = 150_000;
    await h.answer("calm");
    expect(h.delay()).toBe(4_000);
    h.fire();
    h.now = 220_000;
    await h.answer("calm");
    expect(h.delay()).toBe(8_000);
  });

  it("touch() puts the pace back to 4 seconds", async () => {
    const h = new Harness();
    h.poller.start();
    h.now = CALM_AFTER_MS;
    await h.answer("calm");
    h.fire();
    await h.answer("calm");
    expect(h.delay()).toBe(15_000);
    h.fire();

    h.poller.touch();
    await h.answer("calm");
    expect(h.delay()).toBe(4_000);
  });

  it("a news answer puts the pace back to 4 seconds", async () => {
    const h = new Harness();
    h.poller.start();
    h.now = CALM_AFTER_MS;
    await h.answer("calm");
    h.fire();
    await h.answer("calm");
    h.fire();
    await h.answer("news");
    expect(h.delay()).toBe(4_000);
  });
});

describe("createPoller: kick", () => {
  it("polls at once when idle and replaces the pending timer", async () => {
    const h = new Harness();
    h.poller.start();
    await h.answer("news");
    expect(h.standing).toBe(1);
    h.poller.kick();
    expect(h.made).toBe(2);
    expect(h.standing).toBe(0);
  });

  it("does nothing when stopped", async () => {
    const h = new Harness();
    h.poller.start();
    await h.answer("news");
    h.poller.stop();
    h.poller.kick();
    expect(h.made).toBe(1);
    expect(h.standing).toBe(0);
  });
});

describe("createPoller: stop", () => {
  it("clears the timer", async () => {
    const h = new Harness();
    h.poller.start();
    await h.answer("news");
    expect(h.standing).toBe(1);
    h.poller.stop();
    expect(h.standing).toBe(0);
    expect(h.made).toBe(1);
  });

  it("schedules nothing when a tick settles after stop", async () => {
    const h = new Harness();
    h.poller.start();
    h.poller.stop();
    await h.answer("news");
    expect(h.standing).toBe(0);
    expect(h.poller.busy()).toBe(false);
    expect(h.made).toBe(1);
  });

  it("schedules nothing when a failing tick settles after stop", async () => {
    const h = new Harness();
    h.poller.start();
    h.poller.stop();
    await h.fail();
    expect(h.standing).toBe(0);
    expect(h.made).toBe(1);
  });

  it("drops a kick that was waiting on the tick in flight", async () => {
    const h = new Harness();
    h.poller.start();
    h.poller.kick();
    h.poller.stop();
    await h.answer("news");
    expect(h.made).toBe(1);
    expect(h.standing).toBe(0);
  });

  it("polls at once again when started after a stop, once the earlier call has settled", async () => {
    const h = new Harness();
    h.poller.start();
    await h.answer("news");
    h.poller.stop();
    h.poller.start();
    expect(h.made).toBe(2);
  });

  it("does not start a second call on restart while the old one is in flight", async () => {
    const h = new Harness();
    h.poller.start();
    h.poller.stop();
    h.poller.start();
    expect(h.made).toBe(1);
    await h.answer("news");
    expect(h.made).toBe(2);
  });
});

describe("nextDelay", () => {
  it.each([
    [0, 0, 4_000],
    [1, 0, 8_000],
    [2, 0, 15_000],
    [3, 0, 30_000],
    [7, 0, 30_000],
    [0, 1, 8_000],
    [0, 2, 15_000],
    [0, 3, 30_000],
    [0, 9, 30_000],
    [1, 3, 8_000],
    [2, 1, 15_000],
  ])(
    "nextDelay(failures %i, calm steps %i) is %i ms",
    (failures, calmSteps, expected) => {
      expect(nextDelay(failures, calmSteps)).toBe(expected);
    },
  );
});
