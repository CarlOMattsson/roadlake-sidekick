import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { JournalView } from "@/features/journal-app/journal-view";
import {
  EntryCard,
  summaryPreview,
  summaryRest,
} from "@/features/journal-app/entry-card";
import { journalEn, journalSv } from "@/features/journal-app/labels";
import type {
  JournalEntry,
  JournalFrame,
  JournalTransport,
} from "@/features/journal-app/transport";

describe("summaryRest", () => {
  it.each([
    ["Promenad", "Promenad runt sjön efter middagen, det hjälpte mot oron."],
    ["Möte", "Möte med Anna om offerten."],
    ["Möte", "Mötesanteckningar från dagen."],
    ["Möte", "Något helt annat."],
  ])(
    "keeps the whole summary when %s is only a word of the sentence",
    (title, summary) => {
      expect(summaryRest(title, summary)).toBe(summary);
    },
  );

  it.each([
    ["Möte", "Möte: vi enades om rabatten.", "vi enades om rabatten."],
    ["Möte", "Möte – vi enades om rabatten.", "vi enades om rabatten."],
    ["Möte", "Möte. Vi enades om rabatten.", "Vi enades om rabatten."],
    ["Möte", "möte — Vi enades.", "Vi enades."],
  ])(
    "cuts the title off %s when punctuation separates it",
    (title, summary, rest) => {
      expect(summaryRest(title, summary)).toBe(rest);
    },
  );

  it.each([
    ["Möte", "  möte "],
    ["Möte", "Möte:"],
    ["Möte", "Möte –"],
    ["Möte", null],
    ["Handla på vägen hem.", "handla på  vägen hem"],
  ])(
    "shows nothing when the summary is only the title (%s, %s)",
    (title, summary) => {
      expect(summaryRest(title, summary)).toBeUndefined();
    },
  );

  it.each([
    ["Temperatur", "Temperatur -5 grader", "Temperatur -5 grader"],
    ["Temperatur", "Temperatur: -5 grader", "-5 grader"],
    ["Möte", "Möte (inställt)", "Möte (inställt)"],
  ])(
    "keeps a mark that belongs to the next word (%s, %s)",
    (title, summary, shown) => {
      expect(summaryRest(title, summary)).toBe(shown);
    },
  );
});

describe("summaryPreview", () => {
  const long =
    "Mötet med styrelsen om lokalen är flyttat till torsdag 12 november";

  it("shows a summary under a short title", () => {
    expect(summaryPreview("Möte", "Möte: vi enades.")).toEqual({
      shown: "vi enades.",
    });
  });

  it.each([
    ["Mötet är inte flyttat."],
    [`${long}, inte tisdag.`],
    [long.replace("12", "17")],
  ])("folds it whole under a long title (%s)", (summary) => {
    expect(summaryPreview(long, `  ${summary} `)).toEqual({ folded: summary });
  });

  it.each([[null], [""], ["  "], [long], [`${long.toUpperCase()}.`]])(
    "offers nothing when it says nothing more (%s)",
    (summary) => {
      expect(summaryPreview(long, summary)).toEqual({});
    },
  );
});

const entryId = "019f0000-0000-7000-8000-0000000000e1";
const entry: JournalEntry = {
  id: entryId,
  source_id: "019f0000-0000-7000-8000-0000000000s1",
  journal_date: "2026-10-24",
  occurred_at: null,
  title: "Kvällen",
  summary: "Jag var trött men glad.",
  summary_by: "you",
  memory_excluded: false,
  key_points: [],
  project_ids: [],
  task_ids: [],
  contact_ids: [],
  tags: [],
  archived: false,
  version: 1,
};
const entryRoot: JournalFrame = { kind: "entry", id: entryId };

/** The original as saved: `rawText` is what the owner typed, which a hand-written entry's summary still equals. */
function sourceOf(rawText: string) {
  return {
    source: {
      id: entry.source_id,
      source_type: "manual_text" as const,
      journal_date: "2026-10-24",
      occurred_at: null,
      source_recorded_at: null,
      language: null,
      created_at: "2026-10-24T09:31:00Z",
      raw_text: rawText,
    },
  };
}

function transport(
  found: JournalEntry,
  getSource: JournalTransport["getSource"] = vi.fn(),
): JournalTransport {
  return {
    getDay: vi.fn(),
    getEntry: vi.fn().mockResolvedValue({ entry: found }),
    getSource,
    getDraft: vi.fn(),
    updateDraft: vi.fn(),
    rejectDraft: vi.fn(),
    finalizeDraft: vi.fn(),
    updateEntry: vi.fn(),
    appendEntryText: vi.fn(),
  };
}

describe("an entry whose summary holds the owner's own words", () => {
  it.each([
    ["sv", journalSv],
    ["en", journalEn],
  ] as const)(
    "does not credit Claude in the entry view and labels the edit field as her text (%s)",
    async (_name, labels) => {
      const user = userEvent.setup();
      render(
        <JournalView
          transport={transport(
            entry,
            vi.fn().mockResolvedValue(sourceOf(entry.summary ?? "")),
          )}
          initial={entryRoot}
          labels={labels}
        />,
      );
      await screen.findByRole("heading", { name: entry.title });
      // The owner's words are the text; the original is the same words, so nothing says it is saved or offers it.
      expect(await screen.findByText(entry.summary ?? "")).toBeVisible();
      await act(() => Promise.resolve());
      expect(screen.queryByText(labels.originalSavedNote)).toBeNull();
      expect(screen.queryByText(labels.showOriginal)).toBeNull();
      expect(screen.queryByText(labels.summarizedNote)).toBeNull();

      await user.click(screen.getByRole("button", { name: labels.editEntry }));
      expect(screen.getByLabelText(labels.entryTextLabel)).toHaveValue(
        entry.summary,
      );
      expect(screen.queryByLabelText(labels.summaryLabel)).toBeNull();
    },
  );

  it("still credits Claude and says Sammanfattning for a summary Claude wrote", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport({ ...entry, summary_by: null })}
        initial={entryRoot}
        labels={journalSv}
      />,
    );
    await screen.findByRole("heading", { name: entry.title });
    // The original could not be read here, so the line about it (and its link) is offered as it was.
    expect(await screen.findByText(journalSv.summarizedNote)).toBeVisible();
    await user.click(screen.getByRole("button", { name: journalSv.editEntry }));
    expect(screen.getByLabelText(journalSv.summaryLabel)).toBeVisible();
  });

  it("leaves Sammanfattad av Claude out of the compact card's meta line", () => {
    render(
      <EntryCard
        entry={{
          id: entryId,
          title: entry.title,
          summary: entry.summary,
          summary_by: "you",
          contact_ids: [],
          task_ids: [],
        }}
        today="2026-10-24"
        labels={journalSv}
        onOpen={() => undefined}
      />,
    );
    expect(screen.queryByText(journalSv.cardSummarized)).toBeNull();
    expect(screen.getByText(journalSv.cardNoLinks)).toBeVisible();
  });

  it("says no links without 'yet' in both languages", () => {
    expect(journalSv.cardNoLinks).toBe("Inte kopplad till något");
    expect(journalEn.cardNoLinks).toBe("Not linked to anything");
  });
});
