import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  draftsOf,
  resetDraftsForTest,
} from "@/features/journal-app/draft-store";
import { JournalView } from "@/features/journal-app/journal-view";
import { journalSv as t } from "@/features/journal-app/labels";
import type {
  JournalDay,
  JournalFrame,
  JournalTransport,
} from "@/features/journal-app/transport";

const DAY = "2026-10-24";
const day: JournalDay = {
  journal_date: DAY,
  entries: [],
  next_cursor: null,
  summary: { journal_date: DAY, exists: false, status: null, content: null },
};
const root: JournalFrame = { kind: "day", page: day };

type Write = NonNullable<JournalTransport["writeEntry"]>;
const written = {
  entry: {
    id: "019f0000-0000-7000-8000-0000000000e1",
    source_id: "019f0000-0000-7000-8000-000000000051",
    journal_date: DAY,
    title: "Rubrik",
    memory_excluded: true,
  },
} as unknown as Awaited<ReturnType<Write>>;

function open(writeEntry: Write) {
  const user = userEvent.setup();
  const transport: JournalTransport = {
    getDay: vi.fn().mockResolvedValue(day),
    getEntry: vi.fn(),
    getSource: vi.fn(),
    getDraft: vi.fn(),
    updateDraft: vi.fn(),
    rejectDraft: vi.fn(),
    finalizeDraft: vi.fn(),
    writeEntry,
  };
  const view = render(
    <JournalView transport={transport} initial={root} labels={t} />,
  );
  return { user, ...view };
}

async function compose(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: t.addEntry }));
  await user.type(screen.getByLabelText(t.titleLabel), "Rubrik");
  await user.type(screen.getByLabelText(t.entryTextLabel), "Ord");
}

const choice = () =>
  screen.getByRole("button", { name: t.entryKeepOutOfMemory });
const chosen = (yes: boolean) =>
  expect(choice()).toHaveAttribute("aria-pressed", String(yes));
const save = () => screen.getByRole("button", { name: t.save });

describe("keeping an entry out of memory as it is written", () => {
  afterEach(() => resetDraftsForTest());

  it("sends the choice with the new entry, and nothing about it when not chosen", async () => {
    const writeEntry = vi.fn<Write>().mockResolvedValue(written);
    const { user } = open(writeEntry);

    await compose(user);
    chosen(false);
    // What it means is the button's description from the start, and is read under it once chosen.
    expect(choice()).toHaveAccessibleDescription(t.entryKeepOutMeaning);
    expect(screen.getByText(t.entryKeepOutMeaning)).not.toBeVisible();
    await user.click(choice());
    chosen(true);
    expect(screen.getByText(t.entryKeepOutMeaning)).toBeVisible();
    await user.click(save());
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(1));
    expect(writeEntry.mock.calls[0]![0]).toHaveProperty(
      "memory_excluded",
      true,
    );

    // The next entry starts with nothing chosen.
    await compose(user);
    chosen(false);
    await user.click(save());
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    expect(writeEntry.mock.calls[1]![0]).not.toHaveProperty("memory_excluded");
  });

  it("keeps the choice with the draft, and gives another choice another key", async () => {
    const writeEntry = vi
      .fn<Write>()
      .mockRejectedValue(new HostToolError("internal_error"));
    const { user } = open(writeEntry);

    await compose(user);
    await user.click(choice());
    await user.click(screen.getByRole("button", { name: t.cancel }));
    await user.click(screen.getByRole("button", { name: t.draftKeep }));
    await user.click(screen.getByRole("button", { name: t.addEntry }));
    chosen(true);

    await user.click(save());
    await screen.findByText(t.entryCreateFailed);
    await user.click(save());
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    await user.click(choice());
    await user.click(save());
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(3));
    const keys = writeEntry.mock.calls.map((call) => call[1]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("holds the choice while it is not known whether the save went through", async () => {
    const writeEntry = vi
      .fn<Write>()
      .mockRejectedValue(new Error("Host request failed"));
    const { user } = open(writeEntry);

    await compose(user);
    await user.click(choice());
    await user.click(save());
    await screen.findByText(t.entrySaveUnknown);
    expect(choice()).toBeDisabled();
    chosen(true);
  });

  it("says that a server which refuses the choice did not save the entry, and keeps the words", async () => {
    const writeEntry = vi
      .fn<Write>()
      .mockRejectedValue(new HostToolError("validation_error"));
    const { user } = open(writeEntry);

    await compose(user);
    await user.click(choice());
    await user.click(save());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      t.entryKeepOutRefused,
    );
    expect(screen.getByLabelText(t.entryTextLabel)).toHaveValue("Ord");
    chosen(true);
  });

  it("reads the choice back from the phone's store", () => {
    const kept = { date: DAY, title: "Rubrik", text: "Ord", at: 1 };
    expect(
      draftsOf(JSON.stringify([{ ...kept, memoryExcluded: true }])),
    ).toMatchObject([{ memoryExcluded: true }]);
    expect(
      draftsOf(JSON.stringify([{ ...kept, memoryExcluded: "ja" }])),
    ).toEqual([]);
  });
});
