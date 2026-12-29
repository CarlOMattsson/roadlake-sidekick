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
import { StartRoom } from "@/features/start-app/room";
import {
  fullStart,
  homeIds,
  partlyStart,
  quietStart,
  skipped,
  afterTick,
  taskReply,
  withCommunications,
} from "../../e2e/start-home-fixtures";
import { inboxPage } from "../../e2e/suggestions-fixtures";

type Answers = Record<string, (args: Record<string, unknown>) => unknown>;

function transportOf(
  answers: Answers,
  offered?: (name: string) => boolean,
  offeredCall?: (name: string, args: object) => boolean,
) {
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
    ...(offeredCall ? { supportsCall: offeredCall } : {}),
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-23T08:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  document.head
    .querySelectorAll('meta[name="sidekick-rooms"]')
    .forEach((meta) => meta.remove());
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

const headingTexts = () =>
  screen
    .getAllByRole("heading")
    .map((heading) => heading.textContent ?? "")
    .filter(Boolean);

describe("the Start room's home view", () => {
  it("reads get_start at the root and shows its parts in their order", async () => {
    const { transport, call } = transportOf({ get_start: () => fullStart });
    render(
      <StartRoom
        mode="full"
        transport={transport}
        onNavigate={vi.fn()}
        sendMessage={vi.fn(() => Promise.resolve(true))}
      />,
    );
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "Måndag 23 november",
      }),
    ).toBeTruthy();
    expect(call).toHaveBeenCalledWith("get_start", {});
    expect(call).not.toHaveBeenCalledWith(
      "list_suggestions",
      expect.anything(),
    );
    expect(headingTexts()).toEqual([
      "Måndag 23 november",
      "Idag och försenat (4)",
      "Redo att prata",
      "Morgonplan",
      "Väntar på andra (3)",
    ]);
    expect(
      screen.getByText("Du har väntat på Erik Sjöstrand i 10 dagar."),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: /^Förslag.*5 väntar på ditt svar$/,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: /^Automationer.*Sedan sist: 3 körningar · 5 nya förslag/,
      }),
    ).toBeTruthy();
    expect(screen.getByText("8 dagar försenad")).toBeTruthy();
    expect(screen.getByText("Erik Sjöstrand · 10 dagar")).toBeTruthy();
    // Today's clock time stands apart from "Idag", in the text colour.
    expect(screen.getByText("16:00").className).toBe("start-home-time");
    // The waiting task the rows do not show is one press away, in place.
    expect(
      screen.getByRole("button", { name: "Visa 1 till", expanded: false }),
    ).toBeTruthy();
    // No count of nothing anywhere on the page.
    expect(document.body.textContent).not.toMatch(/\(0\)|\b0 /);
  });

  it("lists the rest of Väntar på andra in place from the Agenda's waiting view, and folds it again", async () => {
    const third = {
      kind: "task",
      id: "019f0000-0000-7000-8000-000000000922",
      title: "Nyckel till förrådet",
      status: "todo",
      version: 1,
      waiting: true,
      waiting_since: "2026-11-20T09:00:00Z",
      waiting_on_contact_name: "Maria Lind",
    };
    let fail = true;
    const { transport, call } = transportOf({
      get_start: () => fullStart,
      get_work_agenda: () => {
        if (fail) {
          fail = false;
          throw new Error("offline");
        }
        return {
          items: [
            third,
            {
              ...third,
              id: homeIds.waitingErik,
              title: "Besked om hyresgästen",
              waiting_since: "2026-11-13T09:00:00Z",
              waiting_on_contact_name: "Erik Sjöstrand",
            },
            // Without a waiting date Start does not count it, so it is not listed either.
            {
              ...third,
              id: homeIds.dueToday,
              title: "Utan datum",
              waiting_since: null,
            },
          ],
          next_cursor: null,
        };
      },
    });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    const more = await screen.findByRole("button", {
      name: "Visa 1 till",
      expanded: false,
    });
    fireEvent.click(more);
    expect(
      await screen.findByText("Kunde inte hämta resten av listan."),
    ).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      "get_work_agenda",
      expect.objectContaining({ kind: "task", waiting: "waiting" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText("Nyckel till förrådet")).toBeTruthy();
    expect(screen.getByText("Maria Lind · 3 dagar")).toBeTruthy();
    expect(screen.queryByText("Utan datum")).toBeNull();
    // The rows get_start sent first, as they were, then the one it only counted.
    const waiting = screen
      .getByRole("heading", { name: /^Väntar på andra\s*\(3\)$/ })
      .closest("section")!;
    expect(
      within(waiting)
        .getAllByRole("button")
        .map((button) => button.textContent)
        .filter((text) => !text?.startsWith("Visa")),
    ).toEqual([
      expect.stringContaining("Besked om hyresgästen"),
      expect.stringContaining("Svar från kommunen om bygglovet"),
      expect.stringContaining("Nyckel till förrådet"),
    ]);
    const fewer = within(waiting).getByRole("button", {
      name: "Visa färre",
      expanded: true,
    });
    fireEvent.click(fewer);
    expect(screen.queryByText("Nyckel till förrådet")).toBeNull();
    expect(
      within(waiting).getByRole("button", { name: "Visa 1 till" }),
    ).toBeTruthy();
  });

  it("says how many more wait, without a button, where the host cannot read the Agenda", async () => {
    const { transport } = transportOf(
      { get_start: () => fullStart },
      (name) => name !== "get_work_agenda",
    );
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    expect(await screen.findByText("Ytterligare 1 uppgift")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Visa 1 till/ })).toBeNull();
  });

  it("opens the inbox, the automations, the agenda and a task from its rows", async () => {
    const onNavigate = vi.fn();
    const { transport } = transportOf({ get_start: () => fullStart });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={onNavigate} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Förslag/ }));
    expect(onNavigate).toHaveBeenLastCalledWith({
      room: "start",
      view: "suggestions",
      label: "Förslag",
    });
    fireEvent.click(screen.getByRole("button", { name: /^Automationer/ }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ room: "start", view: "automations" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Öppna Agenda.*1 till under Idag$/ }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith({
      room: "work",
      view: "agenda",
    });
    // The day's sentence opens the waiting Task it speaks of.
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Du har väntat på Erik Sjöstrand i 10 dagar\..*Besked om hyresgästen$/,
      }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith({
      room: "work",
      view: "task",
      id: homeIds.waitingErik,
      label: "Besked om hyresgästen",
    });
    fireEvent.click(
      screen.getByRole("button", { name: /^Boka tid hos tandläkaren/ }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith({
      room: "work",
      view: "task",
      id: homeIds.overdueOld,
      label: "Boka tid hos tandläkaren",
    });
  });

  it("opens on the inbox where the host cannot answer get_start", async () => {
    const { transport, call } = transportOf(
      { list_suggestions: () => inboxPage },
      (name) => name !== "get_start",
    );
    render(<StartRoom mode="full" transport={transport} />);
    expect(await screen.findByText("Säkra förslag (4)")).toBeTruthy();
    expect(call).not.toHaveBeenCalledWith("get_start", expect.anything());
  });

  it("keeps a suggestion page that opened the room on the inbox", () => {
    const { transport, call } = transportOf({ get_start: () => fullStart });
    render(<StartRoom mode="full" transport={transport} initial={inboxPage} />);
    expect(screen.getByText("Säkra förslag (4)")).toBeTruthy();
    expect(call).not.toHaveBeenCalledWith("get_start", expect.anything());
  });

  it("starts a ready conversation in the chat with a phrase that names it", async () => {
    const sendMessage = vi.fn(() => Promise.resolve(true));
    const { transport, call } = transportOf({ get_start: () => fullStart });
    render(
      <StartRoom mode="full" transport={transport} sendMessage={sendMessage} />,
    );
    const card = (
      await screen.findByRole("heading", { level: 4, name: "Morgonplan" })
    ).closest("article")!;
    expect(within(card).getByText("sedan 07:00")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Starta" }));
    expect(sendMessage).toHaveBeenCalledWith(
      `Starta det färdiga samtalet ”Morgonplan” (${homeIds.evening}).`,
    );
    expect(await screen.findByText("Skickat till Claude")).toBeTruthy();
    // The app starts nothing itself: Claude does, with start_ready_conversation.
    expect(call).not.toHaveBeenCalledWith(
      "start_ready_conversation",
      expect.anything(),
    );
  });

  it("shows the phrase as text, with nothing to press, where the host has no messages", async () => {
    const { transport } = transportOf({ get_start: () => fullStart });
    render(<StartRoom mode="full" transport={transport} />);
    const card = (
      await screen.findByRole("heading", { level: 4, name: "Morgonplan" })
    ).closest("article")!;
    expect(within(card).queryByRole("button", { name: "Starta" })).toBeNull();
    expect(within(card).getByText("Säg till Claude")).toBeTruthy();
    expect(
      within(card).getByText("Starta det färdiga samtalet ”Morgonplan”"),
    ).toBeTruthy();
    expect(
      within(card).getByRole("button", { name: "Inte idag" }),
    ).toBeTruthy();
  });

  it("copies the phrase where the host has no messages but the frame has a clipboard, and says when it could not", async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      const { transport, call } = transportOf({ get_start: () => fullStart });
      render(<StartRoom mode="full" transport={transport} />);
      const card = (
        await screen.findByRole("heading", { level: 4, name: "Morgonplan" })
      ).closest("article")!;
      // One line says where it starts; the exact phrase is what the primary answer copies.
      expect(
        within(card).getByText(
          "Kopiera startfrasen och klistra in den i Claude.",
          { exact: false },
        ),
      ).toBeTruthy();
      // Beside today's work the card is compact, and the phrase the button copies still stands on it before the press.
      expect(
        within(card).getByText("Starta det färdiga samtalet ”Morgonplan”"),
      ).toBeTruthy();
      expect(within(card).queryByText("Säg till Claude")).toBeNull();
      const answers = within(card).getAllByRole("button");
      // "Inte idag" lays the conversation aside for today: not the same words as the next step's "Visa nästa".
      expect(answers.map((button) => button.textContent)).toEqual([
        "Kopiera startfras",
        "Inte idag",
      ]);
      expect(answers[1]).toHaveAccessibleName("Inte idag");
      expect(answers[0]!.className).toContain("sk-btn--secondary");
      expect(answers[1]!.className).toContain("sk-btn--quiet");

      fireEvent.click(answers[0]!);
      expect(writeText).toHaveBeenLastCalledWith(
        `Starta det färdiga samtalet ”Morgonplan” (${homeIds.evening}).`,
      );
      expect(
        await screen.findByText("Kopierad. Klistra in i Claude."),
      ).toBeTruthy();
      fireEvent.click(answers[0]!);
      expect(
        await screen.findByText(
          "Det gick inte att kopiera. Säg frasen till Claude.",
        ),
      ).toBeTruthy();
      // Copying is not starting: nothing goes to the server.
      expect(call).not.toHaveBeenCalledWith(
        "skip_ready_conversation",
        expect.anything(),
      );
      expect(call).not.toHaveBeenCalledWith(
        "start_ready_conversation",
        expect.anything(),
      );
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("gives the ready card the page's filled button and its phrase only on a day with no work listed", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
    try {
      const { transport } = transportOf({
        get_start: () => ({ ...fullStart, today: undefined }),
      });
      render(<StartRoom mode="full" transport={transport} />);
      const card = (
        await screen.findByRole("heading", { level: 4, name: "Morgonplan" })
      ).closest("article")!;
      expect(
        within(card).getByText("Starta det färdiga samtalet ”Morgonplan”"),
      ).toBeTruthy();
      expect(
        within(card).getByRole("button", { name: "Kopiera startfras" })
          .className,
      ).toContain("sk-btn--primary");
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("skips a conversation once per press, and Ångra takes the skip back", async () => {
    let reads = 0;
    const { transport, call } = transportOf({
      get_start: () => {
        reads += 1;
        return reads === 2 ? { ...fullStart, ready: undefined } : fullStart;
      },
      skip_ready_conversation: () => skipped,
    });
    render(<StartRoom mode="full" transport={transport} />);
    const skip = await screen.findByRole("button", { name: "Inte idag" });
    fireEvent.click(skip);
    fireEvent.click(skip);
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Redo att prata" }),
      ).toBeNull(),
    );
    const skips = call.mock.calls.filter(
      ([name]) => name === "skip_ready_conversation",
    );
    expect(skips).toHaveLength(1);
    expect(skips[0]![1]).toMatchObject({ conversation_id: homeIds.evening });
    expect(skips[0]![1]).not.toHaveProperty("undo");
    expect(
      (skips[0]![1] as { idempotency_key: string }).idempotency_key,
    ).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByText("Inte idag: Morgonplan")).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 2, name: "Måndag 23 november" }),
    ).toBe(document.activeElement);

    // A keyboard press: the button holds the focus.
    const undoButton = screen.getByRole("button", { name: "Ångra" });
    undoButton.focus();
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(
        call.mock.calls.filter(([name]) => name === "skip_ready_conversation"),
      ).toHaveLength(2),
    );
    const undo = call.mock.calls.filter(
      ([name]) => name === "skip_ready_conversation",
    )[1]![1];
    expect(undo).toMatchObject({
      conversation_id: homeIds.evening,
      undo: true,
    });
    // The Ångra left with its bar: the focus goes into the card that came back.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Inte idag" }).closest("article"),
      ).toContainElement(document.activeElement as HTMLElement),
    );
  });

  it("says a skip that failed under the card and keeps it", async () => {
    const { transport } = transportOf({
      get_start: () => fullStart,
      skip_ready_conversation: () => {
        throw new Error("down");
      },
    });
    render(<StartRoom mode="full" transport={transport} />);
    fireEvent.click(await screen.findByRole("button", { name: "Inte idag" }));
    expect(
      await screen.findByText(
        "Det gick inte att lägga undan samtalet. Försök igen.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Morgonplan" })).toBeTruthy();
  });

  it("offers no skip where the host has no skip tool", async () => {
    const { transport } = transportOf(
      { get_start: () => fullStart },
      (name) => name !== "skip_ready_conversation",
    );
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: "Morgonplan" });
    expect(screen.queryByRole("button", { name: "Inte idag" })).toBeNull();
  });

  const ring = (title: string) =>
    screen.getByRole("button", { name: `Markera ${title} som klar` });
  const updates = (call: ReturnType<typeof transportOf>["call"]) =>
    call.mock.calls
      .filter(([name]) => name === "update_task")
      .map(([, args]) => args as Record<string, unknown>);

  it("ticks a task of today done once per press, and Ångra brings the row back", async () => {
    let reads = 0;
    const { transport, call } = transportOf({
      get_start: () => {
        reads += 1;
        return reads === 2 ? afterTick : fullStart;
      },
      update_task: (args) =>
        taskReply(
          homeIds.overdueOld,
          (args.changes as { status: "completed" | "todo" }).status,
          3,
        ),
    });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    const tick = ring("Boka tid hos tandläkaren");
    expect(tick.className).toContain("sk-row-lead");
    fireEvent.click(tick);
    fireEvent.click(tick);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Markera Boka tid/ }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole("heading", { name: /^Idag och försenat\s*\(3\)$/ }),
    ).toBeTruthy();
    expect(screen.getByText("Klar: Boka tid hos tandläkaren")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Öppna Agenda.*1 till under Idag$/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 2, name: "Måndag 23 november" }),
    ).toBe(document.activeElement);
    const first = updates(call);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      task_id: homeIds.overdueOld,
      version: 2,
      changes: { status: "completed" },
    });
    expect(first[0]!.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);

    const undo = screen.getByRole("button", { name: "Ångra" });
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() => expect(updates(call)).toHaveLength(2));
    const second = updates(call)[1]!;
    // Ångra writes "todo" against the version the tick left, with a key of its own.
    expect(second).toMatchObject({
      task_id: homeIds.overdueOld,
      version: 3,
      changes: { status: "todo" },
    });
    expect(second.idempotency_key).not.toBe(first[0]!.idempotency_key);
    expect(
      await screen.findByRole("heading", {
        name: /^Idag och försenat\s*\(4\)$/,
      }),
    ).toBeTruthy();
    expect(ring("Boka tid hos tandläkaren")).toBeTruthy();
    expect(
      screen.getByText("Öppen igen: Boka tid hos tandläkaren"),
    ).toBeTruthy();
    // The button pressed went with its receipt: the focus is on the row that came back.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(
        /^Boka tid hos tandläkaren/,
      ),
    );
  });

  /**
   * Ticks the task of today, waits for the page to be read again and presses Ångra. The read after Ångra is answered by
   * `again`, and only that answer brings the row back.
   */
  async function tickAndUndo(again: () => unknown = () => fullStart) {
    let reads = 0;
    const { transport } = transportOf({
      get_start: () => {
        reads += 1;
        if (reads === 2) return afterTick;
        return reads === 3 ? again() : fullStart;
      },
      update_task: (args) =>
        taskReply(
          homeIds.overdueOld,
          (args.changes as { status: "completed" | "todo" }).status,
          3,
        ),
    });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    const undo = await screen.findByRole("button", { name: "Ångra" });
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(3\)$/ });
    undo.focus();
    return () => fireEvent.click(undo);
  }

  const focusOnTheRow = () =>
    waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(
        /^Boka tid hos tandläkaren/,
      ),
    );

  it("lands the focus on the row Ångra brought back when a frame runs before the page is drawn", async () => {
    const pressUndo = await tickAndUndo();
    // A frame that comes at once: the pressed button still stands in the page, with the focus.
    const frames = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((done) => {
        queueMicrotask(() => done(0));
        return 0;
      });
    pressUndo();
    await focusOnTheRow();
    frames.mockRestore();
  });

  it("lands the focus on the row Ångra brought back when its read is slow", async () => {
    let answer = () => {};
    const slow = new Promise((resolve) => {
      answer = () => resolve(fullStart);
    });
    const pressUndo = await tickAndUndo(() => slow);
    pressUndo();
    await screen.findByText("Öppen igen: Boka tid hos tandläkaren");
    // Well over half a second of frames go by before the server answers.
    for (let frame = 0; frame < 40; frame += 1)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(
      screen.queryByRole("button", { name: /^Markera Boka tid/ }),
    ).toBeNull();
    answer();
    await focusOnTheRow();
  });

  it("puts the focus on the page's title when Ångra of a tick fails", async () => {
    const { transport } = transportOf({
      get_start: () => fullStart,
      update_task: (args) => {
        if ((args.changes as { status: string }).status === "todo")
          throw new Error("down");
        return taskReply(homeIds.overdueOld, "completed", 3);
      },
    });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    const undo = await screen.findByRole("button", { name: "Ångra" });
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Ångra" })).toBeNull(),
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Måndag 23 november" }),
    ).toBe(document.activeElement);
  });

  it("says a tick that failed, keeps the row, and retries with the same key", async () => {
    let tries = 0;
    const { transport, call } = transportOf({
      get_start: () => fullStart,
      update_task: () => {
        tries += 1;
        if (tries === 1) throw new Error("down");
        return taskReply(homeIds.overdueOld, "completed", 3);
      },
    });
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText(
        "Det gick inte att markera som klar. Försök igen.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ }),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        (ring("Boka tid hos tandläkaren") as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    await waitFor(() => expect(updates(call)).toHaveLength(2));
    const [first, second] = updates(call);
    expect(second!.idempotency_key).toBe(first!.idempotency_key);
  });

  it("gives a recurring task's tick no Ångra: the server reopened it for its next date", async () => {
    const { transport } = transportOf({
      get_start: () => fullStart,
      update_task: () => taskReply(homeIds.overdueOld, "todo", 3),
    });
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText("Klar: Boka tid hos tandläkaren"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ångra" })).toBeNull();
  });

  it("offers no ring where the host cannot write the tick, and no Ångra where it cannot write it back", async () => {
    const without = transportOf(
      { get_start: () => fullStart },
      (name) => name !== "update_task",
    );
    const first = render(
      <StartRoom mode="full" transport={without.transport} />,
    );
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    expect(
      screen.queryByRole("button", { name: /^Markera .* som klar$/ }),
    ).toBeNull();
    first.unmount();

    // A host that answers update_task only with the completing change (the phone app).
    const completing = transportOf(
      {
        get_start: () => fullStart,
        update_task: () => taskReply(homeIds.overdueOld, "completed", 3),
      },
      undefined,
      (_name, args) =>
        (args as { changes?: { status?: string } }).changes?.status ===
        "completed",
    );
    render(<StartRoom mode="full" transport={completing.transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText("Klar: Boka tid hos tandläkaren"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ångra" })).toBeNull();
  });

  it("says Mark … as done in English", async () => {
    setLocale("en");
    const { transport } = transportOf({ get_start: () => fullStart });
    render(<StartRoom mode="full" transport={transport} />);
    expect(
      await screen.findByRole("button", {
        name: "Mark Boka tid hos tandläkaren as done",
      }),
    ).toBeTruthy();
  });

  /** The day with two open steps on the first task of today (get_start's `open_steps`). */
  const withOpenSteps = (count: number | null) => ({
    ...fullStart,
    today: fullStart.today && {
      ...fullStart.today,
      items: fullStart.today.items.map((row) =>
        row.id === homeIds.overdueOld ? { ...row, open_steps: count } : row,
      ),
    },
  });

  it("names the steps the tick closed with the task, by the answer's list", async () => {
    const { transport, call } = transportOf({
      get_start: () => withOpenSteps(2),
      update_task: () => ({
        ...taskReply(homeIds.overdueOld, "completed", 3),
        steps_closed: ["a", "b", "c"],
        steps_reopened: [],
      }),
    });
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText(
        "Klar: Boka tid hos tandläkaren · 3 steg markerades samtidigt som klara",
      ),
    ).toBeTruthy();
    // The row's count goes with the tick, so the server refuses to close a step added since.
    expect(call).toHaveBeenCalledWith(
      "update_task",
      expect.objectContaining({ open_steps: 2 }),
    );
  });

  it("falls back to the row's open steps when the answer lists none, as on a replay", async () => {
    const { transport } = transportOf({
      get_start: () => withOpenSteps(2),
      update_task: () => ({
        ...taskReply(homeIds.overdueOld, "completed", 3),
        steps_closed: [],
        steps_reopened: [],
      }),
    });
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText(
        "Klar: Boka tid hos tandläkaren · 2 steg markerades samtidigt som klara",
      ),
    ).toBeTruthy();
  });

  it("says nothing of steps for a task with none, never '0 steg'", async () => {
    const { transport } = transportOf({
      get_start: () => withOpenSteps(0),
      update_task: () => ({
        ...taskReply(homeIds.overdueOld, "completed", 3),
        steps_closed: [],
        steps_reopened: [],
      }),
    });
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText("Klar: Boka tid hos tandläkaren"),
    ).toBeTruthy();
  });

  it("names no steps for a recurring task, which comes back open with its steps reset", async () => {
    const { transport } = transportOf({
      get_start: () => withOpenSteps(3),
      update_task: () => ({
        ...taskReply(homeIds.overdueOld, "todo", 3),
        steps_closed: [],
        steps_reopened: [],
      }),
    });
    render(<StartRoom mode="full" transport={transport} />);
    await screen.findByRole("heading", { name: /^Idag och försenat\s*\(4\)$/ });
    fireEvent.click(ring("Boka tid hos tandläkaren"));
    expect(
      await screen.findByText("Klar: Boka tid hos tandläkaren"),
    ).toBeTruthy();
    expect(screen.queryByText(/markerades samtidigt/)).toBeNull();
  });

  it("says the closed steps in English, one step in the singular", async () => {
    setLocale("en");
    const { transport } = transportOf({
      get_start: () => withOpenSteps(1),
      update_task: () => ({
        ...taskReply(homeIds.overdueOld, "completed", 3),
        steps_closed: ["a"],
        steps_reopened: [],
      }),
    });
    render(<StartRoom mode="full" transport={transport} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Mark Boka tid hos tandläkaren as done",
      }),
    );
    expect(
      await screen.findByText(
        "Done: Boka tid hos tandläkaren · 1 step was marked as done at the same time",
      ),
    ).toBeTruthy();
  });

  it("shows a failed read with Försök igen, which reads again", async () => {
    let reads = 0;
    const { transport } = transportOf({
      get_start: () => {
        reads += 1;
        if (reads === 1) throw new Error("down");
        return fullStart;
      },
    });
    render(<StartRoom mode="full" transport={transport} />);
    expect(await screen.findByText("Startvyn kunde inte hämtas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText("Idag")).toBeTruthy();
  });

  it("names a part that failed and says who wrote an insight a model wrote", async () => {
    const { transport } = transportOf({ get_start: () => partlyStart });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    expect(
      await screen.findByText("Kunde inte uppdatera dagens uppgifter"),
    ).toBeTruthy();
    expect(screen.getByText("Skrivet av AI i en automation")).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: /^Automationer.*1 misslyckades idag/,
      }),
    ).toBeTruthy();
    expect(screen.queryByText("Inget som väntar på dig just nu.")).toBeNull();
  });

  it("says a quiet day once, and still leads to the agenda and the suggestions", async () => {
    const onNavigate = vi.fn();
    const { transport } = transportOf({ get_start: () => quietStart });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={onNavigate} />,
    );
    expect(
      await screen.findByText("Inget som väntar på dig just nu."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Öppna Agenda" }));
    expect(onNavigate).toHaveBeenLastCalledWith({
      room: "work",
      view: "agenda",
    });
    expect(screen.getByRole("button", { name: /^Förslag/ })).toBeTruthy();
  });

  it("leads to Communications with its two counts, when the room is on", async () => {
    declareEnabledRooms(["work", "start", "communications"]);
    const onNavigate = vi.fn();
    const { transport } = transportOf({ get_start: () => withCommunications });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={onNavigate} />,
    );
    const row = await screen.findByRole("button", {
      name: /^Kommunikation.*3 väntar på dig · 1 uppföljning idag$/,
    });
    fireEvent.click(row);
    expect(onNavigate).toHaveBeenLastCalledWith({
      room: "communications",
      label: "Kommunikation",
    });
    // Counts only: the row carries no title, name or sentence of a matter.
    expect(document.body.textContent).not.toMatch(/\b0 väntar/);
  });

  it("draws no row to Communications when the server sent no part, or the room is off", async () => {
    declareEnabledRooms(["work", "start", "communications"]);
    const none = transportOf({ get_start: () => fullStart });
    const first = render(
      <StartRoom mode="full" transport={none.transport} onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", {
      level: 2,
      name: "Måndag 23 november",
    });
    expect(screen.queryByRole("button", { name: /^Kommunikation/ })).toBeNull();
    first.unmount();

    declareEnabledRooms(["work", "start"]);
    const off = transportOf({ get_start: () => withCommunications });
    render(
      <StartRoom mode="full" transport={off.transport} onNavigate={vi.fn()} />,
    );
    await screen.findByRole("heading", {
      level: 2,
      name: "Måndag 23 november",
    });
    expect(screen.queryByRole("button", { name: /^Kommunikation/ })).toBeNull();
  });

  it("names a Communications part that could not be read, and keeps the rest", async () => {
    declareEnabledRooms(["work", "start", "communications"]);
    const { transport } = transportOf({
      get_start: () => ({
        ...fullStart,
        unavailable: [{ part: "communications", error: "unavailable" }],
      }),
    });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    expect(
      await screen.findByText("Kunde inte uppdatera Kommunikation"),
    ).toBeTruthy();
    expect(headingTexts()).toContain("Idag och försenat (4)");
  });

  it("says the Communications row in English", async () => {
    setLocale("en");
    declareEnabledRooms(["work", "start", "communications"]);
    const { transport } = transportOf({
      get_start: () => ({
        ...withCommunications,
        communications: { waiting_on_me: 1, follow_up_due: 2 },
      }),
    });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    expect(
      await screen.findByRole("button", {
        name: /^Communications.*1 waiting on you · 2 follow-ups today$/,
      }),
    ).toBeTruthy();
  });

  it("reads in English", async () => {
    setLocale("en");
    const { transport } = transportOf({ get_start: () => fullStart });
    render(
      <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
    );
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "Monday 23 November",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Ready to talk")).toBeTruthy();
    expect(screen.getByText("Waiting on others")).toBeTruthy();
    expect(screen.getByText("Say to Claude")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not today" })).toBeTruthy();
    expect(screen.getByText("Today and overdue")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Open Agenda.*1 more under Today$/ }),
    ).toBeTruthy();
    expect(screen.getByText("Erik Sjöstrand · 10 days")).toBeTruthy();
  });
});
