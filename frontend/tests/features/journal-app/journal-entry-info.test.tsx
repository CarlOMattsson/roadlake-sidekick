import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EntryInfo } from "@/features/journal-app/entry-info";
import {
  entryInfoLevels,
  type MemoryStatusState,
} from "@/features/journal-app/entry-info-levels";
import {
  entryInfoEn,
  entryInfoSv,
} from "@/features/journal-app/entry-info-labels";
import { JournalView } from "@/features/journal-app/journal-view";
import { journalEn, journalSv } from "@/features/journal-app/labels";
import {
  createMemoryStatusRead,
  type MemoryStatusRead,
} from "@/features/journal-app/memory-transport";
import type {
  JournalEntry,
  JournalTransport,
} from "@/features/journal-app/transport";

const status = (
  settings: Partial<MemoryStatusRead["settings"]> = {},
  provider: MemoryStatusRead["provider"] = "hindsight",
): MemoryStatusRead => ({
  provider,
  settings: {
    journal: true,
    contacts: true,
    projects: true,
    tasks: true,
    paused: false,
    version: 1,
    ...settings,
  },
  sources: [],
});
const ready = (read: MemoryStatusRead): MemoryStatusState => ({
  phase: "ready",
  status: read,
});
const none: MemoryStatusState = { phase: "none" };

describe("the entry's three levels", () => {
  it("keeps an entry only on the phone on the phone, out of the memory's reach and readable by none", () => {
    for (const state of [none, ready(status({ paused: true }))])
      expect(
        entryInfoLevels({
          queued: "phone",
          memoryExcluded: false,
          status: state,
        }),
      ).toEqual({ storage: "phone", memory: "afterSync", access: "phoneOnly" });
  });

  it("says the server holds it, and that a change waits on the phone when one does", () => {
    expect(
      entryInfoLevels({ queued: false, memoryExcluded: false, status: none })
        .storage,
    ).toBe("server");
    expect(
      entryInfoLevels({ queued: true, memoryExcluded: false, status: none }),
    ).toEqual({
      storage: "serverChangeWaiting",
      memory: "notExcluded",
      access: "connections",
    });
  });

  it.each([
    [
      "the entry kept out, before every setting",
      true,
      ready(status({ journal: false, paused: true })),
      "excluded",
    ],
    [
      "the journal off as a source, before a pause",
      false,
      ready(status({ journal: false, paused: true })),
      "sourceOff",
    ],
    [
      "a pause, before a service that does not answer",
      false,
      ready(status({ paused: true }, "off")),
      "paused",
    ],
    [
      "a service that does not answer",
      false,
      ready(status({}, "off")),
      "serviceDown",
    ],
    [
      "the journal on and the entry not kept out",
      false,
      ready(status()),
      "included",
    ],
    [
      "the journal on, the entry's choice not said",
      undefined,
      ready(status()),
      "sourceOn",
    ],
    [
      "the settings being read",
      false,
      { phase: "loading" } as const,
      "loading",
    ],
    [
      "the settings unread, the entry not kept out",
      false,
      { phase: "failed" } as const,
      "notExcluded",
    ],
    [
      "the entry kept out, the settings unread",
      true,
      { phase: "failed" } as const,
      "excluded",
    ],
    ["nothing known", undefined, none, "unknown"],
  ] as const)("memory: %s", (_name, memoryExcluded, state, memory) => {
    expect(
      entryInfoLevels({ queued: false, memoryExcluded, status: state }).memory,
    ).toBe(memory);
  });

  it("has a sentence for every level in both languages, each ending with a full stop", () => {
    for (const labels of [entryInfoSv, entryInfoEn])
      for (const group of [
        labels.entryStorage,
        labels.entryMemory,
        labels.entryAccess,
      ])
        for (const text of Object.values(group)) expect(text).toMatch(/\.$/);
    expect(Object.keys(entryInfoSv.entryMemory).sort()).toEqual(
      Object.keys(entryInfoEn.entryMemory).sort(),
    );
    // The memory is Sidekick's, never Claude's.
    expect(entryInfoSv.entryInfoMemory).toBe("Sidekicks minne");
  });
});

describe("the information in the entry's ⋯", () => {
  it("names the three levels apart and reads the memory's settings once", async () => {
    const read = vi.fn().mockResolvedValue(status({ paused: true }));
    render(
      <EntryInfo
        labels={journalSv}
        queued={false}
        memoryExcluded={false}
        readMemoryStatus={read}
      />,
    );
    const terms = screen.getAllByRole("term").map((term) => term.textContent);
    expect(terms).toEqual(["Lagring och synk", "Sidekicks minne", "Åtkomst"]);
    expect(screen.getByText(journalSv.entryStorage.server)).toBeVisible();
    expect(screen.getByText(journalSv.loading)).toBeVisible();
    expect(await screen.findByText(journalSv.entryMemory.paused)).toBeVisible();
    expect(screen.getByText(journalSv.entryAccess.connections)).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    // Without the shell's way to Control there are no links.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("falls back to the entry's own choice when the settings cannot be read", async () => {
    const read = vi.fn().mockRejectedValue(new Error("offline"));
    render(
      <EntryInfo
        labels={journalEn}
        queued={false}
        memoryExcluded={false}
        readMemoryStatus={read}
      />,
    );
    expect(
      await screen.findByText(journalEn.entryMemory.notExcluded),
    ).toBeVisible();
  });

  it("asks nothing for an entry only on the phone, and offers no way on", () => {
    const read = vi.fn();
    const onOpenControl = vi.fn();
    render(
      <EntryInfo
        labels={journalSv}
        queued="phone"
        readMemoryStatus={read}
        onOpenControl={onOpenControl}
      />,
    );
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByText(journalSv.entryStorage.phone)).toBeVisible();
    expect(screen.getByText(journalSv.entryMemory.afterSync)).toBeVisible();
    expect(screen.getByText(journalSv.entryAccess.phoneOnly)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("leads on to the memory settings and to Connections", async () => {
    const user = userEvent.setup();
    const onOpenControl = vi.fn();
    render(
      <EntryInfo
        labels={journalEn}
        queued={false}
        memoryExcluded
        onOpenControl={onOpenControl}
      />,
    );
    expect(screen.getByText(journalEn.entryMemory.excluded)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Memory settings" }));
    await user.click(screen.getByRole("button", { name: "Connections" }));
    expect(onOpenControl.mock.calls).toEqual([["memory"], ["connections"]]);
  });
});

describe("the entry's ⋯ in the journal", () => {
  const entry: JournalEntry = {
    id: "019f0000-0000-7000-8000-0000000000e1",
    source_id: "019f0000-0000-7000-8000-0000000000s1",
    journal_date: "2026-10-24",
    occurred_at: null,
    title: "Mötet om offerten",
    summary: "Kunden vill ha offerten före fredag.",
    summary_by: null,
    memory_excluded: false,
    key_points: [],
    project_ids: [],
    task_ids: [],
    contact_ids: [],
    tags: [],
    archived: false,
    version: 3,
  };

  it("stands without the trash tools, with the information alone, and opens Control from it", async () => {
    const user = userEvent.setup();
    const onRoute = vi.fn();
    const transport = {
      getDay: vi.fn(),
      getEntry: vi.fn().mockResolvedValue({ entry }),
      getDraft: vi.fn(),
      updateDraft: vi.fn(),
      rejectDraft: vi.fn(),
      finalizeDraft: vi.fn(),
      updateEntry: vi.fn(),
      appendEntryText: vi.fn(),
      memoryStatus: vi.fn().mockResolvedValue(status({ journal: false })),
    } satisfies JournalTransport;
    render(
      <JournalView
        transport={transport}
        initial={{ kind: "entry", id: entry.id }}
        labels={journalSv}
        onRoute={onRoute}
      />,
    );
    await screen.findByRole("heading", { name: entry.title });
    await user.click(
      screen.getByRole("button", { name: journalSv.entryMoreActions }),
    );
    expect(
      screen.queryByRole("button", { name: journalSv.deleteEntry }),
    ).toBeNull();
    const info = screen
      .getByText(journalSv.entryInfo)
      .closest(".journal-entry-info") as HTMLElement;
    expect(
      await within(info).findByText(journalSv.entryMemory.sourceOff),
    ).toBeVisible();
    await user.click(
      within(info).getByRole("button", { name: "Minnesinställningar" }),
    );
    expect(onRoute).toHaveBeenCalledWith({ room: "control", view: "memory" });
  });

  it("reads the memory's settings only where the host answers get_memory_status", async () => {
    const call = vi.fn().mockResolvedValue(status());
    expect(createMemoryStatusRead(call, false).memoryStatus).toBeUndefined();
    await createMemoryStatusRead(call, true).memoryStatus!();
    expect(call).toHaveBeenCalledWith("get_memory_status", {});
  });
});
