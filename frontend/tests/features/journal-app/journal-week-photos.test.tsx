// The week view's photos: a small strip under each day's entries, read as it comes into sight, and the viewer it
// opens. A simulated host: the transport is a mock, so this is not a proof in the real Claude or Android host.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JournalRoom } from "@/features/journal-app/room";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { day, entry } from "@tests/helpers/journal-app-fixtures";

// Wednesday 18 November 2026.
const TODAY = "2026-11-18";
const MONDAY = "2026-11-16";
const ids = Array.from(
  { length: 6 },
  (_, n) => `019f0000-0000-7000-8000-0000000000a${n}`,
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  document.head.innerHTML = '<meta name="sidekick-app-locale" content="en">';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
});

const LATER = "019f0000-0000-7000-8000-0000000000b0";

/** Monday has six photos and nothing else; today has an entry, and the photos `today` names. */
function weekHost({ today = [] as string[] } = {}) {
  const trashed = new Set<string>();
  const call = vi.fn<(name: string, args?: object) => Promise<unknown>>(
    (name, args) => {
      const sent = (args ?? {}) as {
        journal_date?: string;
        photo_id?: string;
        size?: string;
      };
      if (name === "get_journal_day") {
        const date = sent.journal_date ?? TODAY;
        const listed = date === MONDAY ? ids : date === TODAY ? today : [];
        const held = listed.filter((id) => !trashed.has(id));
        return Promise.resolve({
          ...day(date, date === TODAY ? [entry] : []),
          day_attachments: { count: held.length, ids: held },
        });
      }
      if (name === "list_journal_entries")
        return Promise.resolve({ items: [] });
      if (name === "get_journal_photo")
        return Promise.resolve({
          photo: {
            id: sent.photo_id,
            alt_text: `Photo of ${sent.photo_id?.slice(-2)}`,
            journal_date: MONDAY,
            height: 1536,
            width: 2048,
            version: 1,
          },
          size: sent.size,
          data: "/9j/4AAQ",
        });
      if (name === "trash_journal_photo") {
        trashed.add(sent.photo_id ?? "");
        return Promise.resolve({
          id: sent.photo_id,
          in_trash: true,
          version: 2,
        });
      }
      return Promise.reject(new Error(`unexpected ${name}`));
    },
  );
  const transport = {
    call,
    requestDisplayMode: vi.fn().mockResolvedValue("fullscreen"),
    updateModelContext: vi.fn().mockResolvedValue(undefined),
  } as unknown as RoomTransport;
  return { call, transport };
}

const readsOf = (call: ReturnType<typeof weekHost>["call"]) =>
  call.mock.calls
    .filter(([name]) => name === "get_journal_photo")
    .map(([, args]) => (args as { photo_id: string }).photo_id);

async function openWeek(transport: RoomTransport) {
  render(<JournalRoom mode="full" transport={transport} />);
  await userEvent.click(await screen.findByRole("button", { name: "Week" }));
  return screen.findByRole("region", { name: /Monday/ });
}

describe("the week's photos", () => {
  it("lists a day with only photos, with three tiles and the number of the rest", async () => {
    const { call, transport } = weekHost();
    const monday = await openWeek(transport);

    expect(within(monday).getAllByRole("listitem")).toHaveLength(4);
    expect(
      within(monday).getByRole("button", { name: "3 more photos" }),
    ).toHaveTextContent("+3");
    // Only what the strip draws is read.
    await waitFor(() => expect(readsOf(call)).toEqual(ids.slice(0, 4)));
  });

  it("reads the thumbnails only when the day comes into sight", async () => {
    // One observer per day's row.
    const arrivals: (() => void)[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
          arrivals.push(() => seen([{ isIntersecting: true }]));
        }
        observe() {}
        disconnect() {}
      },
    );
    const { call, transport } = weekHost();
    const monday = await openWeek(transport);
    expect(within(monday).getAllByRole("listitem")).toHaveLength(4);
    expect(readsOf(call)).toEqual([]);

    act(() => arrivals.forEach((arrive) => arrive()));
    await waitFor(() => expect(readsOf(call)).toHaveLength(4));
  });

  it("opens the viewer on a tile and removes there, with Undo under the day", async () => {
    const { transport } = weekHost();
    const monday = await openWeek(transport);
    await userEvent.click(
      await within(monday).findByRole("button", { name: "Photo of a0" }),
    );
    expect(await screen.findByText(/1 of 6/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    const remove = screen.getByRole("button", { name: "Remove photo" });
    await waitFor(() => expect(remove).toBeEnabled());
    await userEvent.click(remove);

    expect(await screen.findByRole("button", { name: "Undo" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Photo of a0" })).toBeNull();
    expect(screen.getByRole("button", { name: "2 more photos" })).toBeVisible();
  });

  it("gives the focus to the Undo of the day removed from, not to another day's", async () => {
    const { transport } = weekHost({ today: [LATER] });
    await openWeek(transport);
    const day = (name: RegExp) => screen.getByRole("region", { name });
    const removeFrom = async (name: RegExp, photo: string) => {
      await userEvent.click(
        await within(day(name)).findByRole("button", { name: photo }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "More options" }),
      );
      const remove = screen.getByRole("button", { name: "Remove photo" });
      await waitFor(() => expect(remove).toBeEnabled());
      await userEvent.click(remove);
      await waitFor(() =>
        expect(
          within(day(name)).getByRole("button", { name: "Undo" }),
        ).toHaveFocus(),
      );
    };

    await removeFrom(/Wednesday/, "Photo of b0");
    // Wednesday's Undo still stands, later on the page than Monday's.
    await removeFrom(/Monday/, "Photo of a0");
  });
});
