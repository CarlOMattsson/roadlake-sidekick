import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JournalView } from "@/features/journal-app/journal-view";
import { journalEn } from "@/features/journal-app/labels";
import {
  draftsOf,
  journalDraftCount,
  putDraft,
  resetDraftsForTest,
} from "@/features/journal-app/draft-store";
import type {
  JournalDay,
  JournalEntry,
  JournalFrame,
  JournalTransport,
} from "@/features/journal-app/transport";
import type {
  TextKeeper,
  OfflineSupport,
} from "@/features/mcp-apps/room-types";

const DAY = "2026-10-24";
// Words that must never be found anywhere but in the encrypted store's hand.
const SECRET_TITLE = "Hemlig rubrik 7f3a";
const SECRET_TEXT = "Det här får bara finnas krypterat 9c1e.";

function emptyDay(date: string): JournalDay {
  return {
    journal_date: date,
    entries: [],
    next_cursor: null,
    summary: { journal_date: date, exists: false, status: null, content: null },
  };
}
const dayRoot: JournalFrame = { kind: "day", page: emptyDay(DAY) };

const savedEntry: JournalEntry = {
  id: "019f0000-0000-7000-8000-0000000000e9",
  source_id: "019f0000-0000-7000-8000-0000000000s9",
  journal_date: DAY,
  occurred_at: null,
  title: SECRET_TITLE,
  summary: null,
  key_points: [],
  project_ids: [],
  task_ids: [],
  contact_ids: [],
  tags: [],
  archived: false,
  version: 1,
};

/** The phone's encrypted store as the page sees it: what it was handed, and what it gives back. */
function keeper(kept?: string) {
  let text = kept;
  const store = {
    read: vi.fn(() => Promise.resolve(text)),
    keep: vi.fn((next: string) => {
      text = next === "" ? undefined : next;
      return Promise.resolve(true);
    }),
  } satisfies TextKeeper;
  return store;
}

function offline(journalDrafts?: TextKeeper): OfflineSupport {
  return {
    readAt: () => undefined,
    queuedPurchases: () => Promise.resolve(new Map()),
    onQueueChanged: () => () => undefined,
    ...(journalDrafts ? { journalDrafts } : {}),
  };
}

function transport(extra: Partial<JournalTransport>): JournalTransport {
  return {
    getDay: vi.fn().mockResolvedValue(emptyDay(DAY)),
    getEntry: vi.fn(),
    getSource: vi.fn(),
    getDraft: vi.fn(),
    updateDraft: vi.fn(),
    rejectDraft: vi.fn(),
    finalizeDraft: vi.fn(),
    writeEntry: vi.fn().mockResolvedValue({ entry: savedEntry }),
    ...extra,
  };
}

/** Writes the secret title and text into a new entry and keeps it as a draft through ‹ Journal. */
async function writeAndKeep(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
  await user.type(screen.getByLabelText(journalEn.titleLabel), SECRET_TITLE);
  await user.type(screen.getByLabelText(journalEn.entryTextLabel), SECRET_TEXT);
  await user.click(screen.getByRole("button", { name: journalEn.cancel }));
  await user.click(screen.getByRole("button", { name: journalEn.draftKeep }));
}

/** The page goes to the background (another app, the screen locked). */
function hidePage() {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  vi.restoreAllMocks();
});

const continueName = new RegExp(`^Continue writing: ${SECRET_TITLE}`);

describe("Continue writing", () => {
  it("is offered only while a draft exists, and is gone after the entry is saved", async () => {
    const user = userEvent.setup();
    const writeEntry = vi.fn().mockResolvedValue({ entry: savedEntry });
    render(
      <JournalView
        transport={transport({ writeEntry })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /^Continue writing/ }),
    ).toBeNull();

    await writeAndKeep(user);
    const resume = screen.getByRole("button", { name: continueName });
    expect(resume).toHaveTextContent("24 Oct");
    await user.click(resume);
    // The text is exactly as it was left, and the writing goes on at its end.
    expect(screen.getByLabelText(journalEn.titleLabel)).toHaveValue(
      SECRET_TITLE,
    );
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue(
      SECRET_TEXT,
    );
    expect(document.activeElement).toBe(
      screen.getByLabelText(journalEn.entryTextLabel),
    );

    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(1));
    expect(writeEntry.mock.calls[0]![0]).toMatchObject({
      title: SECRET_TITLE,
      source_text: SECRET_TEXT,
    });
    await waitFor(() =>
      expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull(),
    );
    expect(
      screen.queryByRole("button", { name: /^Continue writing/ }),
    ).toBeNull();
  });

  it("outlives the view: a new mount of the room offers the draft again", async () => {
    const user = userEvent.setup();
    const first = render(
      <JournalView
        transport={transport({})}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await writeAndKeep(user);
    first.unmount();
    render(
      <JournalView
        transport={transport({})}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    expect(
      screen.getByRole("button", { name: continueName }),
    ).toBeInTheDocument();
  });

  it("comes back from the phone's encrypted store after the page was gone", async () => {
    const store = keeper(
      JSON.stringify([
        { date: DAY, title: SECRET_TITLE, text: SECRET_TEXT, at: 1 },
      ]),
    );
    render(
      <JournalView
        transport={transport({ offline: offline(store) })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    expect(
      await screen.findByRole("button", { name: continueName }),
    ).toBeInTheDocument();
    expect(store.read).toHaveBeenCalledTimes(1);
  });

  it("is still kept out of memory after the app was closed: on its row, in the form and in the save", async () => {
    const user = userEvent.setup();
    const store = keeper();
    const writeEntry = vi.fn().mockResolvedValue({ entry: savedEntry });
    const room = () =>
      render(
        <JournalView
          transport={transport({ writeEntry, offline: offline(store) })}
          initial={dayRoot}
          labels={journalEn}
        />,
      );
    const keepOut = { name: journalEn.entryKeepOutOfMemory };
    const first = room();
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    // Chosen before a word is written, and the app is closed in the middle of the writing.
    await user.click(screen.getByRole("button", keepOut));
    await user.type(screen.getByLabelText(journalEn.titleLabel), SECRET_TITLE);
    await user.type(
      screen.getByLabelText(journalEn.entryTextLabel),
      SECRET_TEXT,
    );
    await act(async () => {
      hidePage();
      await Promise.resolve();
    });
    first.unmount();
    resetDraftsForTest();

    room();
    const row = await screen.findByRole("button", { name: continueName });
    expect(row).toHaveAccessibleName(
      new RegExp(`${journalEn.entryOutOfMemory}$`),
    );
    expect(row).toHaveTextContent(journalEn.entryOutOfMemory);
    await user.click(row);
    expect(screen.getByRole("button", keepOut)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(1));
    expect(writeEntry.mock.calls[0]![0]).toHaveProperty(
      "memory_excluded",
      true,
    );
  });
});

describe("the choice to stay out of memory before a word is written", () => {
  const keepOut = { name: journalEn.entryKeepOutOfMemory };

  it("is there again when the form is opened anew, and after the app was closed, without a draft row", async () => {
    const user = userEvent.setup();
    const store = keeper();
    const room = () =>
      render(
        <JournalView
          transport={transport({ offline: offline(store) })}
          initial={dayRoot}
          labels={journalEn}
        />,
      );
    const openForm = () =>
      user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    const first = room();
    await openForm();
    await user.click(screen.getByRole("button", keepOut));
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    // There is nothing to continue writing: no row is offered for a choice alone.
    expect(
      screen.queryByRole("button", { name: /^Continue writing/ }),
    ).toBeNull();
    await openForm();
    expect(screen.getByRole("button", keepOut)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await act(async () => {
      hidePage();
      await Promise.resolve();
    });
    first.unmount();
    resetDraftsForTest();
    // Nothing is written, so the phone does not count it as something left unsaved.
    expect(journalDraftCount(store.keep.mock.calls.at(-1)?.[0])).toBe(0);

    room();
    await act(() => Promise.resolve());
    expect(
      screen.queryByRole("button", { name: /^Continue writing/ }),
    ).toBeNull();
    await openForm();
    expect(screen.getByRole("button", keepOut)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Taken back, nothing of it is kept.
    await user.click(screen.getByRole("button", keepOut));
    await act(async () => {
      hidePage();
      await Promise.resolve();
    });
    expect(store.keep.mock.calls.at(-1)).toEqual([""]);
  });
});

describe("the owner's words are kept only in memory and the phone's encrypted store", () => {
  it("never reach localStorage, sessionStorage or a log, and reach the store when the page is hidden", async () => {
    const user = userEvent.setup();
    const local = vi.spyOn(Storage.prototype, "setItem");
    const logs = (["log", "info", "warn", "error", "debug"] as const).map(
      (level) => vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const store = keeper();
    render(
      <JournalView
        transport={transport({ offline: offline(store) })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await writeAndKeep(user);
    await act(async () => {
      hidePage();
      await Promise.resolve();
    });

    // The phone's encrypted store got the draft as soon as the page went to the background.
    const handed = store.keep.mock.calls.map(([text]) => text);
    expect(handed.at(-1)).toContain(SECRET_TEXT);
    expect(draftsOf(handed.at(-1))).toEqual([
      expect.objectContaining({
        date: DAY,
        title: SECRET_TITLE,
        text: SECRET_TEXT,
      }),
    ]);
    // Nothing else holds the words: no web storage write and no log line.
    const leaked = (calls: unknown[][]) =>
      calls.some((args) =>
        args.some(
          (arg) =>
            String(arg).includes(SECRET_TEXT) ||
            String(arg).includes(SECRET_TITLE),
        ),
      );
    expect(leaked(local.mock.calls)).toBe(false);
    for (const log of logs) expect(leaked(log.mock.calls)).toBe(false);
    expect(Object.values({ ...localStorage })).not.toContain(SECRET_TEXT);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(SECRET_TEXT);
  });

  it("are erased from the store when the draft is discarded", async () => {
    const user = userEvent.setup();
    const store = keeper();
    render(
      <JournalView
        transport={transport({ offline: offline(store) })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await writeAndKeep(user);
    await user.click(screen.getByRole("button", { name: continueName }));
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    await user.click(
      screen.getByRole("button", { name: journalEn.discardYes }),
    );
    await act(async () => {
      hidePage();
      await Promise.resolve();
    });
    expect(store.keep.mock.calls.at(-1)).toEqual([""]);
  });
});

describe("draft store", () => {
  it("keeps one draft per day and drops an empty one", () => {
    putDraft(DAY, { title: "A", text: "" });
    putDraft("2026-10-23", { title: "", text: "B" });
    putDraft(DAY, { title: "", text: "  " });
    resetDraftsForTest();
    expect(draftsOf("not json")).toEqual([]);
    expect(
      draftsOf(
        JSON.stringify([
          { date: "x", title: "", text: "", at: 1 },
          { date: DAY, title: "T", text: "  exakt\n", at: 2 },
        ]),
      ),
    ).toEqual([{ date: DAY, title: "T", text: "  exakt\n", at: 2 }]);
  });
});
