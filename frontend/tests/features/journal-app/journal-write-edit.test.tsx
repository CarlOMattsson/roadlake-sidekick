import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { JournalView } from "@/features/journal-app/journal-view";
import { journalEn, journalSv } from "@/features/journal-app/labels";
import { receiptText } from "@/features/journal-app/receipt-text";
import {
  createJournalTransport,
  type JournalDay,
  type JournalEntry,
  type JournalFrame,
  type JournalTransport,
} from "@/features/journal-app/transport";

const entryId = "019f0000-0000-7000-8000-0000000000e1";

const entry: JournalEntry = {
  id: entryId,
  source_id: "019f0000-0000-7000-8000-0000000000s1",
  journal_date: "2026-10-24",
  occurred_at: null,
  title: "Mötet om offerten",
  summary: "Kunden vill ha offerten före fredag.",
  key_points: [{ kind: "commitment", text: "Skicka offerten." }],
  project_ids: [],
  task_ids: [],
  contact_ids: [],
  tags: [],
  archived: false,
  version: 3,
};
const saved: JournalEntry = { ...entry, title: "Ny titel", version: 4 };

function emptyDay(date: string): JournalDay {
  return {
    journal_date: date,
    entries: [],
    next_cursor: null,
    summary: { journal_date: date, exists: false, status: null, content: null },
  };
}
const dayRoot: JournalFrame = { kind: "day", page: emptyDay("2026-10-24") };
const entryRoot: JournalFrame = { kind: "entry", id: entryId };

function transport(extra: Partial<JournalTransport>): JournalTransport {
  return {
    getDay: vi.fn().mockResolvedValue(emptyDay("2026-10-24")),
    getEntry: vi.fn().mockResolvedValue({ entry }),
    getSource: vi.fn(),
    getDraft: vi.fn(),
    updateDraft: vi.fn(),
    rejectDraft: vi.fn(),
    finalizeDraft: vi.fn(),
    ...extra,
  };
}

describe("transport arguments", () => {
  it("maps the three writes to the tools with the key and version", async () => {
    const call = vi.fn().mockResolvedValue({ entry });
    const t = createJournalTransport(call);
    await t.writeEntry!(
      { journal_date: "2026-10-24", title: "A", source_text: "B" },
      "key-00000001",
    );
    await t.updateEntry!(
      entryId,
      3,
      { title: "T", summary: null, key_points: [] },
      "key-00000002",
    );
    await t.appendEntryText!(entryId, 3, "Mer", "key-00000003");
    expect(call.mock.calls).toEqual([
      [
        "write_journal_entry",
        {
          journal_date: "2026-10-24",
          title: "A",
          source_text: "B",
          idempotency_key: "key-00000001",
        },
      ],
      [
        "update_journal_entry",
        {
          entry_id: entryId,
          expected_version: 3,
          idempotency_key: "key-00000002",
          title: "T",
          summary: null,
          key_points: [],
        },
      ],
      [
        "update_journal_entry",
        {
          entry_id: entryId,
          expected_version: 3,
          idempotency_key: "key-00000003",
          append_text: "Mer",
        },
      ],
    ]);
  });
});

describe("writing a new entry", () => {
  it("blocks an empty title and sends the day, the words and a key", async () => {
    // Another day than the one written to, so the entry is placed on that day rather than left to the server.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-12T10:00:00.000Z"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const user = userEvent.setup();
    const writeEntry = vi
      .fn<NonNullable<JournalTransport["writeEntry"]>>()
      .mockResolvedValue({ entry });
    const getDay = vi.fn().mockResolvedValue(emptyDay("2026-10-24"));
    render(
      <JournalView
        transport={transport({ writeEntry, getDay })}
        initial={dayRoot}
        labels={journalSv}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Ny anteckning" }));
    const form = screen.getByRole("group", { name: "Ny anteckning" });
    await user.type(
      within(form).getByLabelText(journalSv.entryTextLabel),
      "Dagens text",
    );
    await user.click(
      within(form).getByRole("button", { name: journalSv.save }),
    );
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      journalSv.titleRequired,
    );
    expect(writeEntry).not.toHaveBeenCalled();

    await user.type(
      within(form).getByLabelText(journalSv.titleLabel),
      "Rubrik",
    );
    await user.click(
      within(form).getByRole("button", { name: journalSv.save }),
    );
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(1));
    const [input, key] = writeEntry.mock.calls[0]!;
    expect(input).toEqual({
      journal_date: "2026-10-24",
      title: "Rubrik",
      source_text: "Dagens text",
      // Noon on 24 October on the owner's clock (Europe/Stockholm, UTC+2 until the clocks go back on the 25th).
      occurred_at: "2026-10-24T10:00:00.000Z",
    });
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(await screen.findByText("Anteckningen sparades")).toBeVisible();
    expect(getDay).toHaveBeenCalledWith("2026-10-24");
  });

  it("keeps the text and reuses the key when the same attempt is retried", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new HostToolError("internal_error"))
      .mockResolvedValue({ entry });
    render(
      <JournalView
        transport={transport({ writeEntry })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    expect(
      await screen.findByText(journalEn.entryCreateFailed),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue(
      "Words",
    );
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    expect(writeEntry.mock.calls[1]![1]).toBe(writeEntry.mock.calls[0]![1]);
  });

  it("offers Try again only when Sidekick answered that the save failed", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new HostToolError("unavailable"))
      .mockResolvedValue({ entry });
    render(
      <JournalView
        transport={transport({ writeEntry })}
        initial={dayRoot}
        labels={journalSv}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalSv.addEntry }));
    await user.type(screen.getByLabelText(journalSv.titleLabel), "Rubrik");
    await user.type(screen.getByLabelText(journalSv.entryTextLabel), "Ord");
    await user.click(screen.getByRole("button", { name: journalSv.save }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalSv.entryCreateFailed,
    );
    expect(
      screen.queryByRole("button", { name: journalSv.checkStatus }),
    ).toBeNull();
    expect(screen.getByLabelText(journalSv.titleLabel)).toHaveValue("Rubrik");
    expect(screen.getByLabelText(journalSv.entryTextLabel)).toHaveValue("Ord");
    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    expect(writeEntry.mock.calls[1]![1]).toBe(writeEntry.mock.calls[0]![1]);
  });

  it("asks to check the status when no answer came after the save was sent", async () => {
    const user = userEvent.setup();
    // The host's request timed out: the write was sent, its outcome is not known.
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"));
    const savedThere: JournalEntry = {
      ...entry,
      id: "019f0000-0000-7000-8000-0000000000e9",
      title: "Title",
    };
    const getDay = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"))
      .mockResolvedValueOnce({
        ...emptyDay("2026-10-24"),
        entries: [savedThere],
      });
    render(
      <JournalView
        transport={transport({ writeEntry, getDay })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entrySaveUnknown,
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue(
      "Words",
    );
    // The first check cannot reach the server either: the question stays open and the text stays.
    await user.click(
      screen.getByRole("button", { name: journalEn.checkStatus }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryCheckFailed,
    );
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue(
      "Words",
    );
    // The second finds the entry: the form closes as after a save, and nothing is sent again.
    await user.click(
      screen.getByRole("button", { name: journalEn.checkStatus }),
    );
    await waitFor(() =>
      expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull(),
    );
    expect(writeEntry).toHaveBeenCalledTimes(1);
  });

  it("turns an open outcome into Try again when the check finds no entry", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"))
      .mockResolvedValue({ entry });
    render(
      <JournalView
        transport={transport({ writeEntry })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.checkStatus }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryCreateFailed,
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    expect(writeEntry.mock.calls[1]![1]).toBe(writeEntry.mock.calls[0]![1]);
  });

  it("asks the server by the save's key where it can: still saving, then recorded closes the form", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"));
    const writeStatus = vi
      .fn()
      .mockResolvedValueOnce("in_progress")
      .mockResolvedValueOnce("recorded");
    const getDay = vi.fn().mockResolvedValue(emptyDay("2026-10-24"));
    render(
      <JournalView
        transport={transport({ writeEntry, writeStatus, getDay })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.checkStatus }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryStillSaving,
    );
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue(
      "Words",
    );
    await user.click(
      screen.getByRole("button", { name: journalEn.checkStatus }),
    );
    await waitFor(() =>
      expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull(),
    );
    const key: unknown = writeEntry.mock.calls[0]![1];
    expect(writeStatus).toHaveBeenCalledTimes(2);
    expect(writeStatus).toHaveBeenNthCalledWith(1, key);
    expect(writeEntry).toHaveBeenCalledTimes(1);
  });

  it("offers Try again with the same key when the server holds nothing under it", async () => {
    const user = userEvent.setup();
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"))
      .mockResolvedValue({ entry });
    const writeStatus = vi.fn().mockResolvedValue("unknown");
    const getDay = vi.fn().mockResolvedValue(emptyDay("2026-10-24"));
    render(
      <JournalView
        transport={transport({ writeEntry, writeStatus, getDay })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.checkStatus }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryCreateFailed,
    );
    // The day is not read to tell: the key answered.
    expect(getDay).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(writeEntry).toHaveBeenCalledTimes(2));
    expect(writeEntry.mock.calls[1]![1]).toBe(writeEntry.mock.calls[0]![1]);
  });

  async function saveThenCheck(
    user: ReturnType<typeof userEvent.setup>,
    writeStatus: (
      key: string,
    ) => Promise<"unknown" | "in_progress" | "recorded">,
  ) {
    const writeEntry = vi
      .fn()
      .mockRejectedValueOnce(new Error("Host request failed"));
    const found: JournalEntry = {
      ...entry,
      id: "019f0000-0000-7000-8000-0000000000e8",
      title: "Title",
    };
    const getDay = vi
      .fn()
      .mockResolvedValue({ ...emptyDay("2026-10-24"), entries: [found] });
    render(
      <JournalView
        transport={transport({ writeEntry, writeStatus, getDay })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.titleLabel), "Title");
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Words");
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    await user.click(
      await screen.findByRole("button", { name: journalEn.checkStatus }),
    );
    return getDay;
  }

  it("reads the day instead when the phone is refused the status question (403)", async () => {
    const user = userEvent.setup();
    const writeStatus = vi
      .fn()
      .mockRejectedValue(new HostToolError("forbidden"));
    await saveThenCheck(user, writeStatus);
    await waitFor(() =>
      expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull(),
    );
    expect(writeStatus).toHaveBeenCalledTimes(1);
  });

  it("keeps the save open, and reads nothing, when the status question fails for another reason", async () => {
    const user = userEvent.setup();
    const writeStatus = vi.fn().mockRejectedValue(new Error("offline"));
    const getDay = await saveThenCheck(user, writeStatus);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      journalEn.entryCheckFailed,
    );
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue(
      "Words",
    );
    // The day is not read to stand in for a question that could not be made.
    expect(getDay).toHaveBeenCalledTimes(0);
  });

  it("closes at once without text, and keeps written text as a draft to continue", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport({ writeEntry: vi.fn() })}
        initial={dayRoot}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull();

    await user.click(screen.getByRole("button", { name: journalEn.addEntry }));
    await user.type(screen.getByLabelText(journalEn.entryTextLabel), "Keep");
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    expect(screen.getByText(journalEn.draftKeepAsk)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: journalEn.draftKeep }));
    expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull();
    // The draft is offered under its title (none yet) and day, and opens with the text as it was left.
    await user.click(
      screen.getByRole("button", { name: /^Continue writing: Untitled draft/ }),
    );
    expect(screen.getByLabelText(journalEn.entryTextLabel)).toHaveValue("Keep");

    // Discard ends it: no draft is offered after that.
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    await user.click(
      screen.getByRole("button", { name: journalEn.discardYes }),
    );
    expect(screen.queryByLabelText(journalEn.entryTextLabel)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Continue writing/ }),
    ).toBeNull();
  });
});

describe("changing an entry by hand", () => {
  it("sends the version and the kept fields, leaving the original alone", async () => {
    const user = userEvent.setup();
    const updateEntry = vi
      .fn<NonNullable<JournalTransport["updateEntry"]>>()
      .mockResolvedValue({ entry: saved });
    render(
      <JournalView
        transport={transport({ updateEntry })}
        initial={entryRoot}
        labels={journalSv}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: journalSv.editEntry }),
    );
    const title = screen.getByLabelText(journalSv.titleLabel);
    await user.clear(title);
    await user.type(title, "Ny titel");
    await user.click(screen.getByRole("button", { name: journalSv.save }));
    await waitFor(() => expect(updateEntry).toHaveBeenCalledTimes(1));
    const [id, version, fields, key] = updateEntry.mock.calls[0]!;
    expect(id).toBe(entryId);
    expect(version).toBe(3);
    expect(fields).toEqual({
      title: "Ny titel",
      summary: entry.summary,
      key_points: entry.key_points,
    });
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(
      await screen.findByText(receiptText(journalSv.entryUpdated)),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Ny titel" })).toBeVisible();
  });

  it("writes nothing when nothing changed", async () => {
    const user = userEvent.setup();
    const updateEntry = vi.fn();
    render(
      <JournalView
        transport={transport({ updateEntry })}
        initial={entryRoot}
        labels={journalEn}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: journalEn.editEntry }),
    );
    await user.click(screen.getByRole("button", { name: journalEn.save }));
    expect(updateEntry).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("button", { name: journalEn.editEntry }),
    ).toBeVisible();
  });

  it("keeps what was written on a stale version, reloads and saves at the new version", async () => {
    const user = userEvent.setup();
    const updateEntry = vi
      .fn()
      .mockRejectedValueOnce(new HostToolError("conflict"))
      .mockResolvedValue({ entry: { ...saved, version: 6 } });
    const newer: JournalEntry = {
      ...entry,
      summary: "Annan sammanfattning.",
      version: 5,
    };
    const getEntry = vi
      .fn()
      .mockResolvedValueOnce({ entry })
      .mockResolvedValue({ entry: newer });
    render(
      <JournalView
        transport={transport({ updateEntry, getEntry })}
        initial={entryRoot}
        labels={journalSv}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: journalSv.editEntry }),
    );
    const title = screen.getByLabelText(journalSv.titleLabel);
    await user.clear(title);
    await user.type(title, "Ny titel");
    await user.click(screen.getByRole("button", { name: journalSv.save }));
    expect(
      await screen.findByText(journalSv.entryEditConflict),
    ).toBeInTheDocument();
    await waitFor(() => expect(getEntry).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText(journalSv.titleLabel)).toHaveValue("Ny titel");
    expect(screen.getByLabelText(journalSv.summaryLabel)).toHaveValue(
      "Annan sammanfattning.",
    );

    await user.click(screen.getByRole("button", { name: journalSv.save }));
    await waitFor(() => expect(updateEntry).toHaveBeenCalledTimes(2));
    expect(updateEntry.mock.calls[1]![1]).toBe(5);
    expect(updateEntry.mock.calls[1]![3]).not.toBe(
      updateEntry.mock.calls[0]![3],
    );
  });

  it("adds text with append_text and keeps the text on a stale version", async () => {
    const user = userEvent.setup();
    const appendEntryText = vi
      .fn()
      .mockRejectedValueOnce(new HostToolError("conflict"))
      .mockResolvedValue({ entry: { ...entry, version: 6 } });
    const getEntry = vi
      .fn()
      .mockResolvedValueOnce({ entry })
      .mockResolvedValue({ entry: { ...entry, version: 5 } });
    render(
      <JournalView
        transport={transport({ appendEntryText, getEntry })}
        initial={entryRoot}
        labels={journalEn}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: journalEn.appendText }),
    );
    await user.type(screen.getByLabelText(journalEn.appendTextLabel), "More");
    await user.click(
      screen.getByRole("button", { name: journalEn.appendTextSave }),
    );
    expect(
      await screen.findByText(journalEn.entryEditConflict),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(journalEn.appendTextLabel)).toHaveValue(
      "More",
    );
    await waitFor(() => expect(getEntry).toHaveBeenCalledTimes(2));
    await user.click(
      screen.getByRole("button", { name: journalEn.appendTextSave }),
    );
    await waitFor(() => expect(appendEntryText).toHaveBeenCalledTimes(2));
    expect(appendEntryText.mock.calls[1]!.slice(0, 3)).toEqual([
      entryId,
      5,
      "More",
    ]);
    expect(
      await screen.findByText(receiptText(journalEn.entryTextAdded)),
    ).toBeVisible();
  });

  it("brings the line of a refused save into view with the focus, at every refusal", async () => {
    const user = userEvent.setup();
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });
    const updateEntry = vi
      .fn()
      .mockRejectedValue(new HostToolError("forbidden"));
    render(
      <JournalView
        transport={transport({ updateEntry })}
        initial={entryRoot}
        labels={journalEn}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: journalEn.editEntry }),
    );
    await user.type(screen.getByLabelText(journalEn.titleLabel), "!");

    for (const attempt of [1, 2]) {
      scrolled.length = 0;
      await user.click(screen.getByRole("button", { name: journalEn.save }));
      await waitFor(() => expect(updateEntry).toHaveBeenCalledTimes(attempt));
      const line = await screen.findByText(journalEn.forbiddenWrite);
      const holder = line.closest<HTMLElement>("[tabindex='-1']");
      // Inside the editor, so that its keys (save, cancel) still answer from there.
      expect(
        screen.getByRole("group", { name: journalEn.edit }),
      ).toContainElement(holder);
      await waitFor(() => expect(holder).toHaveFocus());
      expect(scrolled).toContain(holder);
    }
  });

  it("asks before dropping changed text", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport({ updateEntry: vi.fn() })}
        initial={entryRoot}
        labels={journalEn}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: journalEn.editEntry }),
    );
    await user.type(screen.getByLabelText(journalEn.titleLabel), "!");
    await user.click(screen.getByRole("button", { name: journalEn.cancel }));
    expect(screen.getByText(journalEn.discardAsk)).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: journalEn.discardYes }),
    );
    expect(screen.queryByLabelText(journalEn.titleLabel)).toBeNull();
  });
});
