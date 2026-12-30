import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { coverageSummary } from "@/features/communications-app/coverage-line";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import { CommunicationsRoom } from "@/features/communications-app/room";
import {
  checkedSince,
  coverageOf,
  sourceUrl,
} from "@/features/communications-app/sources";
import type {
  ContextRow,
  ItemRead,
  ItemRow,
  Review,
} from "@/features/communications-app/transport";
import { momentNow } from "@/features/communications-app/server-clock";
import { useSourceText } from "@/features/communications-app/use-source-text";
import { HostToolError } from "@/features/mcp-apps/bridge";
import type { RoomTransport } from "@/features/mcp-apps/room-types";

// The sources of the Communications room (issue #61, phase 2a): what may be opened, what is covered, and the temporary
// source text that leaves when its time comes. Synthetic data and a fake host transport; not a real Claude host.

const NOW = new Date("2026-12-11T09:00:00Z");
const HOUR = 3_600_000;
const at = (hours: number) =>
  new Date(NOW.getTime() + hours * HOUR).toISOString();
const itemId = "019f1000-0000-7000-8000-00000000c001";
const SECRET = "Hemligt utdrag om priset";

const contextRow = (over: Partial<ContextRow> = {}): ContextRow => ({
  id: "019f1000-0000-7000-8000-00000000f001",
  kind: "excerpt",
  text: SECRET,
  source_kind: "gmail",
  observed_at: at(-1),
  expires_at: at(1),
  ...over,
});
const review = (over: Partial<Review> = {}): Review => ({
  id: "019f1000-0000-7000-8000-00000000f101",
  source_kind: "gmail",
  account_label: "Privat",
  started_at: at(-1),
  window_from: at(-24),
  window_to: at(-1),
  scope_note: null,
  not_accessed_note: null,
  item_count: 1,
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the source link", () => {
  const link = (url: string | null) => sourceUrl({ url });
  it("is an https address and nothing else", () => {
    expect(link("https://mail.google.com/x")?.hostname).toBe("mail.google.com");
    for (const url of [
      null,
      "",
      "http://mail.google.com/x",
      "javascript:alert(1)",
      "data:text/html,x",
      "mailto:a@example.org",
      "inte en adress",
    ])
      expect(link(url)).toBeNull();
    expect(sourceUrl(null)).toBeNull();
  });
});

describe("the coverage", () => {
  const gmail = { source_kind: "gmail", account_label: "Privat" } as const;
  const slack = { source_kind: "slack", account_label: "Arbete" } as const;
  const says = (
    reviews: Review[],
    rows: Pick<ItemRow, "source_kind" | "account_label">[],
    labels = communicationsSv,
  ) => coverageSummary(coverageOf(reviews, rows, NOW), labels, NOW);

  it("names what is not checked, and never says that all is clear", () => {
    expect(says([], [])).toBe("Ingen genomgång gjord än");
    expect(says([], [{ source_kind: "manual", account_label: null }])).toBe(
      "Ingen genomgång gjord än",
    );
    expect(says([], [gmail])).toBe("Gmail inte kontrollerad");
    expect(says([review()], [gmail])).toMatch(/^Gmail kontrollerad idag /);
    expect(says([review()], [gmail, slack])).toBe(
      "1 av 2 källor kontrollerad det senaste dygnet",
    );
    expect(says([review()], [gmail, slack], communicationsEn)).toBe(
      "1 of 2 sources checked in the last 24 hours",
    );
  });
  it("calls a review older than a day old, and one that missed something partial", () => {
    expect(says([review({ started_at: at(-30) })], [])).toMatch(
      /^Gmail senast kontrollerad igår /,
    );
    expect(says([review({ not_accessed_note: "Bilagor" })], [])).toMatch(
      /, delvis$/,
    );
  });
  it("keeps two accounts of one service apart", () => {
    const covered = coverageOf(
      [review()],
      [gmail, { source_kind: "gmail", account_label: "Arbete" }],
      NOW,
    );
    expect(covered.map((one) => [one.account, one.state])).toEqual([
      ["Arbete", "never"],
      ["Privat", "fresh"],
    ]);
  });
  it("is out of date when a matter was checked after the reviews held", () => {
    const row = (last_checked_at: string | null) =>
      [{ source_kind: "gmail", last_checked_at }] as const;
    expect(checkedSince([review()], row(null))).toBe(false);
    expect(checkedSince([review()], row(at(-1)))).toBe(false);
    expect(checkedSince([review()], row(at(0)))).toBe(true);
    expect(checkedSince([], row(at(-1)))).toBe(true);
  });
});

describe("the temporary source text in memory", () => {
  it("goes row by row when each one's time comes", () => {
    const { result } = renderHook(() => useSourceText());
    act(() =>
      result.current.take(
        matter([contextRow(), contextRow({ id: "b", expires_at: at(2) })]),
        momentNow(),
      ),
    );
    expect(result.current.text.rows).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(HOUR));
    expect(result.current.text.rows.map((one) => one.id)).toEqual(["b"]);
    expect(result.current.text.ended).toBe(false);
    act(() => void vi.advanceTimersByTime(HOUR));
    expect(result.current.text).toMatchObject({ rows: [], ended: true });
  });
  it("is never held for an unreadable time, nor more than a day", () => {
    const { result } = renderHook(() => useSourceText());
    const take = (expires_at: string) =>
      act(() =>
        result.current.take(matter([contextRow({ expires_at })]), momentNow()),
      );
    take("snart");
    expect(result.current.text).toMatchObject({ rows: [], ended: false });
    take(at(900));
    expect(result.current.text.rows).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(24 * HOUR));
    expect(result.current.text.rows).toEqual([]);
  });
});

const counts = {
  open_total: 1,
  open_by_attention: {
    needs_reply: 1,
    needs_decision: 0,
    needs_follow_up: 0,
    fyi: 0,
    unknown: 0,
  },
  open_by_responsibility: { me: 1, other: 0, shared: 0, unknown: 0 },
  follow_up_due: 0,
  drafts_ready: 0,
  deferred: 0,
  resolved: 0,
};
const row = (over: Partial<ItemRow> = {}): ItemRow => ({
  turn: "me",
  turn_reason: "set",
  waiting_since: null,
  id: itemId,
  title: "Svara föreningen",
  has_note: false,
  source_kind: "gmail",
  account_label: "Privat",
  last_checked_at: at(-1),
  context_count: 1,
  resolution: null,
  priority_tier: null,
  attention: "needs_reply",
  responsibility: "me",
  state: "open",
  deferred_until: null,
  resolved_at: null,
  follow_up_on: null,
  contact_id: null,
  contact_name: null,
  project_id: null,
  project_title: null,
  task_id: null,
  task_title: null,
  created_by: "assistant",
  version: 1,
  changed_at: at(-1),
  created_at: at(-2),
  draft: null,
  ...over,
});

/** get_communication_item's answer, at the server's time `serverNow`. */
const matter = (
  context: ContextRow[],
  serverNow: string | null = at(0),
  over: Partial<ItemRow> = {},
): ItemRead => ({
  item: {
    ...row(over),
    note: null,
    source_reference: {
      kind: "mail",
      provider: "google_gmail",
      title: "Tråden",
      url: "https://mail.google.com/x",
    },
    context_policy: "temporary",
    context,
  },
  drafts: [],
  ...(serverNow === null ? {} : { server_now: serverNow }),
});

async function openRoom(
  options: {
    context?: ContextRow[];
    /** The server's clock as the matter's answer names it; null: a server that does not say. */
    serverNow?: string | null;
    /** How far the device's clock is from the server's, in hours. */
    deviceOff?: number;
    answers?: Record<string, (args: object) => unknown>;
    tools?: (name: string) => boolean;
    openLink?: RoomTransport["openLink"];
    sendMessage?: (text: string) => Promise<boolean>;
  } = {},
) {
  if (options.deviceOff !== undefined)
    vi.setSystemTime(new Date(at(options.deviceOff)));
  const answers: Record<string, (args: object) => unknown> = {
    poll_communications: () => ({
      counts,
      cursor: "c1",
      items: [],
      drafts: [],
      removed: [],
      resync: false,
    }),
    get_communication_item: () =>
      matter(options.context ?? [contextRow()], options.serverNow),
    ...options.answers,
  };
  const call = vi.fn((name: string, args: object) => {
    const answer = answers[name];
    return answer
      ? (Promise.resolve(answer(args)) as Promise<never>)
      : Promise.reject(new HostToolError("not_found"));
  });
  const updateModelContext = vi.fn(() => Promise.resolve());
  render(
    <CommunicationsRoom
      mode="full"
      initial={{
        counts,
        items: [row()],
        next_cursor: null,
        poll_cursor: "c0",
        reviews: [review()],
      }}
      resultId={1}
      sendMessage={options.sendMessage}
      transport={{
        call,
        supportsTool: options.tools ?? (() => true),
        requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
        updateModelContext,
        openLink: options.openLink,
      }}
    />,
  );
  const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(
    screen.getAllByRole("button", { name: /^Svara föreningen/ })[0]!,
  );
  await settle();
  const source = screen.getByRole("region", { name: "Källa" });
  const unfold = () => {
    const fold = within(source).queryByRole("button", {
      name: /Tillfällig källtext/,
    });
    if (fold?.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
  };
  return { call, updateModelContext, settle, source, unfold };
}

describe("the source in the matter", () => {
  it("shows the text as temporary and lets it go when its time comes, everywhere", async () => {
    const stored = vi.spyOn(Storage.prototype, "setItem");
    const room = await openRoom();
    room.unfold();
    expect(room.source.textContent).toContain(SECRET);
    expect(room.source.textContent).toMatch(/Rensas idag \d\d:\d\d/);
    await act(() => vi.advanceTimersByTimeAsync(HOUR));
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(room.source.textContent).toContain("Källtexten är rensad.");
    for (const spy of [room.updateModelContext, room.call, stored])
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    stored.mockRestore();
  });

  it("draws markup and links from others as words", async () => {
    const text =
      '<script>alert(1)</script> <img src=x onerror="x"> [tryck](https://ond.example/a?b=1)';
    const room = await openRoom({ context: [contextRow({ text })] });
    room.unfold();
    expect(room.source.querySelector("script, img")).toBeNull();
    expect(within(room.source).getAllByRole("link")).toHaveLength(1);
    expect(room.source.textContent).toContain("<script>alert(1)</script>");
    expect(room.source.textContent).not.toContain("a?b=1");
  });

  it("opens the source through the host and says so when the host will not", async () => {
    const openLink = vi.fn(() => Promise.resolve(false));
    const room = await openRoom({ openLink });
    fireEvent.click(
      within(room.source).getByRole("link", { name: /Öppna i Gmail/ }),
    );
    await room.settle();
    expect(openLink).toHaveBeenCalledWith("https://mail.google.com/x");
    expect(within(room.source).getByRole("alert").textContent).toContain(
      "Leta upp tråden i Gmail",
    );
  });

  it("asks Claude for the text with fixed words that name nothing of the matter", async () => {
    const sendMessage = vi.fn(() => Promise.resolve(true));
    const room = await openRoom({ context: [], sendMessage });
    expect(room.source.textContent).toContain("Ingen källtext här just nu");
    fireEvent.click(
      within(room.source).getByRole("button", {
        name: "Be Claude hämta källtexten",
      }),
    );
    await room.settle();
    expect(sendMessage.mock.calls).toEqual([
      ["Hämta källtexten till ärendet jag har öppet i Kommunikation."],
    ]);
    expect(room.source.textContent).toContain("Skickat till Claude");
  });

  it("keeps the text and says so when erasing fails, and tries again with the same key", async () => {
    let fail = true;
    const keys: unknown[] = [];
    const room = await openRoom({
      answers: {
        set_communication_context: (args) => {
          keys.push((args as { idempotency_key: string }).idempotency_key);
          if (fail) throw new HostToolError("unavailable");
          return { action: "cleared", cleared: 1 };
        },
      },
    });
    const erase = async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Fler val för ärendet" }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Rensa källtexten nu" }),
      );
      await room.settle();
    };
    await erase();
    expect(screen.getByRole("alert").textContent).toBe(
      "Källtexten kunde inte rensas. Försök igen.",
    );
    room.unfold();
    expect(room.source.textContent).toContain(SECRET);
    fail = false;
    await erase();
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("offers no erasing where the host lacks the tool", async () => {
    await openRoom({ tools: (name) => name !== "set_communication_context" });
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för ärendet" }),
    );
    expect(
      screen.queryByRole("button", { name: "Rensa källtexten nu" }),
    ).toBeNull();
  });

  it("lets go of the text when the matter is resolved", async () => {
    const room = await openRoom({
      answers: {
        save_communication_items: () => ({
          items: [
            {
              outcome: "updated",
              item: row({
                version: 2,
                state: "resolved",
                resolved_at: at(0),
                context_count: 0,
              }),
            },
          ],
        }),
      },
    });
    room.unfold();
    expect(document.body.innerHTML).toContain(SECRET);
    fireEvent.click(screen.getByRole("button", { name: "Löst" }));
    await room.settle();
    expect(document.body.innerHTML).not.toContain(SECRET);
  });
});

describe("the end of the source text, whatever the device's clock says", () => {
  const shown = () => document.body.innerHTML.includes(SECRET);
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  for (const deviceOff of [-10, 0, 10])
    it(`goes at the server's time with the clock ${deviceOff} h off`, async () => {
      const room = await openRoom({ deviceOff });
      room.unfold();
      expect(shown()).toBe(true);
      await pass(HOUR - 1000);
      expect(shown()).toBe(true);
      await pass(1000);
      expect(shown()).toBe(false);
      expect(room.source.textContent).toContain("Källtexten är rensad.");
    });

  it("goes in time when the clock is set back while it is shown", async () => {
    const room = await openRoom();
    room.unfold();
    vi.setSystemTime(new Date(at(-10)));
    await pass(HOUR);
    expect(shown()).toBe(false);
  });

  it("goes when the view is shown again after a sleep that stopped the timers and the monotonic clock", async () => {
    const room = await openRoom({ deviceOff: -10 });
    room.unfold();
    vi.setSystemTime(new Date(at(-10 + 2)));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(shown()).toBe(false);
  });

  it("goes soon after a sleep that no event tells of", async () => {
    const room = await openRoom();
    room.unfold();
    vi.setSystemTime(new Date(at(2)));
    await pass(30_000);
    expect(shown()).toBe(false);
  });

  it("counts the time the answer took against the text", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const reading = openRoom({
      answers: {
        get_communication_item: () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      },
    }).catch(() => undefined);
    await reading;
    await pass(20 * 60_000);
    answer(matter([contextRow()]));
    await pass(0);
    const fold = screen.getByRole("button", { name: /Tillfällig källtext/ });
    if (fold.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
    expect(shown()).toBe(true);
    await pass(40 * 60_000);
    expect(shown()).toBe(false);
  });

  for (const deviceOff of [-10, 10])
    it(`is shown for minutes at most by a server that names no time, with the clock ${deviceOff} h off`, async () => {
      const room = await openRoom({ deviceOff, serverNow: null });
      room.unfold();
      await pass(5 * 60_000);
      expect(shown()).toBe(false);
      // The view let go of it early; it does not know that the server has erased it.
      expect(room.source.textContent).not.toContain("Källtexten är rensad.");
    });

  it("is gone when the minute it names begins, never after", async () => {
    const room = await openRoom({
      context: [
        contextRow({
          expires_at: new Date(
            NOW.getTime() + 10 * 60_000 + 40_000,
          ).toISOString(),
        }),
      ],
    });
    room.unfold();
    const named = /Rensas idag (\d\d:\d\d)/.exec(room.source.textContent)?.[1];
    expect(named?.slice(-2)).toBe("10");
    await pass(10 * 60_000 - 1);
    expect(shown()).toBe(true);
    await pass(1);
    expect(shown()).toBe(false);
  });
});

describe("a read on its way when the source text is let go", () => {
  const shown = () => document.body.innerHTML.includes(SECRET);

  /** An open matter whose second read is out; `land` answers it with the text as it was before. Later reads: none. */
  async function withReadInFlight(
    answers: Record<string, (args: object) => unknown>,
  ) {
    let reads = 0;
    let news = false;
    let land: (value: unknown) => void = () => undefined;
    const room = await openRoom({
      answers: {
        get_communication_item: () => {
          reads += 1;
          if (reads === 1) return matter([contextRow()]);
          if (reads === 2)
            return new Promise((resolve) => {
              land = resolve;
            });
          return new Promise((resolve) => {
            setTimeout(
              () =>
                resolve(
                  matter([], at(0), { changed_at: at(0), context_count: 0 }),
                ),
              1000,
            );
          });
        },
        poll_communications: () => {
          const items = news ? [row({ changed_at: at(-0.5) })] : [];
          news = false;
          return {
            counts,
            cursor: "c1",
            items,
            drafts: [],
            removed: [],
            resync: false,
          };
        },
        ...answers,
      },
    });
    room.unfold();
    news = true;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(reads).toBe(2);
    expect(shown()).toBe(true);
    const menu = async (name: string) => {
      fireEvent.click(
        screen.getByRole("button", { name: "Fler val för ärendet" }),
      );
      fireEvent.click(screen.getByRole("button", { name }));
      await room.settle();
    };
    return {
      ...room,
      menu,
      reads: () => reads,
      land: async () => {
        land(matter([contextRow()], at(0), { changed_at: at(-0.5) }));
        await room.settle();
      },
    };
  }

  it("does not bring back a text the owner erased", async () => {
    const room = await withReadInFlight({
      set_communication_context: () => ({ action: "cleared", cleared: 1 }),
    });
    await room.menu("Rensa källtexten nu");
    expect(shown()).toBe(false);
    await room.land();
    expect(shown()).toBe(false);
    // What the stopped read was for is read again, after the erasure.
    expect(room.reads()).toBe(3);
  });

  it("does not bring it back when it lands while the erasure is out", async () => {
    let erased: (value: unknown) => void = () => undefined;
    const room = await withReadInFlight({
      set_communication_context: () =>
        new Promise((resolve) => {
          erased = resolve;
        }),
    });
    await room.menu("Rensa källtexten nu");
    await room.land();
    erased({ action: "cleared", cleared: 1 });
    await room.settle();
    expect(shown()).toBe(false);
    expect(room.reads()).toBe(3);
  });

  it("reads the matter again when the erasure failed, since the answer may be what was lost", async () => {
    const room = await withReadInFlight({
      set_communication_context: () => {
        throw new HostToolError("unavailable");
      },
    });
    await room.menu("Rensa källtexten nu");
    expect(room.reads()).toBe(3);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(shown()).toBe(false);
    await room.land();
    expect(shown()).toBe(false);
  });

  it("does not bring it back to a resolved matter", async () => {
    const room = await withReadInFlight({
      save_communication_items: () => ({
        items: [
          {
            outcome: "updated",
            item: row({
              version: 2,
              state: "resolved",
              resolved_at: at(0),
              context_count: 0,
            }),
          },
        ],
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Löst" }));
    await room.settle();
    await room.land();
    expect(shown()).toBe(false);
  });

  it("does not keep it under a matter in the trash, for Ångra to show", async () => {
    const room = await withReadInFlight({
      move_to_trash: () => ({
        kind: "communication_item",
        record_id: itemId,
        version: 7,
      }),
      restore_from_trash: () => ({
        kind: "communication_item",
        record_id: itemId,
        version: 8,
      }),
    });
    await room.menu("Flytta till papperskorgen");
    await room.land();
    fireEvent.click(screen.getByRole("button", { name: "Ångra" }));
    await room.settle();
    expect(screen.getByRole("region", { name: "Källa" })).toBeTruthy();
    const fold = screen.queryByRole("button", { name: /Tillfällig källtext/ });
    if (fold) fireEvent.click(fold);
    expect(shown()).toBe(false);
  });
});
