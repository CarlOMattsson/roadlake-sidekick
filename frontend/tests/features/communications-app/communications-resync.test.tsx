import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommunicationsRoom } from "@/features/communications-app/room";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { letterInView } from "@tests/helpers/in-view";
import {
  counts,
  draftSummary,
  ids,
  itemRead,
  queue,
  row,
} from "../../e2e/communications-fixtures";

// A poll that says resync (a new day, an attempt that ran out) names no matter, and the queue read after it moves the
// cursor past what happened: the open matter must be read too, or it stands as it was. A fake server on fake timers.

const NOW = new Date("2026-12-02T09:00:00Z");
const TITLE = "Svara om offerten till föreningen";
const REPLY = {
  destination: {
    label: "Anna, e-post",
    provider: "gmail",
    account_label: "Privat",
    delivery_mode: "send",
  },
  recipients: ["Anna Andersson <anna@example.org>"],
  subject: "Offerten",
};
const APPROVED = {
  ...REPLY,
  version: 4,
  state: "approved",
  approval_expires_at: "2026-12-02T20:00:00Z",
};
const attempt = (outcome: string, error_code: string | null) => ({
  id: "019f1000-0000-7000-8000-00000000a001",
  outcome,
  evidence: "agent_reported",
  error_code,
  started_at: "2026-12-02T08:00:00Z",
  outcome_at: "2026-12-02T08:01:00Z",
  drafted_at: null,
  message: null,
});
const SENT = {
  ...REPLY,
  version: 6,
  state: "sent",
  closed_at: "2026-12-02T08:01:00Z",
  deliveries: [attempt("sent", null)],
};
const FAILED = {
  ...REPLY,
  version: 6,
  state: "failed",
  deliveries: [attempt("failed", "connector_unavailable")],
};
type Reply = Record<string, unknown>;

/** The room on a server that says resync to every cursor from before the last change of `day`. */
function room(first: Reply, others: Reply[] = []) {
  const server = {
    reply: first,
    others,
    day: 1,
    listTakes: 0,
    listFails: false,
  };
  const asked = { lists: 0, items: 0, polls: 0 };
  const later = <T,>(value: () => T, ms: number) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value()), ms));
  const list = () => ({
    ...queue,
    items: [
      row({
        draft:
          server.reply.state === "sent" ? null : draftSummary(server.reply),
      }),
      ...server.others,
    ],
    counts: { ...counts, open_total: 1 },
    poll_cursor: `day-${server.day}`,
    issued_at: new Date().toISOString(),
  });
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: { cursor?: string }) => {
      if (name === "get_communications") {
        asked.lists += 1;
        if (server.listFails) return Promise.reject(new Error("down"));
        return later(list, server.listTakes);
      }
      if (name === "get_communication_item") {
        asked.items += 1;
        return Promise.resolve({
          ...itemRead({}, server.reply),
          decisions: ["revoke", "reopen", "approve"],
        });
      }
      if (name === "poll_communications") {
        asked.polls += 1;
        return Promise.resolve({
          counts,
          cursor: `day-${server.day}`,
          items: [],
          drafts: [],
          removed: [],
          resync: args.cursor !== `day-${server.day}`,
        });
      }
      return Promise.reject(new Error(`unexpected ${name}`));
    }) as unknown as RoomTransport["call"],
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
  };
  render(
    <CommunicationsRoom
      mode="full"
      initial={list()}
      resultId={1}
      transport={transport}
      sendMessage={() => Promise.resolve(true)}
    />,
  );
  return { server, asked };
}

const user = () =>
  userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const tab = (visibility: "hidden" | "visible") =>
  act(() => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
    document.dispatchEvent(new Event("visibilitychange"));
  });
const instruct = () =>
  screen.queryByRole("button", { name: "Be Claude skicka" });

/** The line that says where the reply stands. */
const standing = () => document.querySelector(".comm-draft__meta")?.textContent;

async function openReply() {
  await user().click(
    screen.getByRole("button", { name: new RegExp(`^${TITLE}`) }),
  );
  await pass(50);
  const card = screen.queryByRole("button", { name: /^(Svarsutkast|Svar):/ });
  if (card) await user().click(card);
  await pass(1000);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
  letterInView();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the open matter when the poll says to read it all again", () => {
  for (const [what, reply, said] of [
    ["sent", SENT, /^Rapporterat som skickat/],
    ["failed", FAILED, /^Inte skickat/],
  ] as const)
    it(`says that the reply was ${what} while the tab was hidden, and does not offer to have it sent again`, async () => {
      const { server } = room(APPROVED);
      await openReply();
      expect(instruct()).toBeEnabled();
      tab("hidden");
      server.reply = reply;
      server.day = 2;
      tab("visible");
      await pass(100);
      expect(instruct()).toBeNull();
      expect(standing()).toMatch(said);
    });

  it("is read also when another read of the queue took the cursor on", async () => {
    // Another matter's approval ends while the tab is hidden: that alone reads the queue again, and its cursor is of
    // the new day, so no poll after it says what happened.
    const { server } = room(APPROVED, [
      row({
        id: ids.b,
        title: "Bekräfta tid för styrelsemötet",
        draft: draftSummary({
          ...APPROVED,
          item_id: ids.b,
          approval_expires_at: "2026-12-02T09:10:00Z",
        }),
      }),
    ]);
    await openReply();
    server.reply = SENT;
    server.day = 2;
    server.listTakes = 500;
    tab("hidden");
    await pass(15 * 60_000);
    tab("visible");
    await pass(1_000);
    expect(instruct()).toBeNull();
    expect(standing()).toMatch(/^Rapporterat som skickat/);
  });

  it("keeps the text and the recipients that are written and not saved", async () => {
    const { server, asked } = room({ ...REPLY, version: 3, state: "editing" });
    await openReply();
    await user().click(
      screen.getByRole("button", { name: "Ändra mottagare och ämne" }),
    );
    const to = screen.getByLabelText("Till, en adress per rad");
    await user().clear(to);
    await user().type(to, "kim@example.org");
    const before = asked.items;
    server.day = 2;
    await user().type(screen.getByLabelText("Text"), " Mer.");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await pass(200);
    expect(asked.items).toBeGreaterThan(before);
    expect(screen.getByLabelText<HTMLTextAreaElement>("Text").value).toMatch(
      / Mer\.$/,
    );
    expect(screen.getByLabelText("Till, en adress per rad")).toHaveValue(
      "kim@example.org",
    );
  });

  it("lets a read that takes longer than the time between two polls end", async () => {
    const { server, asked } = room(APPROVED);
    await openReply();
    const before = { ...asked };
    server.reply = SENT;
    server.day = 2;
    server.listTakes = 11_000;
    await pass(60_000);
    expect(asked.lists - before.lists).toBe(1);
    expect(asked.items - before.items).toBeLessThanOrEqual(2);
    expect(instruct()).toBeNull();
    // The new cursor is held: the polls go on, and none asks for it all again.
    expect(asked.polls - before.polls).toBeGreaterThan(5);
  });

  it("asks more seldom while the queue cannot be read, and the matter is read all the same", async () => {
    const { server, asked } = room(APPROVED);
    await openReply();
    const before = { ...asked };
    server.reply = SENT;
    server.day = 2;
    server.listFails = true;
    await pass(60_000);
    expect(instruct()).toBeNull();
    expect(asked.lists - before.lists).toBeLessThanOrEqual(5);
  });
});
