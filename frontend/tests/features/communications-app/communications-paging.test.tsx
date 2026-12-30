import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import { CommunicationsRoom } from "@/features/communications-app/room";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { draftRecord, summaryOf } from "./draft-fixtures";

// The queue's further pages, against a host that answers as the server does: a cursor is good only with the very
// arguments it was given for.

const uuid = (n: number) =>
  `019f1000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function row(n: number, state = "open") {
  return {
    id: uuid(n),
    title: `Ärende ${n}`,
    has_note: false,
    source_kind: "manual",
    account_label: null,
    last_checked_at: null,
    context_count: 0,
    attention: "needs_reply",
    responsibility: "me",
    state,
    deferred_until: state === "deferred" ? "2026-12-24" : null,
    resolved_at: null,
    follow_up_on: null,
    contact_id: null,
    project_id: null,
    task_id: null,
    created_by: "assistant",
    version: 1,
    changed_at: new Date(
      Date.parse("2026-12-01T09:00:00Z") - n * 60_000,
    ).toISOString(),
    created_at: "2026-11-01T08:00:00Z",
    draft: null as unknown,
  };
}

const PAGE = 25;
type Args = { states?: string[]; cursor?: string };

/** get_communications over `rows`: pages of 25, and a cursor that answers only to the states it was made for. */
function serverWith(rows: ReturnType<typeof row>[]) {
  const open = rows.filter((one) => one.state === "open").length;
  const deferred = rows.filter((one) => one.state === "deferred").length;
  return ({ states = ["deferred", "open"], cursor }: Args) => {
    const key = [...states].sort().join(",");
    const [made, from] = cursor?.split(":") ?? [key, "0"];
    if (made !== key) throw new HostToolError("validation_error");
    const at = Number(from);
    const all = rows.filter((one) => states.includes(one.state));
    return {
      counts: {
        open_total: open,
        open_by_attention: {
          needs_reply: open,
          needs_decision: 0,
          needs_follow_up: 0,
          fyi: 0,
          unknown: 0,
        },
        open_by_responsibility: { me: open, other: 0, shared: 0, unknown: 0 },
        follow_up_due: 0,
        drafts_ready: 0,
        deferred,
        resolved: 0,
      },
      items: all.slice(at, at + PAGE),
      next_cursor: all.length > at + PAGE ? `${key}:${at + PAGE}` : null,
      poll_cursor: "c0",
      issued_at: "2026-12-01T10:00:00Z",
      reviews: [],
      priorities: null,
    };
  };
}

function setup(
  initial: unknown,
  answers: Record<string, (args: Record<string, unknown>) => unknown>,
) {
  const lists: Args[] = [];
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: object) => {
      if (name === "get_communications") lists.push(args);
      const answer = answers[name];
      if (!answer) return new Promise<never>(() => undefined);
      return new Promise<unknown>((resolve) =>
        resolve(answer(args as Record<string, unknown>)),
      ) as Promise<never>;
    }),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
  };
  render(
    <CommunicationsRoom
      mode="full"
      initial={initial}
      resultId={1}
      transport={transport}
    />,
  );
  return { lists };
}

const many = (n: number) => Array.from({ length: n }, (_, at) => row(at + 1));
const drawn = () => document.querySelectorAll("li[data-item]").length;
const more = () => screen.queryByRole("button", { name: "Visa fler" });

/** A group on a phone draws its first five rows until all are asked for. */
async function wholeGroup(user: ReturnType<typeof userEvent.setup>) {
  const all = screen.queryByRole("button", { name: /^Visa \d+ till$/ });
  if (all) await user.click(all);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("more of the queue", () => {
  it("reads every open matter when the opening answer was to another question", async () => {
    const user = userEvent.setup();
    const list = serverWith(many(60));
    const { lists } = setup(list({}), { get_communications: list });
    await wholeGroup(user);
    expect(drawn()).toBe(25);
    await user.click(more()!);
    await waitFor(() => expect(drawn()).toBe(50));
    await user.click(more()!);
    await waitFor(() => expect(drawn()).toBe(60));
    expect(more()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    // A cursor goes only with the filter it was given for; the opening answer's own is never used.
    expect(lists).toEqual([
      { states: ["open"] },
      { states: ["open"], cursor: "open:25" },
      { states: ["open"], cursor: "open:50" },
    ]);
  });

  it("offers more only when open matters are left, and keeps the later ones out of Open", async () => {
    const user = userEvent.setup();
    // The opening answer holds open and later matters together: 8 open among the first 25, and more pages of later.
    const list = serverWith(
      Array.from({ length: 40 }, (_, at) =>
        row(at + 1, at < 8 ? "open" : "deferred"),
      ),
    );
    setup(list({}), { get_communications: list });
    await wholeGroup(user);
    expect(drawn()).toBe(8);
    expect(more()).toBeNull();
  });

  it("keeps the rows shown, and the page just asked for, when the queue is read again", async () => {
    const user = userEvent.setup();
    const list = serverWith(many(90));
    let resync = false;
    let hold: (() => void) | undefined;
    let held = false;
    setup(list({ states: ["open"] }), {
      get_communications: (args) => {
        // The owner's first page waits until the poll has asked for the queue again.
        if (held) return list(args);
        held = true;
        return new Promise((resolve) => {
          hold = () => resolve(list(args));
        });
      },
      poll_communications: () => {
        const answer = {
          counts: list({}).counts,
          cursor: "c1",
          items: [],
          drafts: [],
          removed: [],
          resync,
        };
        resync = false;
        return answer;
      },
    });
    await user.click(more()!);
    resync = true;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(drawn()).toBe(50));
    hold?.();
    resync = true;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(resync).toBe(false));
    await act(() => Promise.resolve());
    expect(drawn()).toBe(50);
    await user.click(more()!);
    await waitFor(() => expect(drawn()).toBe(75));
  });

  it("says that more could not be read, and tries again", async () => {
    const user = userEvent.setup();
    const list = serverWith(many(30));
    let down = true;
    setup(list({}), {
      get_communications: (args) => {
        if (down) throw new HostToolError("unavailable");
        return list(args);
      },
    });
    await wholeGroup(user);
    await user.click(more()!);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att hämta fler.",
    );
    expect(drawn()).toBe(25);
    down = false;
    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    await waitFor(() => expect(drawn()).toBe(30));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that another tab could not be read, stays on the one shown, and tries that one again", async () => {
    const user = userEvent.setup();
    const list = serverWith([row(1), row(2, "deferred")]);
    let down = true;
    const { lists } = setup(list({ states: ["open"] }), {
      get_communications: (args) => {
        if (down) throw new HostToolError("unavailable");
        return list(args);
      },
    });
    await user.click(screen.getByRole("button", { name: /^Senare/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att hämta listan.",
    );
    expect(screen.getByText("Ärende 1")).toBeInTheDocument();
    down = false;
    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    await screen.findByText("Ärende 2");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(lists).toEqual([{ states: ["deferred"] }, { states: ["deferred"] }]);
  });
});

describe("a matter that goes to the trash while its approved draft is open", () => {
  it("says where it is and leads back to the list, not that the approval ran out", async () => {
    const user = userEvent.setup();
    const matter = row(1);
    const draft = draftRecord({
      item_id: matter.id,
      state: "approved",
      approval_expires_at: "2026-12-02T09:00:00Z",
    });
    matter.draft = summaryOf(draft);
    let trashed = false;
    const list = serverWith([matter]);
    setup(list({ states: ["open"] }), {
      get_communications: list,
      poll_communications: () => ({
        counts: list({}).counts,
        cursor: "c1",
        items: [],
        drafts: [],
        removed: trashed ? [matter.id] : [],
        resync: false,
      }),
      get_communication_item: () => {
        if (trashed) throw new HostToolError("not_found");
        return {
          item: { ...matter, note: null },
          drafts: [draft],
          server_now: "2026-12-01T10:00:00Z",
        };
      },
    });
    await user.click(screen.getByRole("button", { name: /^Ärende 1/ }));
    // A matter that is about its reply opens on the reply.
    await waitFor(() =>
      expect(document.querySelector(".comm-draft")).not.toBeNull(),
    );
    trashed = true;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await screen.findByText("Ärendet ligger i papperskorgen");
    expect(document.body).not.toHaveTextContent(/24 timmar/);
    expect(document.querySelector(".comm-draft")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Till listan" }));
    expect(screen.queryByText("Ärendet ligger i papperskorgen")).toBeNull();
    expect(screen.getByRole("button", { name: /^Öppna/ })).toBeInTheDocument();
  });
});
