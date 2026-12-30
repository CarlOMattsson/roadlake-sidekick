import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import {
  rememberUncertain,
  resetUncertainWritesForTest,
} from "@/features/mcp-apps/uncertain-writes";
import { holdRound } from "@/features/start-app/home/next-step-session";
import type { StartHome } from "@/features/start-app/home/model";
import { StartRoom } from "@/features/start-app/room";
import {
  matterRead,
  matterStale,
  matterUnsent,
  matterWithDraft,
  nextDraftBody,
  nextIds,
  nextStep,
  quietWithNext,
  roundOfThree,
  roundOfThreeEn,
  startWithNext,
  taskFourth,
  taskOverdue,
  tasksOnly,
} from "../../e2e/next-step-fixtures";
import { homeIds, quietStart } from "../../e2e/start-home-fixtures";

type Answers = Record<string, (args: Record<string, unknown>) => unknown>;

function transportOf(answers: Answers, offered?: (name: string) => boolean) {
  const call = vi.fn((name: string, args: object) =>
    Promise.resolve().then(() => {
      const answer = answers[name];
      if (!answer) throw new Error(`no answer for ${name}`);
      return answer(args as Record<string, unknown>);
    }),
  );
  const transport = {
    call,
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
    ...(offered ? { supportsTool: offered } : {}),
  } as unknown as RoomTransport;
  return { transport, call };
}

function setLocale(locale: "sv" | "en") {
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
  const meta = document.createElement("meta");
  meta.name = "sidekick-app-locale";
  meta.content = locale;
  document.head.append(meta);
}

/** A transport that answers get_start with the home view given and a matter's read for the draft. */
const homeOf = (
  start: StartHome,
  offered?: (name: string) => boolean,
  read: () => unknown = () => matterRead(),
) =>
  transportOf(
    { get_start: () => start, get_communication_item: read },
    offered,
  );

function renderRoom(
  transport: RoomTransport,
  onNavigate: (target: unknown) => void = vi.fn(),
) {
  const ui = (refreshKey?: number) => (
    <StartRoom
      mode="full"
      transport={transport}
      onNavigate={onNavigate}
      refreshKey={refreshKey}
    />
  );
  const view = render(ui());
  return { ...view, ui };
}

const nextSection = async () =>
  (
    await screen.findByRole("heading", {
      level: 3,
      name: /^Nästa steg$|^Next step$/,
    })
  ).closest("section")!;

const live = (section: HTMLElement) =>
  section.querySelector(".start-next__live") as HTMLElement;

// The skip is "Visa nästa" while another card follows in the round and "Hoppa över" on the last card.
const skipButton = () =>
  screen.getByRole("button", {
    name: /^(Visa nästa förslag|Hoppa över i den här omgången)$/,
  });

const cardTitle = (section: HTMLElement) =>
  within(section).getByRole("heading", { level: 4 }).textContent;

beforeEach(() => {
  holdRound(undefined);
  declareEnabledRooms([
    "work",
    "start",
    "journal",
    "shopping",
    "contacts",
    "communications",
    "control",
  ]);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-23T08:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  holdRound(undefined);
  document.head
    .querySelectorAll('meta[name="sidekick-rooms"]')
    .forEach((meta) => meta.remove());
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

describe("Nästa steg on the Start home view", () => {
  it("shows a draft card with its reason, one main action and the skip, one card at a time", async () => {
    const { transport } = homeOf(startWithNext(nextStep(roundOfThree)));
    renderRoom(transport);
    const section = await nextSection();
    expect(within(section).getAllByRole("heading", { level: 4 })).toHaveLength(
      1,
    );
    expect(cardTitle(section)).toBe("Svara Lena om överlämningen");
    expect(section.querySelector(".start-next__why")?.textContent).toBe(
      "Varför nu: ett utkast väntar på dig",
    );
    expect(
      within(section).getByRole("button", { name: "Läs förslaget" }),
    ).toBeTruthy();
    // The first card of three: the skip shows the next card, and its name says so.
    const showNext = within(section).getByRole("button", {
      name: "Visa nästa förslag",
    });
    expect(showNext.textContent).toBe("Visa nästa");
    expect(section.querySelector(".start-next__progress")?.textContent).toBe(
      "1 av 3",
    );
  });

  it("opens the next Task in Work and offers no draft to read", async () => {
    const onNavigate = vi.fn();
    const { transport } = homeOf(tasksOnly);
    renderRoom(transport, onNavigate);
    const section = await nextSection();
    expect(
      within(section).queryByRole("button", { name: "Läs förslaget" }),
    ).toBeNull();
    fireEvent.click(
      within(section).getByRole("button", { name: "Öppna uppgiften" }),
    );
    expect(onNavigate).toHaveBeenCalledWith({
      room: "work",
      view: "task",
      id: homeIds.overdueOld,
      label: "Boka tid hos tandläkaren",
    });
  });

  it("shows the card's Task of today once: in the card with its ring, not again under Idag och försenat", async () => {
    const { transport, call } = transportOf({
      get_start: () => tasksOnly,
      update_task: () => new Promise(() => undefined),
    });
    renderRoom(transport);
    const section = await nextSection();
    expect(cardTitle(section)).toBe("Boka tid hos tandläkaren");
    // The kind is said to a screen reader, not shown: the main button names it.
    expect(section.querySelector(".sk-eyebrow")).toBeNull();
    // Right under the card the list is the rest of the day: three of the four, the card's task not counted again.
    const today = screen
      .getByRole("heading", { name: /^Övriga uppgifter\s*\(3\)$/ })
      .closest("section")!;
    expect(
      section.compareDocumentPosition(today) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(today).queryByText("Boka tid hos tandläkaren")).toBeNull();
    expect(
      within(today).getByRole("button", {
        name: /^Öppna Agenda.*1 till under Idag$/,
      }),
    ).toBeTruthy();
    expect(
      within(today).getByText("Godkänn designförslaget för köket"),
    ).toBeTruthy();
    fireEvent.click(
      within(section).getByRole("button", {
        name: "Markera Boka tid hos tandläkaren som klar",
      }),
    );
    await waitFor(() =>
      expect(call.mock.calls.map(([name]) => name)).toContain("update_task"),
    );
    const [, args] = call.mock.calls.find(([name]) => name === "update_task")!;
    expect(args).toMatchObject({ task_id: homeIds.overdueOld });
  });

  it("gives the focus to the card's ring when Ångra brings its Task back", async () => {
    const { transport } = transportOf({
      get_start: () => tasksOnly,
      update_task: (args) => {
        const { status } = args.changes as { status: "completed" | "todo" };
        return {
          task: { id: homeIds.overdueOld, title: "x", status, version: 3 },
        };
      },
    });
    renderRoom(transport);
    const name = "Markera Boka tid hos tandläkaren som klar";
    fireEvent.click(await screen.findByRole("button", { name }));
    const undo = await screen.findByRole("button", { name: "Ångra" });
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(name),
    );
    expect(document.activeElement?.closest(".start-next")).not.toBeNull();
  });

  it("says once that nothing needs the owner, in place of the old empty line", async () => {
    const { transport } = homeOf(quietWithNext);
    renderRoom(transport);
    await nextSection();
    expect(screen.getAllByText("Inget behöver dig just nu.")).toHaveLength(1);
    expect(screen.queryByText("Inget som väntar på dig just nu.")).toBeNull();
  });

  it("draws no Nästa steg without next_step in the answer", async () => {
    const { transport } = homeOf(quietStart);
    renderRoom(transport);
    expect(
      await screen.findByText("Inget som väntar på dig just nu."),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Nästa steg" })).toBeNull();
  });

  it("tells a source that could not be read from nothing waiting", async () => {
    const withCard = homeOf(
      startWithNext(
        nextStep([taskOverdue], {
          status: "partial",
          skipped_sources: ["communications"],
        }),
      ),
    );
    const first = renderRoom(withCard.transport);
    const section = await nextSection();
    expect(
      screen.getByText(
        "Kunde inte läsa Kommunikation. Förslagen kan vara ofullständiga.",
      ),
    ).toBeTruthy();
    expect(cardTitle(section)).toBe("Boka tid hos tandläkaren");
    first.unmount();

    const without = homeOf(
      startWithNext(
        nextStep([], {
          status: "partial",
          skipped_sources: ["communications"],
        }),
        quietStart,
      ),
    );
    renderRoom(without.transport);
    expect(
      await screen.findByText(
        "Kunde inte läsa Kommunikation. Något kan vänta ändå.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Inget behöver dig just nu.")).toBeNull();
  });

  it("says that everything is deferred, apart from nothing", async () => {
    const { transport } = homeOf(
      startWithNext(nextStep([], { status: "all_deferred" }), quietStart),
    );
    renderRoom(transport);
    expect(
      await screen.findByText("Allt är uppskjutet till senare."),
    ).toBeTruthy();
    expect(screen.queryByText("Inget behöver dig just nu.")).toBeNull();
  });

  it("says a decision about the matter's draft awaits confirmation and opens the matter, where it is checked", async () => {
    rememberUncertain({
      operation: "decide_communication_draft",
      key: "k-1",
      object: nextIds.matterDraft,
      action: "approve",
    });
    try {
      const onNavigate = vi.fn();
      const { transport } = homeOf(startWithNext(nextStep(roundOfThree)));
      renderRoom(transport, onNavigate);
      const section = await nextSection();
      expect(section.querySelector(".start-next__why")?.textContent).toBe(
        "Varför nu: ditt beslut om utkastet inväntar besked",
      );
      expect(
        within(section).queryByRole("button", { name: "Läs förslaget" }),
      ).toBeNull();
      fireEvent.click(
        within(section).getByRole("button", { name: "Öppna ärendet" }),
      );
      expect(onNavigate).toHaveBeenCalledWith({
        room: "communications",
        id: nextIds.matterDraft,
        data: { focus_item_id: nextIds.matterDraft },
        label: matterWithDraft.headline,
        origin: {
          text: "Från Start: ditt beslut om utkastet inväntar besked",
        },
      });
    } finally {
      resetUncertainWritesForTest();
    }
  });

  it("marks a stale draft, offers no reading of it and opens the matter instead", async () => {
    const onNavigate = vi.fn();
    const { transport } = homeOf(
      startWithNext(nextStep([matterStale, taskOverdue])),
    );
    renderRoom(transport, onNavigate);
    const section = await nextSection();
    expect(
      within(section).getByText(
        "Utkastet är inaktuellt: källan kan ha ändrats sedan det skrevs.",
      ),
    ).toBeTruthy();
    expect(
      within(section).queryByRole("button", { name: "Läs förslaget" }),
    ).toBeNull();
    fireEvent.click(
      within(section).getByRole("button", { name: "Öppna ärendet" }),
    );
    expect(onNavigate).toHaveBeenCalledWith({
      room: "communications",
      id: nextIds.matterFollowUp,
      data: { focus_item_id: nextIds.matterFollowUp },
      label: matterStale.headline,
      origin: { text: expect.stringMatching(/^Från Start: \S/) as string },
    });
  });

  it.each([
    [
      "sv",
      "svaret ligger som utkast i Gmail, inte skickat",
      /^Sparat .*14:05 enligt Claude$/,
      "Öppna ärendet",
      "Från Start: ",
    ],
    [
      "en",
      "the reply is a draft in Gmail, not sent",
      /^Saved .*14:05, according to Claude$/,
      "Open the matter",
      "From Home: ",
    ],
  ] as const)(
    "says that a reply waits unsent at the service and when it was saved, and leads to the matter (%s)",
    async (locale, why, saved, open, from) => {
      setLocale(locale);
      const onNavigate = vi.fn();
      const { transport } = homeOf(startWithNext(nextStep([matterUnsent])));
      renderRoom(transport, onNavigate);
      const section = await nextSection();
      expect(within(section).getByText(why)).toBeTruthy();
      expect(within(section).getByText(saved)).toBeTruthy();
      expect(
        within(section).queryByRole("button", {
          name: /Läs förslaget|Read the draft/,
        }),
      ).toBeNull();
      fireEvent.click(within(section).getByRole("button", { name: open }));
      expect(onNavigate).toHaveBeenCalledWith({
        room: "communications",
        id: nextIds.matterUnsent,
        data: { focus_item_id: nextIds.matterUnsent },
        label: matterUnsent.headline,
        origin: { text: `${from}${why}` },
      });
    },
  );

  it("skips a card for this round, takes it back with Ångra and goes through a whole round", async () => {
    const { transport } = homeOf(startWithNext(nextStep(roundOfThree)));
    renderRoom(transport);
    const section = await nextSection();

    fireEvent.click(skipButton());
    expect(cardTitle(section)).toBe("Boka tid hos tandläkaren");
    // The screen reader is told the card that came, not the queue.
    expect(live(section).textContent).toContain("Förslag 2 av 3.");
    expect(live(section).textContent).toContain("Boka tid hos tandläkaren");
    expect(live(section).textContent).not.toContain("Svara Lena");
    expect(
      await screen.findByText("Överhoppad i den här omgången, inget är ändrat"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ångra" }));
    // The receipt's undo runs a tick after the click.
    await waitFor(() =>
      expect(cardTitle(section)).toBe("Svara Lena om överlämningen"),
    );
    expect(live(section).textContent).toContain("Förslag 1 av 3.");
    // The Ångra left with its bar: the focus goes to the main action of the card that came back.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        section.querySelector(".start-next__actions button"),
      ),
    );

    for (let skipped = 0; skipped < 3; skipped += 1)
      fireEvent.click(skipButton());
    expect(
      within(section).getByText("Du har gått igenom den här omgången."),
    ).toBeTruthy();
    expect(
      within(section).queryAllByRole("heading", { level: 4 }),
    ).toHaveLength(0);

    fireEvent.click(within(section).getByRole("button", { name: "Ny omgång" }));
    expect(cardTitle(section)).toBe("Svara Lena om överlämningen");
    expect(live(section).textContent).toContain("Förslag 1 av 3.");
  });

  it("keeps the round in the app's memory when the view is drawn again, and stores nothing", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { transport } = homeOf(startWithNext(nextStep(roundOfThree)));
    const first = renderRoom(transport);
    const section = await nextSection();
    fireEvent.click(skipButton());
    expect(cardTitle(section)).toBe("Boka tid hos tandläkaren");
    first.unmount();

    renderRoom(transport);
    const again = await nextSection();
    await waitFor(() =>
      expect(cardTitle(again)).toBe("Boka tid hos tandläkaren"),
    );
    expect(live(again).textContent).toContain("Förslag 2 av 3.");
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("never shows a fourth candidate in the round", async () => {
    const { transport } = homeOf(
      startWithNext(nextStep([...roundOfThree, taskFourth])),
    );
    renderRoom(transport);
    const section = await nextSection();
    for (let skipped = 0; skipped < 3; skipped += 1) {
      expect(within(section).queryByText("Rensa förrådet")).toBeNull();
      fireEvent.click(skipButton());
    }
    expect(
      within(section).getByText("Du har gått igenom den här omgången."),
    ).toBeTruthy();
    expect(screen.queryByText("Rensa förrådet")).toBeNull();
  });

  describe("an opened draft", () => {
    it("reads the draft in place, marked as not sent, and puts the focus on it", async () => {
      const { transport, call } = homeOf(startWithNext(nextStep(roundOfThree)));
      renderRoom(transport);
      const section = await nextSection();
      fireEvent.click(
        within(section).getByRole("button", { name: "Läs förslaget" }),
      );
      expect(
        await within(section).findByText(
          (_text, node) =>
            node?.classList.contains("start-next__text") === true &&
            node.textContent === nextDraftBody,
        ),
      ).toBeTruthy();
      expect(call).toHaveBeenCalledWith("get_communication_item", {
        item_id: nextIds.matterDraft,
      });
      const group = within(section).getByRole("group", {
        name: "Utkast, inte skickat",
      });
      expect(document.activeElement).toBe(group);
      expect(within(group).getByText("Till Lena Holm, e-post")).toBeTruthy();
      expect(within(group).getByText("Ämne: Överlämningen")).toBeTruthy();
    });

    it("holds the card when the server answers without it, and marks the draft as changed", async () => {
      const answers = [
        startWithNext(nextStep(roundOfThree)),
        startWithNext(nextStep([taskOverdue])),
      ];
      let reads = 0;
      const { transport, call } = transportOf({
        get_start: () => answers[Math.min(reads++, answers.length - 1)],
        get_communication_item: () => matterRead(),
      });
      const { rerender, ui } = renderRoom(transport);
      const section = await nextSection();
      fireEvent.click(
        within(section).getByRole("button", { name: "Läs förslaget" }),
      );
      await within(section).findByText(
        (_text, node) =>
          node?.classList.contains("start-next__text") === true &&
          node.textContent === nextDraftBody,
      );

      rerender(ui(1));
      await waitFor(() =>
        expect(
          call.mock.calls.filter(([name]) => name === "get_start"),
        ).toHaveLength(2),
      );
      expect(
        await within(section).findByText(
          "Utkastet har ändrats sedan sidan lästes. Öppna ärendet för att se det som gäller nu.",
        ),
      ).toBeTruthy();
      expect(cardTitle(section)).toBe("Svara Lena om överlämningen");
      expect(section.querySelector(".start-next__text")?.textContent).toBe(
        nextDraftBody,
      );

      fireEvent.click(
        within(section).getByRole("button", { name: "Stäng förslaget" }),
      );
      // The card that went is not replaced: the next one of the round follows.
      expect(cardTitle(section)).toBe("Boka tid hos tandläkaren");
      expect(live(section).textContent).toContain("Förslag 2 av 3.");
    });

    it("shows no text, only the warning, when the draft is at another version", async () => {
      const { transport } = homeOf(
        startWithNext(nextStep(roundOfThree)),
        undefined,
        () => matterRead({ version: 4 }),
      );
      renderRoom(transport);
      const section = await nextSection();
      fireEvent.click(
        within(section).getByRole("button", { name: "Läs förslaget" }),
      );
      expect(
        await within(section).findByText(
          "Utkastet har ändrats sedan sidan lästes. Öppna ärendet för att se det som gäller nu.",
        ),
      ).toBeTruthy();
      expect(section.querySelector(".start-next__text")).toBeNull();
      expect(section.textContent).not.toContain("Hej Lena");
    });

    it("opens the matter in Communications where the host cannot read it here", async () => {
      const onNavigate = vi.fn();
      const { transport, call } = homeOf(
        startWithNext(nextStep(roundOfThree)),
        (name) => name !== "get_communication_item",
      );
      renderRoom(transport, onNavigate);
      const section = await nextSection();
      fireEvent.click(
        within(section).getByRole("button", { name: "Läs förslaget" }),
      );
      expect(onNavigate).toHaveBeenCalledWith({
        room: "communications",
        id: nextIds.matterDraft,
        data: { focus_item_id: nextIds.matterDraft },
        label: matterWithDraft.headline,
        origin: { text: "Från Start: ett utkast väntar på dig" },
      });
      expect(call).not.toHaveBeenCalledWith(
        "get_communication_item",
        expect.anything(),
      );
      expect(within(section).queryByRole("group")).toBeNull();
    });
  });

  it("puts the focus on the heading when the last card is skipped", async () => {
    const { transport } = homeOf(startWithNext(nextStep([taskOverdue])));
    renderRoom(transport);
    const section = await nextSection();
    fireEvent.click(skipButton());
    expect(
      within(section).getByText("Du har gått igenom den här omgången."),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      within(section).getByRole("heading", { level: 3, name: "Nästa steg" }),
    );
  });

  it("only reads: no tool that writes is called while viewing, opening, skipping or restarting", async () => {
    const { transport, call } = homeOf(startWithNext(nextStep(roundOfThree)));
    renderRoom(transport);
    const section = await nextSection();
    fireEvent.click(
      within(section).getByRole("button", { name: "Läs förslaget" }),
    );
    await within(section).findByRole("group", { name: "Utkast, inte skickat" });
    fireEvent.click(
      within(section).getByRole("button", { name: "Stäng förslaget" }),
    );
    fireEvent.click(skipButton());
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() =>
      expect(cardTitle(section)).toBe("Svara Lena om överlämningen"),
    );
    for (let skipped = 0; skipped < 3; skipped += 1)
      fireEvent.click(skipButton());
    fireEvent.click(within(section).getByRole("button", { name: "Ny omgång" }));
    expect(new Set(call.mock.calls.map(([name]) => name))).toEqual(
      new Set(["get_start", "get_communication_item"]),
    );
  });

  it("is in English with the English app language", async () => {
    setLocale("en");
    const { transport } = homeOf(startWithNext(nextStep(roundOfThreeEn)));
    renderRoom(transport);
    const section = await nextSection();
    expect(
      within(section).getByRole("heading", { level: 3, name: "Next step" }),
    ).toBeTruthy();
    expect(section.querySelector(".start-next__why")?.textContent).toBe(
      "Why now: a draft is waiting for you",
    );
    expect(
      within(section).getByRole("button", { name: "Read the draft" }),
    ).toBeTruthy();
    expect(
      within(section).getByRole("button", { name: "Show the next suggestion" }),
    ).toBeTruthy();
    expect(live(section).textContent).toContain("Suggestion 1 of 3.");
  });
});

describe("today's pace", () => {
  const unpaced = () => startWithNext(nextStep(roundOfThree));
  const paced = (pace: "calmer" | "usual" | "extra") => ({
    ...unpaced(),
    pace,
  });
  const group = () => screen.queryByRole("group", { name: "Tempo idag" });
  const pressed = () =>
    within(group()!)
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);

  it("shows the three choices with today's pressed, in the app's language", async () => {
    const { transport } = homeOf(paced("calmer"));
    renderRoom(transport);
    await nextSection();
    expect(
      within(group()!)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Lugnare", "Som vanligt", "Extra energi"]);
    expect(pressed()).toEqual(["Lugnare"]);
  });

  it("chooses with one tap, a new key each time, and reads the page again", async () => {
    let pace: "calmer" | "usual" | "extra" = "usual";
    const { transport, call } = transportOf({
      get_start: () => paced(pace),
      set_day_pace: (args) => {
        pace = args.pace as typeof pace;
        return { day: "2026-11-23", pace };
      },
    });
    renderRoom(transport);
    await nextSection();
    const tap = (name: string) =>
      fireEvent.click(within(group()!).getByRole("button", { name }));

    tap("Lugnare");
    expect(pressed()).toEqual(["Lugnare"]);
    await waitFor(() => expect(pace).toBe("calmer"));
    tap("Som vanligt");
    await waitFor(() => expect(pace).toBe("usual"));
    await waitFor(() => expect(pressed()).toEqual(["Som vanligt"]));

    const keys = call.mock.calls
      .filter(([name]) => name === "set_day_pace")
      .map(([, args]) => (args as { idempotency_key: string }).idempotency_key);
    expect(new Set(keys).size).toBe(2);
    expect(
      call.mock.calls.filter(([name]) => name === "get_start").length,
    ).toBeGreaterThan(1);
  });

  it("goes back to the server's choice and says so when the write fails", async () => {
    const { transport } = homeOf(paced("usual"));
    renderRoom(transport);
    await nextSection();
    fireEvent.click(
      within(group()!).getByRole("button", { name: "Extra energi" }),
    );
    await screen.findByText("Kunde inte ändra tempot. Försök igen.");
    expect(pressed()).toEqual(["Som vanligt"]);
  });

  it("is not there without a pace from the server or without the tool", async () => {
    const without = homeOf(unpaced());
    const first = renderRoom(without.transport);
    await nextSection();
    expect(group()).toBeNull();
    first.unmount();

    holdRound(undefined);
    const unable = homeOf(paced("usual"), (name) => name !== "set_day_pace");
    renderRoom(unable.transport);
    await nextSection();
    expect(group()).toBeNull();
  });
});
