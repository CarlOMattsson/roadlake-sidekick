import { draftNotice } from "@/features/communications-app/draft-state";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CommunicationsTransport,
  Decision,
  Draft,
  DraftSummary,
  ItemRead,
} from "@/features/communications-app/transport";
import { useDraftEditor } from "@/features/communications-app/use-draft-editor";
import { useOpenItem } from "@/features/communications-app/use-open-item";
import { HostToolError } from "@/features/mcp-apps/bridge";
import type { OperationStatus } from "@/features/mcp-apps/operation-status";
import { delivery, draftRecord, summaryOf } from "./draft-fixtures";

// The owner's decision about a reply (ADR-015 §3), from the tap to what the room shows: one at a time, for the digest on
// screen, under a key of its own, and never shown as made before the draft itself says so. The server is a fake that
// holds one draft; synthetic text.

const ITEM = "019f1000-0000-7000-8000-00000000c001";
const ALL: readonly Decision[] = ["approve", "revoke", "reopen"];
const NOW = "2026-12-11T09:00:00Z";
const approved = {
  state: "approved",
  version: 4,
  approval_expires_at: "2026-12-12T09:00:00Z",
} as const;
const after = (minutes: number) =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

type Decide = (
  draft: { id: string; digest: string },
  decision: Decision,
  key: string,
) => Promise<DraftSummary>;

/** A server holding `server.draft`, and the room's two hooks on it. */
function open(
  first: Draft,
  decide: Decide,
  status?: (key: string) => Promise<OperationStatus>,
) {
  const server = {
    draft: first,
    now: NOW,
    decisions: ALL as readonly Decision[] | undefined,
    offline: false,
  };
  const reads = vi.fn();
  const decided = vi.fn(decide);
  const api = {
    item: () => {
      reads();
      return server.offline
        ? Promise.reject(new Error("offline"))
        : Promise.resolve({
            item: { id: ITEM, context: [] },
            server_now: server.now,
            drafts: [server.draft],
            decisions: server.decisions,
          } as unknown as ItemRead);
    },
    decide: decided,
    ...(status ? { decisionStatus: vi.fn(status) } : {}),
    saveDraft: vi.fn(() => Promise.reject(new Error("unused"))),
  } as unknown as CommunicationsTransport;
  const view = renderHook(() => {
    const matter = useOpenItem(api, ITEM, () => undefined);
    const draft = useDraftEditor({
      api,
      itemId: ITEM,
      read: matter.read,
      clock: matter.clock,
      reload: matter.reload,
      onSaved: () => undefined,
    });
    return { matter, draft };
  });
  const editor = () => view.result.current.draft.editor;
  return {
    server,
    reads,
    decided,
    editor,
    check: () => view.result.current.draft.check,
    uncertain: () => view.result.current.draft.uncertain,
    close: () => view.unmount(),
    checkDecision: () => act(() => view.result.current.draft.checkDecision()),
    retryDecision: () => act(() => view.result.current.draft.retryDecision()),
    behind: () => view.result.current.matter.behind,
    reload: () => act(() => view.result.current.matter.reload()),
    tap: (decision: Decision = "approve") =>
      act(() => view.result.current.draft.decide(decision)),
    ready: () => waitFor(() => expect(editor().server).not.toBeNull()),
    /** The decision has been answered and the matter read again after it. */
    settled: () =>
      waitFor(() => {
        expect(editor().deciding).toBeNull();
        expect(editor().stale).toBe(false);
      }),
  };
}

const refusal = (code: string, reason?: string, version?: number) =>
  Promise.reject(new HostToolError(code, reason, version));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(NOW) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a decision about the reply", () => {
  it("approves the digest on screen and shows it as approved when the draft says so", async () => {
    const room = open(draftRecord(), () => {
      room.server.draft = draftRecord(approved);
      return Promise.resolve(summaryOf(room.server.draft));
    });
    await room.ready();
    room.tap();
    expect(room.editor().deciding).toBe("approve");
    expect(room.editor().server?.state).toBe("ready_for_review");
    await room.settled();
    expect(room.decided).toHaveBeenCalledTimes(1);
    expect(room.decided.mock.calls[0]?.slice(0, 2)).toMatchObject([
      { id: draftRecord().id, digest: draftRecord().digest },
      "approve",
    ]);
    expect(room.editor()).toMatchObject({ refused: null, notice: null });
    expect(room.editor().server?.state).toBe("approved");
  });

  it.each([
    ["approve", {}],
    ["revoke", approved],
    ["reopen", { state: "failed", version: 6 }],
  ] as const)(
    "does not show %s as made when the answer's draft is not in that state",
    async (decision, held) => {
      // An answer is no proof: the draft it carries is what counts.
      const draft = draftRecord(held);
      const room = open(draft, () => Promise.resolve(summaryOf(draft)));
      await room.ready();
      room.tap(decision);
      await room.settled();
      expect(room.editor().server?.state).toBe(draft.state);
      expect(room.editor().refused).toBe(decision);
    },
  );

  it("gives every tap a key of its own, also for the same decision about the same text", async () => {
    const room = open(draftRecord(), () => refusal("internal"));
    await room.ready();
    room.tap();
    await room.settled();
    room.tap();
    await room.settled();
    const keys = room.decided.mock.calls.map((call) => call[2]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("makes one decision of a double tap", async () => {
    const room = open(draftRecord(), () => new Promise(() => undefined));
    await room.ready();
    room.tap();
    room.tap();
    expect(room.decided).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["confirmation_declined", "declined"],
    ["confirmation_unavailable", "no_lock"],
  ] as const)(
    "keeps the copy and reads nothing again when the phone's confirmation refuses (%s)",
    async (code, confirmation) => {
      const room = open(draftRecord(), () => refusal(code));
      await room.ready();
      const reads = room.reads.mock.calls.length;
      room.tap();
      await waitFor(() => expect(room.editor().deciding).toBeNull());
      expect(room.editor()).toMatchObject({
        confirmation,
        refused: null,
        stale: false,
      });
      expect(room.reads.mock.calls).toHaveLength(reads);
      expect(room.decided).toHaveBeenCalledTimes(1);

      // The next tap is a new try: the sentence goes while it is on its way.
      room.tap();
      expect(room.editor().confirmation).toBeNull();
      await waitFor(() =>
        expect(room.editor().confirmation).toBe(confirmation),
      );
    },
  );

  it("reads the matter after a lost answer, which says whether the approval was saved", async () => {
    const room = open(draftRecord(), () => {
      room.server.draft = draftRecord(approved);
      return Promise.reject(new Error("the answer was lost"));
    });
    await room.ready();
    room.tap();
    await room.settled();
    expect(room.editor().server?.state).toBe("approved");
    expect(room.editor().refused).toBeNull();
  });

  it("keeps the old copy from being decided on when the matter cannot be read after a lost answer", async () => {
    const room = open(draftRecord(), () => {
      room.server.offline = true;
      return Promise.reject(new Error("offline"));
    });
    await room.ready();
    room.tap();
    await waitFor(() => expect(room.behind()).toBe(true));
    expect(room.editor()).toMatchObject({ refused: "approve", stale: true });
    room.tap();
    expect(room.decided).toHaveBeenCalledTimes(1);

    room.server.offline = false;
    room.reload();
    await room.settled();
    expect(room.behind()).toBe(false);
    expect(room.editor().refused).toBe("approve");
  });

  it("asks the server whether a lost decision was recorded, and reads the matter again when it was", async () => {
    const room = open(
      draftRecord(),
      () => {
        room.server.draft = draftRecord(approved);
        room.server.offline = true;
        return Promise.reject(new Error("the answer was lost"));
      },
      () => Promise.resolve("recorded"),
    );
    await room.ready();
    room.tap();
    await waitFor(() => expect(room.behind()).toBe(true));
    room.server.offline = false;
    room.checkDecision();
    await room.settled();
    expect(room.editor().server?.state).toBe("approved");
    expect(room.behind()).toBe(false);
  });

  it("sends the same decision again with the same key when the server says nothing was recorded", async () => {
    let answer: OperationStatus = "in_progress";
    const room = open(
      draftRecord(),
      () => {
        room.server.offline = true;
        return room.decided.mock.calls.length === 1
          ? Promise.reject(new Error("the answer was lost"))
          : Promise.resolve(summaryOf(draftRecord(approved)));
      },
      () => Promise.resolve(answer),
    );
    await room.ready();
    room.tap();
    await waitFor(() => expect(room.behind()).toBe(true));

    room.checkDecision();
    await waitFor(() => expect(room.check()).toBe("in_progress"));
    answer = "unknown";
    room.checkDecision();
    await waitFor(() => expect(room.check()).toBe("unknown"));

    room.retryDecision();
    await waitFor(() => expect(room.decided).toHaveBeenCalledTimes(2));
    expect(room.decided.mock.calls[1]?.[2]).toBe(
      room.decided.mock.calls[0]?.[2],
    );
    expect(room.check()).toBe("idle");
  });

  it("keeps a lost approval with the matter: opened again, nothing can be approved until a check tells", async () => {
    const status = vi.fn(() => Promise.resolve<OperationStatus>("recorded"));
    const room = open(
      draftRecord(),
      () => Promise.reject(new Error("the answer was lost")),
      status,
    );
    await room.ready();
    room.tap();
    await room.settled();
    // The read after it shows the draft as before: whether the approval was recorded is still open.
    expect(room.uncertain()).toMatchObject({
      operation: "decide_communication_draft",
      object: ITEM,
      action: "approve",
      state: "unknown",
    });
    const key = room.decided.mock.calls[0]?.[2];
    room.close();

    const again = open(
      draftRecord(),
      () => Promise.resolve(summaryOf(draftRecord(approved))),
      status,
    );
    await again.ready();
    expect(again.uncertain()?.key).toBe(key);
    again.tap();
    expect(again.decided).not.toHaveBeenCalled();

    again.server.draft = draftRecord(approved);
    again.checkDecision();
    await waitFor(() => expect(again.uncertain()).toBeUndefined());
    expect(status).toHaveBeenCalledWith(key);
    await waitFor(() => expect(again.editor().server?.state).toBe("approved"));
    expect(again.decided).not.toHaveBeenCalled();
  });

  it("without a status question, a read never says a lost approval was not made; Check status reads again after a pause", async () => {
    const room = open(draftRecord(), () =>
      Promise.reject(new Error("the answer was lost")),
    );
    await room.ready();
    room.tap();
    await room.settled();
    // The read after it shows the draft as before: that could be a write still on its way, so the outcome stays open.
    expect(room.uncertain()?.state).toBe("unknown");
    const reads = room.reads.mock.calls.length;
    room.checkDecision();
    await waitFor(() => expect(room.uncertain()?.state).toBe("not_done"));
    expect(room.reads.mock.calls.length).toBeGreaterThan(reads);
  });

  it("lets only a newer copy of the draft settle a lost approval as recorded", async () => {
    const room = open(draftRecord(), () => {
      room.server.offline = true;
      return Promise.reject(new Error("the answer was lost"));
    });
    await room.ready();
    room.tap();
    await waitFor(() => expect(room.behind()).toBe(true));
    // A read with the same version (one already on its way, say) settles nothing; a newer one does.
    room.server.offline = false;
    room.reload();
    await room.settled();
    expect(room.uncertain()?.state).toBe("unknown");
    room.server.draft = draftRecord(approved);
    room.reload();
    await waitFor(() => expect(room.uncertain()).toBeUndefined());
  });

  it("reads the matter when the phone is refused the status question (403), and it moved on", async () => {
    const room = open(
      draftRecord(),
      () => Promise.reject(new Error("the answer was lost")),
      () => Promise.reject(new HostToolError("forbidden")),
    );
    await room.ready();
    room.tap();
    await room.settled();
    expect(room.uncertain()?.state).toBe("unknown");
    room.server.draft = draftRecord(approved);
    room.checkDecision();
    await waitFor(() => expect(room.uncertain()).toBeUndefined());
  });

  it("leaves the decision open when the status question fails for another reason", async () => {
    const room = open(
      draftRecord(),
      () => Promise.reject(new Error("the answer was lost")),
      () => Promise.reject(new Error("offline")),
    );
    await room.ready();
    room.tap();
    await room.settled();
    room.checkDecision();
    await waitFor(() => expect(room.uncertain()?.checkFailed).toBe(true));
    // Whether it was recorded is as open as before: the matter read again, at the same version, does not say it was not.
    expect(room.uncertain()?.state).toBe("unknown");
  });

  it("shows the new text and asks for a new tap when the draft changed in between", async () => {
    const changed = draftRecord({
      version: 4,
      digest: "b".repeat(64),
      body: "En helt annan text.",
    });
    const room = open(draftRecord(), () => {
      room.server.draft = changed;
      return refusal("conflict", undefined, 4);
    });
    await room.ready();
    room.tap();
    await room.settled();
    expect(room.decided).toHaveBeenCalledTimes(1);
    expect(room.editor()).toMatchObject({
      body: "En helt annan text.",
      notice: "interrupted",
    });
    expect(room.editor().server?.state).toBe("ready_for_review");
  });

  it.each([
    [
      "approve",
      {},
      { state: "delivery_pending", version: 5, updated_at: NOW },
      null,
    ],
    ["approve", {}, { state: "ready_for_review", version: 5 }, null],
    ["revoke", approved, { state: "editing", version: 6 }, null],
    ["reopen", { state: "failed", version: 6 }, { version: 8 }, null],
    ["approve", {}, {}, "approve"],
  ] as const)(
    "reads the matter again when %s is refused because the draft has moved on",
    async (decision, held, now, refused) => {
      const room = open(draftRecord(held), () => {
        room.server.draft = draftRecord({ ...held, ...now });
        return refusal("conflict", "stale_version", room.server.draft.version);
      });
      await room.ready();
      room.tap(decision);
      await room.settled();
      expect(room.decided).toHaveBeenCalledTimes(1);
      expect(room.reads).toHaveBeenCalledTimes(2);
      expect(room.editor().server).toMatchObject({
        state: room.server.draft.state,
        version: room.server.draft.version,
      });
      // Another version says by itself how it went; the same one is said not to be decided.
      expect(room.editor().refused).toBe(refused);
    },
  );

  it("asks once more with a fresh proof when the old one had run out and the text is the same", async () => {
    let asked = 0;
    const room = open(draftRecord(), () => {
      asked += 1;
      if (asked === 1) return refusal("forbidden", "app_only");
      room.server.draft = draftRecord(approved);
      return Promise.resolve(summaryOf(room.server.draft));
    });
    await room.ready();
    room.tap();
    await room.settled();
    expect(asked).toBe(2);
    expect(room.editor().server?.state).toBe("approved");
  });

  it("does not ask again when the text is another than the owner saw", async () => {
    const room = open(draftRecord(), () => {
      room.server.draft = draftRecord({
        version: 4,
        digest: "b".repeat(64),
        body: "Ny text",
      });
      return refusal("forbidden", "app_only");
    });
    await room.ready();
    room.tap();
    await room.settled();
    expect(room.decided).toHaveBeenCalledTimes(1);
    expect(room.editor().notice).toBe("changed");
  });
});

describe("what ends by itself, on the server's time", () => {
  it("takes the approval away after its 24 hours though this device's clock is a week behind", async () => {
    vi.setSystemTime(new Date("2026-12-04T09:00:00Z"));
    const room = open(
      draftRecord({ ...approved, approval_expires_at: after(5) }),
      () => refusal("internal"),
    );
    await room.ready();
    room.server.draft = draftRecord({
      version: 4,
      approval_lapsed_at: after(5),
    });
    room.server.now = after(5);
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    expect(room.editor().server?.state).toBe("approved");
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await room.settled();
    expect(room.editor().server?.state).toBe("ready_for_review");
    expect(room.editor().server?.lapsedAt).toBe(after(5));
    expect(draftNotice(room.editor(), room.editor().server!)).toBe("lapsed");
  });

  it("reads the matter again when an attempt has gone ten minutes without a report", async () => {
    const waiting = draftRecord({
      state: "delivery_pending",
      version: 5,
      updated_at: NOW,
      deliveries: [delivery({ started_at: NOW })],
    });
    const room = open(waiting, () => refusal("internal"));
    await room.ready();
    expect(room.reads).toHaveBeenCalledTimes(1);
    room.server.draft = {
      ...waiting,
      state: "delivery_unknown",
      deliveries: [
        delivery({
          started_at: NOW,
          outcome: "unknown",
          outcome_at: after(10),
          error_code: "timeout",
        }),
      ],
    };
    room.server.now = after(10);
    await act(() => vi.advanceTimersByTimeAsync(9 * 60_000));
    expect(room.editor().server?.state).toBe("delivery_pending");
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    await room.settled();
    expect(room.reads).toHaveBeenCalledTimes(2);
    expect(room.editor().server?.state).toBe("delivery_unknown");
    expect(room.editor().server?.decisions).toContain("reopen");
  });
});
