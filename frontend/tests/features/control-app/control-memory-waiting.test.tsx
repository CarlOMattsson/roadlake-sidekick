import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { controlEn, controlSv } from "@/features/control-app/labels";
import { MemoryView } from "@/features/control-app/memory-view";
import { waitingCounts } from "@/features/control-app/memory-waiting";
import type {
  ControlTransport,
  MemoryStatus,
} from "@/features/control-app/transport";

const source = (
  kind: MemoryStatus["sources"][number]["kind"],
  pending: number,
) => ({
  kind,
  retained: 10,
  pending,
  failed: 0,
  parked: 0,
  excluded: 0,
  oldest_pending_at: null,
});

function paused(
  pending: { journal?: number; contact?: number; task?: number } = {},
  settings: Partial<MemoryStatus["settings"]> = {},
): MemoryStatus {
  return {
    provider: "hindsight",
    settings: {
      journal: true,
      contacts: true,
      projects: false,
      tasks: true,
      paused: true,
      paused_at: null,
      version: 2,
      ...settings,
    },
    sources: [
      source("journal_entry", pending.journal ?? 0),
      source("contact", pending.contact ?? 0),
      source("project", 4),
      source("task", pending.task ?? 0),
    ],
  };
}

function transport(extra: Partial<ControlTransport> = {}): ControlTransport {
  return {
    trash: vi.fn(),
    restore: vi.fn(),
    changes: vi.fn(),
    undoPurchase: vi.fn(),
    memoryStatus: vi.fn(),
    setMemory: vi.fn(),
    activity: vi.fn(),
    ...extra,
  };
}

describe("waitingCounts", () => {
  it("counts what waits per source that is on, in the sources' order, and leaves out a source that is off", () => {
    // The project source is off: its 4 waiting records are not processed on resume.
    expect(waitingCounts(paused({ journal: 2, task: 1 }))).toEqual([
      { domain: "journal", count: 2 },
      { domain: "tasks", count: 1 },
    ]);
    expect(waitingCounts(paused())).toEqual([]);
  });
});

describe("MemoryView before resuming", () => {
  it("names what resuming will process per kind, before the resume button", () => {
    render(
      <MemoryView
        initial={paused({ journal: 2, contact: 1, task: 3 })}
        transport={transport()}
        labels={controlSv}
        recall={false}
      />,
    );
    const title = screen.getByRole("heading", {
      name: "Behandlas när du återupptar",
    });
    const count = screen.getByText("2 anteckningar, 1 kontakt och 3 uppgifter");
    const resume = screen.getByRole("button", { name: "Återuppta minnet" });
    for (const before of [title, count])
      expect(
        before.compareDocumentPosition(resume) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
  });

  it("says that nothing waits when no source that is on has anything pending", () => {
    render(
      <MemoryView
        initial={paused()}
        transport={transport()}
        labels={controlSv}
        recall={false}
      />,
    );
    expect(
      screen.getByText("Inget väntar på att behandlas."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Behandlas när du återupptar" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Öppna Dagbok" }),
    ).not.toBeInTheDocument();
  });

  it("shows nothing of it while memory runs", () => {
    render(
      <MemoryView
        initial={paused({ journal: 2 }, { paused: false })}
        transport={transport()}
        labels={controlSv}
        recall={false}
      />,
    );
    expect(
      screen.queryByText(/Behandlas när du återupptar|Inget väntar/),
    ).not.toBeInTheDocument();
  });

  it("says the count is the server's only where the host keeps writes on the device", () => {
    const scope = /^Räknat på servern\./;
    const { unmount } = render(
      <MemoryView
        initial={paused({ journal: 1 })}
        transport={transport()}
        labels={controlSv}
        recall={false}
      />,
    );
    expect(screen.queryByText(scope)).not.toBeInTheDocument();
    unmount();
    render(
      <MemoryView
        initial={paused({ journal: 1 })}
        transport={transport({ outbox: true })}
        labels={controlSv}
        recall={false}
      />,
    );
    expect(screen.getByText(scope)).toBeInTheDocument();
  });

  it("leads to the journal, where an entry is kept out of memory, when entries wait", async () => {
    const onOpen = vi.fn();
    render(
      <MemoryView
        initial={paused({ journal: 2 })}
        transport={transport()}
        labels={controlSv}
        onOpen={onOpen}
        recall={false}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Öppna Dagbok" }));
    expect(onOpen).toHaveBeenCalledWith({ room: "journal", view: "day" });
    expect(
      screen.getByText(/välj Håll utanför minnet innan du återupptar\.$/),
    ).toBeInTheDocument();
  });

  it("offers no way to the journal when only other kinds wait, or the card cannot open rooms", () => {
    const { unmount } = render(
      <MemoryView
        initial={paused({ task: 1 })}
        transport={transport()}
        labels={controlSv}
        onOpen={vi.fn()}
        recall={false}
      />,
    );
    expect(screen.getByText("1 uppgift")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Öppna Dagbok" }),
    ).not.toBeInTheDocument();
    unmount();
    render(
      <MemoryView
        initial={paused({ journal: 1 })}
        transport={transport()}
        labels={controlSv}
        recall={false}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Öppna Dagbok" }),
    ).not.toBeInTheDocument();
  });

  it("says the same in English (locale parity)", () => {
    render(
      <MemoryView
        initial={paused({ journal: 1, task: 2 })}
        transport={transport({ outbox: true })}
        labels={controlEn}
        onOpen={vi.fn()}
        recall={false}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Processed when you resume" }),
    ).toBeInTheDocument();
    expect(screen.getByText("1 entry and 2 tasks")).toBeInTheDocument();
    expect(screen.getByText(/^Counted on the server\./)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open Journal" }),
    ).toBeInTheDocument();
    for (const key of [
      "waitingTitle",
      "waitingNone",
      "waitingScope",
      "waitingOpenJournal",
      "waitingExclude",
    ] as const) {
      expect(controlSv[key]).not.toBe(controlEn[key]);
    }
  });

  it("says in the inline card, which has no way there, where an entry is kept out of memory", () => {
    for (const labels of [controlSv, controlEn]) {
      const { unmount } = render(
        <MemoryView
          initial={paused({ journal: 2 })}
          transport={transport()}
          labels={labels}
          recall={false}
        />,
      );
      expect(screen.getByText(labels.waitingExcludeThere)).toBeInTheDocument();
      unmount();
    }
    expect(controlSv.waitingExcludeThere).toMatch(
      /Håll utanför minnet.*Dagbok/,
    );
    expect(controlEn.waitingExcludeThere).toMatch(
      /Keep out of memory.*Journal/,
    );
  });

  it("leaves that line out when no entry waits, and in the full view", () => {
    const { unmount } = render(
      <MemoryView
        initial={paused({ task: 1 })}
        transport={transport()}
        labels={controlSv}
        recall={false}
      />,
    );
    expect(
      screen.queryByText(controlSv.waitingExcludeThere),
    ).not.toBeInTheDocument();
    unmount();
    render(
      <MemoryView
        initial={paused({ journal: 1 })}
        transport={transport()}
        labels={controlSv}
      />,
    );
    expect(
      screen.queryByText(controlSv.waitingExcludeThere),
    ).not.toBeInTheDocument();
  });

  it("keeps each source's On or Off and switch in the paused inline card, with the counts in the full view", () => {
    const view = (recall: boolean) => (
      <MemoryView
        initial={paused({ journal: 2 })}
        transport={transport()}
        labels={controlSv}
        recall={recall}
      />
    );
    const { unmount } = render(view(false));
    expect(screen.getAllByRole("switch")).toHaveLength(4);
    expect(screen.getAllByText("På")).toHaveLength(3);
    expect(screen.getByText("Av")).toBeInTheDocument();
    expect(screen.queryByText(/i minnet/)).not.toBeInTheDocument();
    unmount();
    render(view(true));
    expect(screen.getAllByText(/i minnet/).length).toBeGreaterThan(0);
  });
});
