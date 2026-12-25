import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import { CommunicationsRoom } from "@/features/communications-app/room";
import {
  REVIEW_CADENCE,
  createCommunicationsTransport,
  currentVersionOf,
  reviewArgs,
} from "@/features/communications-app/transport";
import type { RoomTransport } from "@/features/mcp-apps/room-types";

// The recurring review offer (plan §7, K9) and the transport's words about a stale refusal, in jsdom.

const zero = {
  open_total: 0,
  open_by_attention: {
    needs_reply: 0,
    needs_decision: 0,
    needs_follow_up: 0,
    fyi: 0,
    unknown: 0,
  },
  open_by_responsibility: { me: 0, other: 0, shared: 0, unknown: 0 },
  follow_up_due: 0,
  drafts_ready: 0,
  deferred: 0,
  resolved: 0,
};
const empty = {
  counts: zero,
  items: [],
  next_cursor: null,
  poll_cursor: "c0",
  reviews: [],
};

function mount(
  answers: Record<string, (args: Record<string, unknown>) => unknown>,
  options: { unsupported?: string[] } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: object) => {
      const given = args as Record<string, unknown>;
      calls.push({ name, args: given });
      const answer = answers[name];
      if (!answer) return Promise.reject(new HostToolError("not_found"));
      return Promise.resolve(answer(given)) as Promise<never>;
    }),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
    supportsTool: (name: string) => !options.unsupported?.includes(name),
  };
  render(
    <CommunicationsRoom
      mode="full"
      initial={empty}
      resultId={1}
      transport={transport}
    />,
  );
  return calls;
}

const saveCalls = (calls: { name: string; args: Record<string, unknown> }[]) =>
  calls.filter((call) => call.name === "save_ready_conversation");

afterEach(cleanup);

describe("the recurring review", () => {
  it("is offered in an empty room and saved as a custom ready conversation with its ready-made instruction", async () => {
    const user = userEvent.setup();
    const calls = mount({
      list_ready_conversations: () => ({ items: [] }),
      save_ready_conversation: () => ({ conversation: {}, ignored_nulls: [] }),
      poll_communications: () => ({
        counts: zero,
        cursor: "c1",
        items: [],
        drafts: [],
        removed: [],
        resync: false,
      }),
    });
    await user.click(
      await screen.findByRole("button", {
        name: communicationsSv.reviewButton,
      }),
    );
    await screen.findByText(communicationsSv.reviewDone);
    // The button is gone and the confirmation holds the focus, so the keyboard is not left on nothing.
    expect(
      screen.queryByRole("button", { name: communicationsSv.reviewButton }),
    ).toBeNull();
    expect(document.activeElement?.textContent).toBe(
      communicationsSv.reviewDone,
    );
    const [save] = saveCalls(calls);
    expect(save?.args).toMatchObject({
      changes: {
        title: communicationsSv.reviewTitle,
        kind: "custom",
        instruction: communicationsSv.reviewInstruction,
        ingredients: [],
        cadence: REVIEW_CADENCE,
      },
    });
    expect(saveCalls(calls)).toHaveLength(1);
  });

  it("is not offered when the owner has one already, in either language", async () => {
    mount({
      list_ready_conversations: () => ({
        items: [{ title: communicationsEn.reviewTitle }],
      }),
    });
    await screen.findByText(communicationsSv.firstUseTitle);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: communicationsSv.reviewButton }),
      ).toBeNull(),
    );
  });

  it("is not offered where the host cannot save a ready conversation", async () => {
    mount({}, { unsupported: ["save_ready_conversation"] });
    await screen.findByText(communicationsSv.firstUseTitle);
    expect(
      screen.queryByRole("button", { name: communicationsSv.reviewButton }),
    ).toBeNull();
  });

  it("says when it failed and tries again with the same key, so nothing is saved twice", async () => {
    const user = userEvent.setup();
    let fail = true;
    const calls = mount({
      list_ready_conversations: () => ({ items: [] }),
      save_ready_conversation: () => {
        if (fail) throw new HostToolError("internal_error");
        return { conversation: {}, ignored_nulls: [] };
      },
    });
    await user.click(
      await screen.findByRole("button", {
        name: communicationsSv.reviewButton,
      }),
    );
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      communicationsSv.reviewFailed,
    );
    fail = false;
    await user.click(
      screen.getByRole("button", { name: communicationsSv.reviewButton }),
    );
    await screen.findByText(communicationsSv.reviewDone);
    const keys = saveCalls(calls).map((call) => call.args.idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("has an instruction and a title the tool accepts, in both languages, and sends nothing", () => {
    for (const words of [communicationsSv, communicationsEn]) {
      expect(words.reviewTitle.length).toBeLessThanOrEqual(80);
      expect(words.reviewInstruction.length).toBeLessThanOrEqual(2000);
      expect(words.reviewInstruction).toMatch(/Skicka ingenting|Send nothing/);
    }
    const args = reviewArgs({ title: "T", instruction: "I" }, "key-1") as {
      changes: { cadence: { weekdays: number[] } };
    };
    expect(args.changes.cadence.weekdays).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("the transport and a stale refusal", () => {
  it("reads the current version only when it is a positive whole number", () => {
    const named = Object.assign(
      new HostToolError("conflict", "stale_version"),
      {
        currentVersion: 4,
      },
    );
    expect(currentVersionOf(named)).toBe(4);
    expect(
      currentVersionOf(new HostToolError("conflict", "stale_version")),
    ).toBe(undefined);
    expect(currentVersionOf({ currentVersion: "4" })).toBeUndefined();
    expect(currentVersionOf({ currentVersion: 0 })).toBeUndefined();
    expect(currentVersionOf({ currentVersion: 1.5 })).toBeUndefined();
    expect(currentVersionOf(null)).toBeUndefined();
  });

  it("offers the review only with the tool that saves it", () => {
    const call = vi.fn();
    expect(createCommunicationsTransport(call).review).toBeDefined();
    expect(
      createCommunicationsTransport(
        call,
        (name) => name !== "save_ready_conversation",
      ).review,
    ).toBeUndefined();
    expect(
      createCommunicationsTransport(
        call,
        (name) => name !== "list_ready_conversations",
      ).review?.titles,
    ).toBeUndefined();
  });
});
