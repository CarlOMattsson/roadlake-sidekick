import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { JournalView } from "@/features/journal-app/journal-view";
import { journalEn } from "@/features/journal-app/labels";
import { resetUncertainWritesForTest } from "@/features/mcp-apps/uncertain-writes";
import type {
  JournalDay,
  JournalEntry,
  JournalFrame,
  JournalTransport,
} from "@/features/journal-app/transport";
import { installFixedClock } from "@tests/helpers/fixed-clock";

// A new entry whose save got no answer stays open beyond the form: the day's "Continue writing" row checks instead of
// writing, and the form opened again holds Save until a check tells. Synthetic text.

const DATE = "2026-10-24";

function emptyDay(): JournalDay {
  return {
    journal_date: DATE,
    entries: [],
    next_cursor: null,
    summary: { journal_date: DATE, exists: false, status: null, content: null },
  };
}

const savedThere: JournalEntry = {
  id: "019f0000-0000-7000-8000-0000000000e9",
  source_id: "019f0000-0000-7000-8000-0000000000s9",
  journal_date: DATE,
  occurred_at: null,
  title: "Title",
  summary: null,
  key_points: [],
  project_ids: [],
  task_ids: [],
  contact_ids: [],
  tags: [],
  archived: false,
  version: 1,
};

const dayRoot: JournalFrame = { kind: "day", page: emptyDay() };

function transport(extra: Partial<JournalTransport>): JournalTransport {
  return {
    getDay: vi.fn().mockResolvedValue(emptyDay()),
    getEntry: vi.fn(),
    getSource: vi.fn(),
    getDraft: vi.fn(),
    updateDraft: vi.fn(),
    rejectDraft: vi.fn(),
    finalizeDraft: vi.fn(),
    ...extra,
  };
}

/** Writes an entry whose save gets no answer, then leaves the form keeping the draft. */
async function saveWithoutAnswer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
  await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
  await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
  await user.click(screen.getByRole("button", { name: journalEn.save }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    journalEn.entrySaveUnknown,
  );
}

const openRow = () =>
  screen.getByRole("button", {
    name: new RegExp(journalEn.checkDraftName("Title", ".*")),
  });

// A day in the year of the fixtures, after the days they use.
installFixedClock("2026-11-02T12:00:00Z");

describe("a new entry whose save got no answer", () => {
  it("holds Save in the form, and offers Check status on the draft's row once the form is left", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"));
    const writeStatus = vi.fn().mockResolvedValue("recorded");
    const getDay = vi
      .fn()
      .mockResolvedValue({ ...emptyDay(), entries: [savedThere] });
    render(
      <JournalView
        transport={transport({ writeEntry, writeStatus, getDay })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await saveWithoutAnswer(user);
    // A second press before knowing sends nothing.
    const save = screen.getByRole("button", { name: journalEn.save });
    expect(save).toHaveAttribute("aria-disabled", "true");
    await user.click(save);
    expect(writeEntry).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.draftKeep }),
    );
    const row = openRow();
    expect(row).toHaveTextContent(journalEn.draftSaveOpen);
    expect(row).toHaveTextContent(journalEn.checkStatus);
    expect(screen.queryByText(journalEn.continueWriting)).toBeNull();

    // Found on the server: the row goes and the day shows the entry; nothing was written again.
    await user.click(row);
    await waitFor(() =>
      expect(screen.queryByText(journalEn.draftSaveOpen)).toBeNull(),
    );
    expect(writeStatus).toHaveBeenCalledWith(writeEntry.mock.calls[0]![1]);
    expect(getDay).toHaveBeenCalledWith(DATE);
    expect(await screen.findByText("Title")).toBeTruthy();
    expect(writeEntry).toHaveBeenCalledTimes(1);
  });

  it("keeps the open save after the view is closed and opened again, until the server says it was not made", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"))
      .mockResolvedValue({ entry: savedThere });
    const writeStatus = vi
      .fn()
      .mockResolvedValueOnce("in_progress")
      .mockResolvedValue("unknown");
    const api = transport({ writeEntry, writeStatus });
    const first = render(
      <JournalView transport={api} initial={dayRoot} labels={journalEn} />,
    );
    await saveWithoutAnswer(user);
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.draftKeep }),
    );
    // Another room, and back: the day knows.
    first.unmount();
    render(
      <JournalView transport={api} initial={dayRoot} labels={journalEn} />,
    );
    await user.click(openRow());
    await waitFor(() =>
      expect(openRow()).toHaveTextContent(journalEn.draftStillSaving),
    );
    await user.click(openRow());
    // Not made: the draft is offered again, marked, and its form says so and saves again under the same key, so a
    // first save that still arrives late makes no second entry.
    const resume = await screen.findByRole("button", {
      name: `${journalEn.draftNotSaved}. ${journalEn.continueWritingName("Title", "24 Oct")}`,
    });
    await user.click(resume);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryCreateFailed,
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    expect(writeEntry.mock.calls[1]![1]).toBe(writeEntry.mock.calls[0]![1]);
  });

  it("keeps the open save when the draft is discarded: the row stays until a check tells", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"));
    const writeStatus = vi.fn().mockResolvedValue("unknown");
    render(
      <JournalView
        transport={transport({ writeEntry, writeStatus })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await saveWithoutAnswer(user);
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.discardYes }),
    );
    const row = openRow();
    expect(row).toHaveTextContent(journalEn.draftSaveOpen);
    // Surely not made, and nothing kept to write again: the row goes.
    await user.click(row);
    await waitFor(() =>
      expect(screen.queryByText(journalEn.draftSaveOpen)).toBeNull(),
    );
    expect(
      screen.queryByText(journalEn.draftNotSaved, { exact: false }),
    ).toBeNull();
    expect(writeEntry).toHaveBeenCalledTimes(1);
  });

  it("without a status question, reads the day a few seconds after the save before saying it was not made", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    resetUncertainWritesForTest(3000);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"));
    const getDay = vi.fn().mockResolvedValue(emptyDay());
    render(
      <JournalView
        transport={transport({ writeEntry, getDay })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await saveWithoutAnswer(user);
    const reads = getDay.mock.calls.length;
    await user.click(
      screen.getByRole("button", { name: journalEn.checkStatus }),
    );
    // At once nothing is read: a save still on its way must not read as not made.
    expect(getDay).toHaveBeenCalledTimes(reads);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryCreateFailed,
    );
    expect(getDay.mock.calls.length).toBeGreaterThan(reads);
  });
});
