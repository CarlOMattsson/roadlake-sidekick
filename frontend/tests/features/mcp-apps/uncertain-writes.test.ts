import { describe, expect, it } from "vitest";

import { settledOf } from "@/features/mcp-apps/operation-status";
import {
  checkUncertain,
  forgetWrite,
  holdsWrites,
  rememberUncertain,
  settleWrite,
  uncertainWrite,
} from "@/features/mcp-apps/uncertain-writes";

// Writes whose answer never came, kept by the object they were about until a check or a read settles them.

const OP = "decide_communication_draft";
const ITEM = "item-1";

function remember(key = "k-1") {
  rememberUncertain({ operation: OP, key, object: ITEM, action: "approve" });
}

describe("open writes", () => {
  it("are kept by operation and object, hold further writes, and are forgotten", () => {
    remember();
    const held = uncertainWrite(OP, ITEM);
    expect(held).toMatchObject({ key: "k-1", state: "unknown" });
    expect(holdsWrites(held)).toBe(true);
    expect(uncertainWrite("write_journal_entry", ITEM)).toBeUndefined();
    expect(uncertainWrite(OP, "item-2")).toBeUndefined();
    forgetWrite(OP, ITEM);
    expect(uncertainWrite(OP, ITEM)).toBeUndefined();
    expect(holdsWrites(undefined)).toBe(false);
  });

  it("keeps one per object: a newer write takes the place of an older one", () => {
    remember("k-1");
    remember("k-2");
    expect(uncertainWrite(OP, ITEM)?.key).toBe("k-2");
  });

  it.each([
    ["recorded", undefined],
    ["unknown", "not_done"],
    ["in_progress", "in_progress"],
  ] as const)("settles by the server's answer %s", async (answer, state) => {
    remember();
    const found = await checkUncertain(OP, ITEM, () =>
      Promise.resolve(settledOf(answer)),
    );
    expect(found).toBe(settledOf(answer));
    expect(uncertainWrite(OP, ITEM)?.state).toBe(state);
    if (state === "not_done")
      expect(holdsWrites(uncertainWrite(OP, ITEM))).toBe(false);
    if (state === "in_progress")
      expect(holdsWrites(uncertainWrite(OP, ITEM))).toBe(true);
  });

  it("stays open when the check cannot be made, and runs one check at a time", async () => {
    remember();
    let fail: (error: Error) => void = () => undefined;
    const running = checkUncertain(
      OP,
      ITEM,
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    expect(uncertainWrite(OP, ITEM)?.checking).toBe(true);
    expect(
      await checkUncertain(OP, ITEM, () => Promise.resolve("recorded")),
    ).toBe("none");
    fail(new Error("offline"));
    expect(await running).toBe("failed");
    expect(uncertainWrite(OP, ITEM)).toMatchObject({
      state: "unknown",
      checking: false,
      checkFailed: true,
    });
  });

  it("leaves a newer write alone when an answer about an older one comes", async () => {
    remember("k-1");
    let answer: (settled: "recorded") => void = () => undefined;
    const running = checkUncertain(
      OP,
      ITEM,
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    remember("k-2");
    answer("recorded");
    await running;
    expect(uncertainWrite(OP, ITEM)).toMatchObject({
      key: "k-2",
      state: "unknown",
    });
    settleWrite(OP, ITEM, "k-1", "recorded");
    expect(uncertainWrite(OP, ITEM)?.key).toBe("k-2");
  });

  it("has nothing to check without an open write", async () => {
    expect(
      await checkUncertain(OP, ITEM, () => Promise.resolve("recorded")),
    ).toBe("none");
  });
});
