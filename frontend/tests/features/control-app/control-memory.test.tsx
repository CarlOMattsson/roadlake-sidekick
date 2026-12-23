import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { controlEn, controlSv } from "@/features/control-app/labels";
import { MemoryView } from "@/features/control-app/memory-view";
import type {
  ControlTransport,
  MemoryStatus,
  SetMemoryResult,
} from "@/features/control-app/transport";

/** A row's meta line, matched on its whole text: each "·" part is a span of its own. */
const metaLine = (text: string) => (_: string, el: Element | null) =>
  !!el?.classList.contains("control-row-secondary") && el.textContent === text;

/** An error as the app client throws it: only the closed code is read by the view. */
function fail(code: string): Error {
  return Object.assign(new Error(code), { code });
}

const settings = {
  journal: true,
  contacts: false,
  projects: true,
  tasks: false,
  paused: false,
  paused_at: null,
  version: 4,
};
const status: MemoryStatus = {
  settings,
  provider: "hindsight",
  sources: [
    {
      kind: "journal_entry",
      retained: 12,
      pending: 2,
      failed: 0,
      parked: 0,
      excluded: 0,
      oldest_pending_at: null,
    },
    {
      kind: "project",
      retained: 1,
      pending: 0,
      failed: 1,
      parked: 0,
      excluded: 0,
      oldest_pending_at: null,
    },
  ],
};

function makeTransport(
  setMemory: ControlTransport["setMemory"],
  after: MemoryStatus = status,
): ControlTransport {
  return {
    trash: vi.fn(),
    restore: vi.fn(),
    changes: vi.fn(),
    undoPurchase: vi.fn(),
    memoryStatus: vi.fn(() => Promise.resolve(after)),
    setMemory,
    activity: vi.fn(),
  };
}

const needsConfirmation = (documents: number | null): SetMemoryResult => ({
  status: "needs_confirmation",
  settings,
  turning_off: [{ domain: "journal", documents }],
});

describe("MemoryView status", () => {
  it("draws each domain as a switch with a track and a knob and no visible On/Off text; the state leads the meta line", () => {
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    const on = screen.getByRole("switch", { name: "Dagbok: på" });
    const off = screen.getByRole("switch", { name: "Kontakter: av" });

    expect(on).toHaveAttribute("aria-checked", "true");
    expect(off).toHaveAttribute("aria-checked", "false");
    for (const element of [on, off]) {
      expect(element.querySelector(".sk-switch__track")).not.toBeNull();
      expect(element.querySelector(".sk-switch__knob")).not.toBeNull();
    }
    // The switch has no word of its own: its name is the aria-label, its visible content is the track alone.
    for (const element of [on, off]) {
      expect(element.querySelector(".sk-switch__label")).toBeNull();
      expect(element.textContent).toBe("");
      expect(element.querySelector(".sk-switch__track")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    }
    // The mode is the first word of the row's meta line instead.
    const metaOf = (element: HTMLElement) =>
      element.closest("li")?.querySelector(".control-row-secondary")
        ?.textContent ?? "";
    expect(metaOf(on)).toMatch(/^På · /);
    expect(metaOf(off)).toBe("Av · inte med i minnet");
  });

  it("says on, shows counts per domain and one visible switch each", () => {
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Minnet är på" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(metaLine("På · 12 anteckningar i minnet · 2 på väg")),
    ).toBeVisible();
    expect(
      screen.getByText(
        metaLine("På · 1 projekt i minnet · 1 väntar på minnet"),
      ),
    ).toBeVisible();
    // Both domains that are off say so; neither shows a count.
    expect(
      screen.getAllByText(metaLine("Av · inte med i minnet")),
    ).toHaveLength(2);
    expect(screen.getByRole("switch", { name: "Dagbok: på" })).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Kontakter: av" }),
    ).not.toBeChecked();
  });

  it("an on domain without a count says the count is unknown", () => {
    render(
      <MemoryView
        initial={{ ...status, sources: [] }}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    // Journal and projects are on but have no count; contacts and tasks are off.
    expect(screen.getAllByText(metaLine("På · Antal okänt"))).toHaveLength(2);
    expect(
      screen.getAllByText(metaLine("Av · inte med i minnet")),
    ).toHaveLength(2);
    expect(screen.queryByText("inget antal")).toBeNull();
  });

  it("a paused memory dims the domain rows and says paused on the on switches", () => {
    render(
      <MemoryView
        initial={{ ...status, settings: { ...settings, paused: true } }}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(screen.getByRole("list", { name: "Sidekicks minne" })).toHaveClass(
      "control-list-paused",
    );
    // The switches carry no text; the paused mode leads the meta line of the two rows that are on.
    expect(screen.getByRole("switch", { name: "Dagbok: på" }).textContent).toBe(
      "",
    );
    expect(
      screen.getByText(
        metaLine("På · pausad · 12 anteckningar i minnet · 2 väntar"),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        metaLine("På · pausad · 1 projekt i minnet · 1 väntar på minnet"),
      ),
    ).toBeVisible();
    expect(
      screen.getAllByText(metaLine("Av · inte med i minnet")),
    ).toHaveLength(2);
    expect(screen.getByRole("switch", { name: "Dagbok: på" })).toBeChecked();
  });

  it("a running memory does not dim the rows", () => {
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(
      screen.getByRole("list", { name: "Sidekicks minne" }),
    ).not.toHaveClass("control-list-paused");
    expect(
      screen.getByText(metaLine("På · 12 anteckningar i minnet · 2 på väg")),
    ).toBeVisible();
    expect(screen.queryByText(/pausad/)).toBeNull();
  });

  it("puts the headline alone in the head row, and the pause is the list's action row under it", () => {
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    const heading = screen.getByRole("heading", { name: "Minnet är på" });
    const pause = screen.getByRole("button", { name: "Pausa minnet" });
    const text = heading.parentElement as HTMLElement;
    const headrow = text.parentElement as HTMLElement;
    expect(text).toHaveClass("control-headrow-text");
    expect(headrow).toHaveClass("control-headrow");
    // The head row holds the text and nothing else: no button in it.
    expect(headrow.children).toHaveLength(1);
    expect(headrow.querySelector("button")).toBeNull();
    expect(text.querySelector("p.control-headrow-meta")).toHaveTextContent(
      "2 av 4 källor",
    );
    // The pause comes right under the head row, as an action row with a glyph, not as a button.
    expect(pause).toHaveClass("sk-action-row", "control-pause");
    expect(pause).not.toHaveClass("sk-btn--secondary");
    expect(pause).not.toHaveClass("sk-btn--compact");
    expect(headrow.nextElementSibling).toBe(pause);
    expect(pause.querySelector("svg")).not.toBeNull();
  });

  it("swaps the pause glyph and text for a play glyph and 'Återuppta minnet' while paused, and the English action row says the same", () => {
    const { unmount } = render(
      <MemoryView
        initial={{ ...status, settings: { ...settings, paused: true } }}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    const resume = screen.getByRole("button", { name: "Återuppta minnet" });
    expect(resume).toHaveClass("sk-action-row", "control-pause");
    expect(resume.querySelector("svg")).not.toBeNull();
    unmount();
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlEn}
      />,
    );
    const pause = screen.getByRole("button", { name: "Pause memory" });
    expect(pause).toHaveClass("sk-action-row", "control-pause");
    expect(pause.previousElementSibling).toHaveClass("control-headrow");
  });

  it("sets pausing, a source off, the owner's records and Borttaget apart in Så fungerar minnet, as the server does them", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    const fold = screen.getByRole("button", { name: "Så fungerar minnet" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    const [pause, off, own, trash] = controlSv.how;
    for (const entry of controlSv.how) {
      const term = screen.getByText(entry.term, { selector: "dt" });
      expect(term).toBeVisible();
      expect(term.nextElementSibling).toHaveTextContent(entry.text);
    }
    // Pausing sends nothing new and recall answers "paused"; what is kept stays.
    expect(pause!.text).toMatch(/Claude kan inte fråga/);
    expect(pause!.text).toMatch(/Sparade fakta finns kvar/);
    // Off: the sync forgets the source's facts, and on again imports it anew.
    expect(off!.text).toMatch(/glömmer fakta från den/);
    expect(off!.text).toMatch(/från början/);
    expect(own!.text).toMatch(/aldrig/);
    expect(trash!.text).toMatch(/raderas för gott/);
    expect(screen.queryByText(controlSv.pausedNote)).toBeNull();
    // Before the first press the button's own line says what a pause does, and the button names it as its description.
    expect(screen.getByText(controlSv.pauseNote)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Pausa minnet" }),
    ).toHaveAccessibleDescription(controlSv.pauseNote);
    unmount();
    render(
      <MemoryView
        initial={{ ...status, settings: { ...settings, paused: true } }}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(screen.getByText(controlSv.pausedNote)).toBeVisible();
    expect(screen.queryByText(controlSv.pauseNote)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Återuppta minnet" }),
    ).toHaveAccessibleDescription(controlSv.pausedNote);
  });

  it("names the help's entries as situations, so none reads as a second pause button", () => {
    for (const labels of [controlSv, controlEn])
      expect(labels.how.map((entry) => entry.term)).not.toContain(labels.pause);
    expect(controlSv.how[0]!.term).toBe("När minnet är pausat");
    expect(controlEn.how[0]!.term).toBe("While memory is paused");
  });

  it("says what a pause does in the inline card too, where the button sends it at once", () => {
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlEn}
        recall={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Pause memory" }),
    ).toHaveAccessibleDescription(controlEn.pauseNoteShort);
    expect(screen.queryByText(controlEn.memoryExplain)).toBeNull();
  });

  it("says in the inline card's short lines that new text waits, that Claude can't ask, that nothing is forgotten and when", () => {
    for (const text of [controlSv.pauseNoteShort, controlSv.pausedNoteShort]) {
      expect(text).toMatch(/Ny text väntar/);
      expect(text).toMatch(/Claude kan inte fråga/);
      expect(text).toMatch(/Inget glöms/);
    }
    for (const text of [controlEn.pauseNoteShort, controlEn.pausedNoteShort]) {
      expect(text).toMatch(/New text waits/);
      expect(text).toMatch(/Claude can’t ask/);
      expect(text).toMatch(/Nothing is lost/);
    }
    expect(controlSv.pauseNoteShort).toMatch(/Gäller direkt\.$/);
    expect(controlEn.pauseNoteShort).toMatch(/Takes effect at once\.$/);
  });

  it("says what Off means under Källor, and never calls the memory deleted, gone or permanent in its new lines", () => {
    for (const labels of [controlSv, controlEn]) {
      for (const text of [
        labels.pauseNote,
        labels.pausedNote,
        labels.sourcesNote,
        labels.memoryExplain,
        ...labels.how.slice(0, 3).map((entry) => entry.text),
      ])
        expect(text).not.toMatch(/rader|borta|för gott|permanent|delet|gone/i);
      // Off says, before any switch is touched, that the saved facts are forgotten and the owner's records stay.
      expect(labels.sourcesNote).toMatch(/glömmer|forgets/);
      expect(labels.how).toHaveLength(5);
    }
    expect(controlEn.how[0]!.text).toMatch(/Claude can’t ask/);
    expect(controlEn.sourcesNote).toMatch(/^Off:/);
    // A pause says the same three things before it is pressed, in the form of Off.
    expect(controlSv.pauseNote).toMatch(/^Paus: ny text väntar/);
    expect(controlSv.pauseNote).toMatch(/finns kvar/);
    expect(controlSv.pauseNote).toMatch(/Claude kan inte fråga/);
    expect(controlEn.pauseNote).toMatch(/^Pause: new text waits/);
    expect(controlEn.pauseNote).toMatch(/Claude can’t ask/);
    // When each takes effect, in the words every room uses: a pause at once, Off after the yes.
    expect(controlSv.pauseNote).toMatch(/Gäller direkt\.$/);
    expect(controlSv.sourcesNote).toMatch(/Gäller när du bekräftar\.$/);
    expect(controlEn.pauseNote).toMatch(/Takes effect at once\.$/);
    expect(controlEn.sourcesNote).toMatch(/Takes effect when you confirm\.$/);
  });

  it("says that a pause and a source off touch only the memory, not sync or access", () => {
    for (const text of [
      controlSv.pauseNote,
      controlSv.pausedNote,
      controlSv.sourcesNote,
    ])
      expect(text).toMatch(/synk och åtkomst/i);
    for (const text of [
      controlEn.pauseNote,
      controlEn.pausedNote,
      controlEn.sourcesNote,
    ])
      expect(text).toMatch(/sync and access/i);
    expect(controlSv.how.at(-1)!.term).toBe("Synk och åtkomst");
    expect(controlEn.how.at(-1)!.term).toBe("Sync and access");
  });

  it("keeps the 'N på väg' form for the records on their way", () => {
    expect(controlSv.countWaiting(2)).toBe("2 på väg");
    expect(controlEn.countWaiting(2)).toBe("2 on the way");
  });

  it("names the modes in both languages (locale parity)", () => {
    expect(controlSv.domainOn).toBe("På");
    expect(controlSv.domainOnPaused).toBe("På · pausad");
    expect(controlEn.domainOn).toBe("On");
    expect(controlEn.domainOnPaused).toBe("On · paused");
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlEn}
      />,
    );
    expect(
      screen.getByText(metaLine("On · 12 entries in memory · 2 on the way")),
    ).toBeVisible();
    const sw = screen.getByRole("switch", { name: "Journal: on" });
    expect(sw.textContent).toBe("");
  });

  it.each([
    [
      { ...status, settings: { ...settings, paused: true } },
      "Minnet är pausat",
    ],
    [
      {
        ...status,
        settings: { ...settings, journal: false, projects: false },
      },
      "Minnet är av",
    ],
  ])("headline %#", (given, headline) => {
    render(
      <MemoryView
        initial={given}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(screen.getByRole("heading", { name: headline })).toBeVisible();
  });

  it("a service that does not answer says so in one warning box with one action, and the headline agrees with it", async () => {
    const user = userEvent.setup();
    const transport = makeTransport(vi.fn());
    render(
      <MemoryView
        initial={{ ...status, provider: "off" }}
        transport={transport}
        labels={controlSv}
      />,
    );
    // The headline does not say the plain "Minnet är på" beside a box that says the opposite.
    const headline = screen.getByRole("heading", {
      name: "Minnet är på, men tjänsten svarar inte",
    });
    expect(headline).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Minnet är på" })).toBeNull();
    const box = screen
      .getByText(controlSv.providerOffTitle)
      .closest(".sk-message") as HTMLElement;
    expect(box).toHaveClass("sk-message--warning");
    expect(box).toHaveAttribute("role", "status");
    expect(box).toHaveTextContent(controlSv.providerOff);
    expect(
      box.compareDocumentPosition(headline) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Its one action reads the status again, and the box goes when the service answers.
    const retry = within(box).getByRole("button", { name: "Försök igen" });
    expect(within(box).getAllByRole("button")).toHaveLength(1);
    await user.click(retry);
    expect(transport.memoryStatus).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("heading", { name: "Minnet är på" }),
    ).toBeVisible();
    expect(screen.queryByText(controlSv.providerOffTitle)).toBeNull();
  });

  it("says the same in English", () => {
    render(
      <MemoryView
        initial={{ ...status, provider: "off" }}
        transport={makeTransport(vi.fn())}
        labels={controlEn}
      />,
    );
    expect(
      screen.getByRole("heading", {
        name: "Memory is on, but the service is not answering",
      }),
    ).toBeVisible();
    expect(
      within(
        screen
          .getByText(controlEn.providerOffTitle)
          .closest(".sk-message") as HTMLElement,
      ).getByRole("button", { name: "Try again" }),
    ).toBeVisible();
  });

  it("a fake provider says it is a test service in an info box at the top", () => {
    render(
      <MemoryView
        initial={{ ...status, provider: "fake" }}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(screen.getByRole("heading", { name: "Minnet är på" })).toBeVisible();
    const box = screen
      .getByText(controlSv.providerFakeTitle)
      .closest(".sk-message") as HTMLElement;
    expect(box).toHaveClass("sk-message--info");
    expect(box).toHaveTextContent(controlSv.providerFake);
  });

  it("a paused memory with a provider that is off keeps the paused headline and the warning box", () => {
    render(
      <MemoryView
        initial={{
          ...status,
          provider: "off",
          settings: { ...settings, paused: true },
        }}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Minnet är pausat" }),
    ).toBeVisible();
    expect(
      screen.getByText(controlSv.providerOffTitle).closest(".sk-message"),
    ).toHaveClass("sk-message--warning");
  });

  it("a healthy provider keeps the plain headline and shows no message box", () => {
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    expect(screen.getByRole("heading", { name: "Minnet är på" })).toBeVisible();
    expect(screen.queryByText(controlSv.providerOffTitle)).toBeNull();
    expect(screen.queryByText(controlSv.providerFakeTitle)).toBeNull();
  });
});

describe("MemoryView changes", () => {
  it("turning a domain ON is sent at once, without confirm", async () => {
    const user = userEvent.setup();
    const setMemory = vi.fn(() =>
      Promise.resolve<SetMemoryResult>({
        status: "updated",
        settings: { ...settings, contacts: true, version: 5 },
        turning_off: [],
      }),
    );
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(setMemory)}
        labels={controlSv}
      />,
    );
    await user.click(screen.getByRole("switch", { name: "Kontakter: av" }));
    expect(setMemory).toHaveBeenCalledTimes(1);
    expect(setMemory).toHaveBeenCalledWith({
      expectedVersion: 4,
      domain: "contacts",
      value: true,
    });
    expect(await screen.findByText(controlSv.memorySaved)).toBeVisible();
  });

  it("pause and resume send paused with the version", async () => {
    const user = userEvent.setup();
    const setMemory = vi.fn(() =>
      Promise.resolve<SetMemoryResult>({
        status: "updated",
        settings: { ...settings, paused: true, version: 5 },
        turning_off: [],
      }),
    );
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(setMemory)}
        labels={controlSv}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Pausa minnet" }));
    expect(setMemory).toHaveBeenCalledWith({
      expectedVersion: 4,
      paused: true,
    });
  });

  it.each([
    ["confirmation_declined", controlSv, "Inte bekräftat. Inget har ändrats."],
    [
      "confirmation_unavailable",
      controlSv,
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    ],
    ["confirmation_declined", controlEn, "Not confirmed. Nothing was changed."],
  ])(
    "a refused confirmation (%s) says its own sentence, without a retry",
    async (code, labels, sentence) => {
      const user = userEvent.setup();
      const setMemory = vi.fn(() => Promise.reject(fail(code)));
      render(
        <MemoryView
          initial={status}
          transport={makeTransport(setMemory)}
          labels={labels}
        />,
      );
      await user.click(
        screen.getByRole("button", {
          name: labels === controlSv ? "Pausa minnet" : "Pause memory",
        }),
      );
      const note = await screen.findByText(sentence);
      // The owner's own "no" is a calm note; a phone without a lock is a caution.
      expect(note).toHaveAttribute(
        "data-refusal",
        code === "confirmation_declined" ? "declined" : "no_lock",
      );
      expect(
        screen.queryByRole("button", {
          name: labels === controlSv ? "Försök igen" : "Try again",
        }),
      ).toBeNull();
      expect(setMemory).toHaveBeenCalledTimes(1);
    },
  );

  it("a stale version reads the status again, says nothing was changed and names what moved", async () => {
    const user = userEvent.setup();
    const setMemory = vi.fn(() => Promise.reject(fail("conflict")));
    const transport = makeTransport(setMemory, {
      ...status,
      settings: { ...settings, paused: true, version: 9 },
    });
    render(
      <MemoryView initial={status} transport={transport} labels={controlSv} />,
    );
    await user.click(screen.getByRole("switch", { name: "Kontakter: av" }));
    const notice = await screen.findByText("Inget ändrades");
    const box = notice.closest(".control-changed")!;
    expect(box).toHaveTextContent(
      "Minnesinställningarna ändrades på annat håll. De visas som de är nu.",
    );
    expect(box).toHaveTextContent("Minnet pausades");
    expect(transport.memoryStatus).toHaveBeenCalledTimes(1);
    // The next change takes it away while it is on its way.
    setMemory.mockImplementationOnce(() => new Promise(() => undefined));
    await user.click(screen.getByRole("switch", { name: "Kontakter: av" }));
    expect(screen.queryByText("Inget ändrades")).toBeNull();
  });
});

describe("MemoryView when the settings changed and cannot be read again", () => {
  it("says nothing was changed and does not claim the settings shown are current", async () => {
    const user = userEvent.setup();
    const setMemory = vi.fn(() => Promise.reject(fail("conflict")));
    const transport = makeTransport(setMemory);
    transport.memoryStatus = vi.fn(() => Promise.reject(new Error("down")));
    render(
      <MemoryView initial={status} transport={transport} labels={controlSv} />,
    );
    await user.click(screen.getByRole("switch", { name: "Kontakter: av" }));
    const box = (await screen.findByText("Inget ändrades")).closest(
      ".control-changed",
    )!;
    expect(box).toHaveTextContent(
      "Minnesinställningarna ändrades på annat håll. Det gick inte att läsa in dem igen",
    );
    expect(box).not.toHaveTextContent("De visas som de är nu");
  });
});

describe("MemoryView turning a domain OFF needs an explicit confirmation", () => {
  it("asks first, shows what Sidekick forgets, and sends confirm only after the button", async () => {
    const user = userEvent.setup();
    const setMemory = vi
      .fn<ControlTransport["setMemory"]>()
      .mockResolvedValueOnce(needsConfirmation(12))
      .mockResolvedValueOnce({
        status: "updated",
        settings: { ...settings, journal: false, version: 5 },
        turning_off: [{ domain: "journal", documents: 12 }],
      });
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(setMemory)}
        labels={controlSv}
      />,
    );

    await user.click(screen.getByRole("switch", { name: "Dagbok: på" }));

    // Step 1: the host answered needs_confirmation; nothing was confirmed.
    expect(setMemory).toHaveBeenCalledTimes(1);
    expect(setMemory).toHaveBeenLastCalledWith({
      expectedVersion: 4,
      domain: "journal",
      value: false,
    });
    const question = screen.getByRole("group", {
      name: "Slå av minnet av dagboken?",
    });
    // Apart, a sentence each: the saved facts, what is on its way, the owner's own entries, turning it on again.
    for (const line of [
      "Sidekick slutar läsa dagboken och glömmer fakta från 12 anteckningar inom några minuter.",
      "Inget av det som är på väg därifrån sparas.",
      "Själva dagboken, synken och åtkomsten ändras inte.",
      "Slår du på källan igen byggs minnet av den upp från början, och texten skickas till språkmodellen på nytt.",
    ])
      expect(within(question).getByText(line)).toBeVisible();
    expect(question).not.toHaveTextContent(/radera/i);
    // It stands under the Dagbok row, whose switch still says on.
    expect(question.closest("li")).toHaveTextContent("Dagbok");
    expect(screen.getByRole("switch", { name: "Dagbok: på" })).toBeChecked();
    await waitFor(() => expect(question).toHaveFocus());
    // The other controls wait while the question is open.
    expect(
      screen.getByRole("switch", { name: "Kontakter: av" }),
    ).toBeDisabled();

    // Step 2: only the explicit button sends confirm: true, with the version the host answered for.
    await user.click(
      screen.getByRole("button", { name: "Ja, slå av minnet av dagboken" }),
    );
    expect(setMemory).toHaveBeenCalledTimes(2);
    expect(setMemory).toHaveBeenLastCalledWith({
      expectedVersion: 4,
      domain: "journal",
      value: false,
      confirm: true,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("group", { name: "Slå av minnet av dagboken?" }),
      ).toBeNull(),
    );
  });

  it("Cancel sends nothing", async () => {
    const user = userEvent.setup();
    const setMemory = vi
      .fn<ControlTransport["setMemory"]>()
      .mockResolvedValue(needsConfirmation(12));
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(setMemory)}
        labels={controlSv}
      />,
    );
    await user.click(screen.getByRole("switch", { name: "Dagbok: på" }));
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(setMemory).toHaveBeenCalledTimes(1);
    expect(setMemory.mock.calls.some(([c]) => c.confirm === true)).toBe(false);
    expect(
      screen.queryByRole("group", { name: "Slå av minnet av dagboken?" }),
    ).toBeNull();
    expect(screen.getByRole("switch", { name: "Dagbok: på" })).toBeEnabled();
  });

  it("Cancel comes first in the question, so Tab reaches it before the red button", async () => {
    const user = userEvent.setup();
    const setMemory = vi
      .fn<ControlTransport["setMemory"]>()
      .mockResolvedValue(needsConfirmation(12));
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(setMemory)}
        labels={controlSv}
      />,
    );
    await user.click(screen.getByRole("switch", { name: "Dagbok: på" }));
    const question = screen.getByRole("group", {
      name: "Slå av minnet av dagboken?",
    });
    await waitFor(() => expect(question).toHaveFocus());
    expect(
      within(question)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Avbryt", "Ja, slå av minnet av dagboken"]);

    await user.tab();
    expect(
      within(question).getByRole("button", { name: "Avbryt" }),
    ).toHaveFocus();
    await user.tab();
    expect(
      within(question).getByRole("button", {
        name: "Ja, slå av minnet av dagboken",
      }),
    ).toHaveFocus();
  });

  it("without a count the question says Sidekick forgets what it remembers", async () => {
    const user = userEvent.setup();
    const setMemory = vi
      .fn<ControlTransport["setMemory"]>()
      .mockResolvedValue(needsConfirmation(null));
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(setMemory)}
        labels={controlSv}
      />,
    );
    await user.click(screen.getByRole("switch", { name: "Dagbok: på" }));
    expect(
      screen.getByRole("group", { name: "Slå av minnet av dagboken?" }),
    ).toHaveTextContent(
      "Sidekick slutar läsa dagboken och glömmer det den minns därifrån inom några minuter.",
    );
    expect(
      screen.getByRole("group", { name: "Slå av minnet av dagboken?" }),
    ).not.toHaveTextContent(/radera/i);
  });

  it("a stale version on the confirmed call closes the question and reads again", async () => {
    const user = userEvent.setup();
    const setMemory = vi
      .fn<ControlTransport["setMemory"]>()
      .mockResolvedValueOnce(needsConfirmation(12))
      .mockRejectedValueOnce(fail("conflict"));
    // Contacts were turned on elsewhere while the owner confirmed.
    const transport = makeTransport(setMemory, {
      ...status,
      settings: { ...settings, contacts: true, version: 5 },
    });
    render(
      <MemoryView initial={status} transport={transport} labels={controlSv} />,
    );
    await user.click(screen.getByRole("switch", { name: "Dagbok: på" }));
    await user.click(
      screen.getByRole("button", { name: "Ja, slå av minnet av dagboken" }),
    );
    const box = (await screen.findByText("Inget ändrades")).closest(
      ".control-changed",
    )!;
    expect(box).toHaveTextContent(
      "Minnesinställningarna ändrades medan du bekräftade.",
    );
    expect(box).toHaveTextContent("Kontakter slogs på");
    expect(
      screen.queryByRole("group", { name: "Slå av minnet av dagboken?" }),
    ).toBeNull();
    expect(transport.memoryStatus).toHaveBeenCalledTimes(1);
  });

  it("after the confirmed switch-off the count reads forgetting until a later status read", async () => {
    const user = userEvent.setup();
    const offSettings = { ...settings, journal: false, version: 5 };
    const setMemory = vi
      .fn<ControlTransport["setMemory"]>()
      .mockResolvedValueOnce(needsConfirmation(12))
      .mockResolvedValueOnce({
        status: "updated",
        settings: offSettings,
        turning_off: [{ domain: "journal", documents: 12 }],
      })
      .mockResolvedValueOnce({
        status: "updated",
        settings: { ...offSettings, contacts: true, version: 6 },
        turning_off: [],
      });
    // The read right after the switch-off still carries the old journal count.
    const transport = makeTransport(setMemory, {
      ...status,
      settings: offSettings,
    });
    render(
      <MemoryView initial={status} transport={transport} labels={controlSv} />,
    );
    await user.click(screen.getByRole("switch", { name: "Dagbok: på" }));
    await user.click(
      screen.getByRole("button", { name: "Ja, slå av minnet av dagboken" }),
    );

    expect(
      await screen.findByText(
        "Minnet av dagboken är avslaget. Sidekick glömmer det inom några minuter.",
      ),
    ).toBeVisible();
    expect(screen.getByText("· glöms…")).toBeVisible();
    expect(
      screen.queryByText(metaLine("På · 12 anteckningar i minnet · 2 på väg")),
    ).toBeNull();

    // A later status read replaces the marker: the switched-off journal shows "not in memory" again.
    await user.click(screen.getByRole("switch", { name: "Kontakter: av" }));
    expect(setMemory).toHaveBeenLastCalledWith({
      expectedVersion: 5,
      domain: "contacts",
      value: true,
    });
    await waitFor(() => expect(screen.queryByText("· glöms…")).toBeNull());
    expect(
      screen.getAllByText(metaLine("Av · inte med i minnet")),
    ).toHaveLength(3);
  });
});

describe("MemoryView sources heading", () => {
  it("puts an h3 Källor / Sources before the list, with the meta in the language of the labels", () => {
    const { unmount } = render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlSv}
      />,
    );
    const section = screen.getByRole("heading", { level: 3, name: "Källor" });
    expect(section).toHaveClass("control-section");
    // Where an on source's text goes, then a short line on what Off means, then the list.
    const explain = section.nextElementSibling;
    expect(explain).toHaveTextContent(controlSv.memoryExplain);
    expect(explain?.nextElementSibling).toHaveTextContent(
      controlSv.sourcesNote,
    );
    expect(explain?.nextElementSibling?.nextElementSibling?.tagName).toBe("UL");
    unmount();
    render(
      <MemoryView
        initial={status}
        transport={makeTransport(vi.fn())}
        labels={controlEn}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Sources" }),
    ).toBeInTheDocument();
    expect(document.querySelector("p.control-headrow-meta")).toHaveTextContent(
      "2 of 4 sources on",
    );
  });
});
