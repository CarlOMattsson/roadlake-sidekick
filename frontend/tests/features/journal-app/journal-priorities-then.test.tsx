// «Viktigast då» in the diary's day view: the titles that ranked top or important on a past day, as a fold beside
// «Gjort» and «Kommunikation». It shows only when the server sent the line, and is checked like the other extras.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { extrasOf, withExtras } from "@/features/journal-app/day-extras";
import { journalEn, journalSv } from "@/features/journal-app/labels";
import { JournalView } from "@/features/journal-app/journal-view";
import type {
  JournalDay,
  JournalTransport,
} from "@/features/journal-app/transport";

const DATE = "2026-11-03";
const LINE = "Avsluta uppsatsen · Morgonpass · Lära sig spanska";

function day(extra: Partial<JournalDay> = {}): JournalDay {
  return {
    journal_date: DATE,
    entries: [],
    next_cursor: null,
    summary: {
      journal_date: DATE,
      exists: true,
      status: "current",
      content: { overview: "Dagen handlade om uppsatsen." },
    },
    ...extra,
  };
}

function transport(): JournalTransport {
  return {
    getDay: vi.fn((date: string) =>
      Promise.resolve(day({ journal_date: date })),
    ),
    listEntryDates: vi.fn(() => Promise.resolve([])),
    getEntry: vi.fn(),
    getSource: vi.fn(),
    getDraft: vi.fn(),
    updateDraft: vi.fn(),
    rejectDraft: vi.fn(),
    finalizeDraft: vi.fn(),
  };
}

describe("Viktigast då section", () => {
  it("is folded by default and opens to the line of titles", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport()}
        initial={{ kind: "day", page: day({ priorities_then: LINE }) }}
        labels={journalSv}
      />,
    );
    const fold = screen.getByRole("button", { name: "Viktigast då" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(LINE)).toBeNull();

    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(fold).toHaveAttribute("aria-controls");
    expect(document.getElementById(fold.getAttribute("aria-controls")!)).toBe(
      screen.getByText(LINE),
    );

    await user.click(fold);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it("reads in English", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport()}
        initial={{ kind: "day", page: day({ priorities_then: "Finish it" }) }}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Top then" }));
    expect(screen.getByText("Finish it")).toBeInTheDocument();
  });

  it("shows nothing when the server sent no line", () => {
    render(
      <JournalView
        transport={transport()}
        initial={{ kind: "day", page: day() }}
        labels={journalSv}
      />,
    );
    expect(screen.queryByRole("region", { name: "Viktigast då" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Viktigast då" })).toBeNull();
  });
});

describe("priorities_then on a day result", () => {
  it("keeps a trimmed non-empty string and drops null, blank or other values", () => {
    expect(extrasOf({ priorities_then: `  ${LINE} ` })).toEqual({
      priorities_then: LINE,
    });
    expect(extrasOf({ priorities_then: null })).toEqual({});
    expect(extrasOf({ priorities_then: "   " })).toEqual({});
    expect(extrasOf({ priorities_then: 7 })).toEqual({});
  });

  it("is carried through withExtras, and a null from the server is left out", () => {
    expect(withExtras(day({ priorities_then: LINE })).priorities_then).toBe(
      LINE,
    );
    const fromServer = {
      ...day(),
      priorities_then: null,
    } as unknown as JournalDay;
    expect("priorities_then" in withExtras(fromServer)).toBe(false);
  });
});
