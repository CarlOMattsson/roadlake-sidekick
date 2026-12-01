// «Kommunikation» in the diary's day view: the Communications matters touched on the day, as a fold of its own beside
// «Gjort», with ongoing and resolved counted apart, each row's status and the names it concerns, and the way into the room.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { communicationsCountLine } from "@/features/journal-app/communications-section";
import {
  communicationsFrom,
  extrasOf,
} from "@/features/journal-app/day-extras";
import { journalEn, journalSv } from "@/features/journal-app/labels";
import { weekSegments } from "@/features/journal-app/week-gaps";
import { JournalView } from "@/features/journal-app/journal-view";
import type {
  JournalCommunications,
  JournalDay,
  JournalTransport,
} from "@/features/journal-app/transport";

const DATE = "2026-11-03";
const at = (hm: string) => `${DATE}T${hm}:00Z`;

function communications(
  overrides: Partial<JournalCommunications> = {},
): JournalCommunications {
  return {
    matters: [
      {
        id: "m1",
        title: "Svara hyresvärden",
        state: "open",
        deferred_on: null,
        touched_at: at("09:05"),
        contact_name: "Anna Andersson",
        task_title: null,
        project_title: "Lägenheten",
      },
      {
        id: "m2",
        title: "Ring banken",
        state: "deferred",
        deferred_on: "2026-11-10",
        touched_at: at("11:30"),
        contact_name: null,
        task_title: "Boka möte",
        project_title: null,
      },
      {
        id: "m3",
        title: "Skicka kvitto",
        state: "resolved",
        deferred_on: null,
        touched_at: at("15:30"),
        contact_name: null,
        task_title: null,
        project_title: null,
      },
    ],
    counts: { ongoing: 2, resolved: 1 },
    truncated: false,
    ...overrides,
  };
}

const empty: JournalCommunications = {
  matters: [],
  counts: { ongoing: 0, resolved: 0 },
  truncated: false,
};

const plain = (text: string) => text.replace(/\u00a0/g, " ");

function day(extra: Partial<JournalDay> = {}): JournalDay {
  return {
    journal_date: DATE,
    entries: [],
    next_cursor: null,
    summary: {
      journal_date: DATE,
      exists: true,
      status: "current",
      content: { overview: "Dagen handlade om bostaden." },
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

describe("Kommunikation count line", () => {
  it("splits open from resolved, with Swedish and English singular and plural", () => {
    expect(plain(communicationsCountLine(communications(), journalSv))).toBe(
      "2 öppna · 1 löst",
    );
    expect(plain(communicationsCountLine(communications(), journalEn))).toBe(
      "2 open · 1 resolved",
    );
    const more = communications({ counts: { ongoing: 0, resolved: 3 } });
    expect(plain(communicationsCountLine(more, journalSv))).toBe("3 lösta");
    expect(communicationsCountLine(empty, journalSv)).toBe("");
  });
});

describe("Kommunikation section", () => {
  it("is folded by default beside Gjort and opens to the rows with status, time and names", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport()}
        initial={{
          kind: "day",
          page: day({ communications: communications() }),
        }}
        labels={journalSv}
      />,
    );
    const fold = screen.getByRole("button", { name: /^Kommunikation/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(plain(fold.textContent ?? "")).toContain("2 öppna · 1 löst");
    expect(screen.queryByText("Svara hyresvärden")).toBeNull();

    await user.click(fold);
    const section = screen.getByRole("region", { name: "Kommunikation" });
    const rows = within(
      within(section).getByRole("list", { name: "Ärenden" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Svara hyresvärden");
    // One meta line per matter, in the room's words: time · state · person · project (· task).
    const meta = (row: HTMLElement) =>
      row.querySelector(".journal-entry-meta")?.textContent ?? "";
    expect(meta(rows[0]!)).toMatch(
      /^\d{2}:\d{2} · Öppet · Anna Andersson · Lägenheten$/,
    );
    expect(meta(rows[1]!)).toMatch(
      /^\d{2}:\d{2} · Senare, tillbaka tis 10 nov · Boka möte$/,
    );
    expect(meta(rows[2]!)).toMatch(/^\d{2}:\d{2} · Löst$/);
    expect(rows[0]!.querySelector(".journal-entry-excerpt")).toBeNull();
    expect(rows[0]!.querySelector("time")).toHaveAttribute(
      "datetime",
      at("09:05"),
    );
    // Without the shell's navigation the rows are text: nothing but the fold is a control.
    expect(within(section).getAllByRole("button")).toEqual([fold]);
  });

  it("reads in English", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport()}
        initial={{
          kind: "day",
          page: day({ communications: communications() }),
        }}
        labels={journalEn}
      />,
    );
    await user.click(screen.getByRole("button", { name: /^Communications/ }));
    expect(screen.getByText(/Later, back Tue 10 Nov/)).toBeInTheDocument();
    expect(screen.getByText(/· Resolved$/)).toBeInTheDocument();
    expect(screen.getByText(/· Open · Anna Andersson/)).toBeInTheDocument();
  });

  it("opens the matter in its room when the shell can navigate", async () => {
    const user = userEvent.setup();
    const onOpenMatter = vi.fn();
    render(
      <JournalView
        transport={transport()}
        initial={{
          kind: "day",
          page: day({ communications: communications() }),
        }}
        labels={journalSv}
        onOpenMatter={onOpenMatter}
      />,
    );
    await user.click(screen.getByRole("button", { name: /^Kommunikation/ }));
    await user.click(
      screen.getByRole("button", { name: "Öppna ärendet Ring banken" }),
    );
    expect(onOpenMatter).toHaveBeenCalledWith("m2");
  });

  it("shows no section when nothing was touched, or when the server sent none", () => {
    const { rerender } = render(
      <JournalView
        transport={transport()}
        initial={{ kind: "day", page: day({ communications: empty }) }}
        labels={journalSv}
      />,
    );
    expect(screen.queryByRole("region", { name: "Kommunikation" })).toBeNull();
    rerender(
      <JournalView
        transport={transport()}
        initial={{ kind: "day", page: day() }}
        labels={journalSv}
      />,
    );
    expect(screen.queryByRole("region", { name: "Kommunikation" })).toBeNull();
  });

  it("says how many more there are when the server cut the list", async () => {
    const user = userEvent.setup();
    render(
      <JournalView
        transport={transport()}
        initial={{
          kind: "day",
          page: day({
            communications: communications({
              counts: { ongoing: 52, resolved: 1 },
              truncated: true,
            }),
          }),
        }}
        labels={journalSv}
      />,
    );
    await user.click(screen.getByRole("button", { name: /^Kommunikation/ }));
    expect(screen.getByText("+50 fler")).toBeInTheDocument();
  });
});

describe("communicationsFrom", () => {
  it("keeps a well-formed answer, fills counts, and drops a malformed or older one", () => {
    const { matters } = communications();
    expect(communicationsFrom({ matters })?.counts).toEqual({
      ongoing: 2,
      resolved: 1,
    });
    expect(communicationsFrom(undefined)).toBeUndefined();
    expect(communicationsFrom({ matters: [{ id: "x" }] })).toBeUndefined();
    expect(
      communicationsFrom({ matters: [{ ...matters[0], state: "gone" }] }),
    ).toBeUndefined();
  });

  it("is checked beside done on a day result", () => {
    expect(
      extrasOf({ communications: communications() }).communications,
    ).toBeDefined();
    expect(extrasOf({ communications: "x" })).toEqual({});
    expect(extrasOf(undefined)).toEqual({});
  });
});

describe("the week list", () => {
  it("keeps a day with only a touched matter as a day, not a gap", () => {
    const only = day({
      summary: {
        journal_date: DATE,
        exists: false,
        status: null,
        content: null,
      },
      communications: communications(),
    });
    expect(weekSegments([only]).map((segment) => segment.kind)).toEqual([
      "day",
    ]);
    expect(
      weekSegments([{ ...only, communications: empty }]).map(
        (segment) => segment.kind,
      ),
    ).toEqual(["gap"]);
  });
});
