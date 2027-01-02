import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { StartRoom } from "@/features/start-app/room";
import type { PrioritiesBoard } from "@/features/start-app/priorities/model";
import {
  emptyBoard,
  fullBoard,
  linkIds,
  opened,
  partBoard,
  prioIds,
  withHistory,
  written,
} from "../../e2e/priorities-fixtures";
import { installFixedClock } from "@tests/helpers/fixed-clock";

type Answers = Record<string, (args: Record<string, unknown>) => unknown>;

function transportOf(answers: Answers, offered?: (name: string) => boolean) {
  const call = vi.fn((name: string, args: object) =>
    Promise.resolve().then(() => {
      const answer = answers[name];
      if (!answer) throw new Error(`no answer for ${name}`);
      return answer(args as Record<string, unknown>);
    }),
  );
  const updateModelContext = vi.fn(() => Promise.resolve());
  const transport = {
    call,
    requestDisplayMode: vi.fn(() => Promise.resolve("inline" as const)),
    updateModelContext,
    ...(offered ? { supportsTool: offered } : {}),
  } as unknown as RoomTransport;
  return { transport, call, updateModelContext };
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

afterEach(() => {
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

function card(
  board: PrioritiesBoard | undefined,
  answers: Answers = {},
  options: {
    mode?: "inline" | "full";
    offered?: (name: string) => boolean;
  } = {},
) {
  const host = transportOf(
    { get_priorities: () => board ?? fullBoard, ...answers },
    options.offered,
  );
  render(
    <StartRoom
      mode={options.mode ?? "inline"}
      view="priorities"
      initial={board}
      transport={host.transport}
    />,
  );
  return host;
}

const writes = (call: ReturnType<typeof transportOf>["call"]) =>
  call.mock.calls
    .filter(([name]) => name === "set_priorities")
    .map(([, args]) => args as Record<string, unknown>);

const tier = (name: string) =>
  screen.getByRole("list", { name: new RegExp(`^${name}`) });

// A day in the year of the fixtures, after the days they use.
installFixedClock("2026-11-20T12:00:00Z");

describe("the priorities card", () => {
  it("draws the three tiers in Swedish, numbered, with 3 av 3 where a tier is full and no add row there", () => {
    card(fullBoard);
    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual([
      expect.stringMatching(/^Viktigast 3 av 3/),
      expect.stringMatching(/^Viktigt 3 av 3/),
      expect.stringMatching(/^Inte nu 3 av 3/),
    ]);
    expect(within(tier("Viktigast")).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /^Lägg till i/ })).toBeNull();
    // The full tier's reason is said, not only drawn.
    expect(
      screen.getAllByText(
        "Tre av tre. Flytta eller ta bort en för att ge plats.",
      ),
    ).toHaveLength(3);
    expect(screen.getByText("Senast sedd 12 nov")).toBeTruthy();
    // Inline the note and the reading wait behind the row: one line per entry.
    expect(screen.queryByText("Första utkastet klart före jul")).toBeNull();
    expect(
      screen.queryByText("Tid med familjen, inget särskilt projekt"),
    ).toBeNull();
  });

  it("puts a chip on an entry with a reading or links, an assumption first, and none on a text-only entry", () => {
    card(fullBoard);
    const chip = (title: string) =>
      screen.queryByRole("button", {
        name: new RegExp(`^Vad ${title} syftar på`),
      });
    expect(chip("Avsluta uppsatsen")!.textContent).toBe("Antagande");
    expect(chip("Avsluta uppsatsen")!.dataset.assumed).toBe("true");
    expect(chip("Trädgården")!.textContent).toBe("Område");
    expect(chip("Familjemiddagar varje söndag")!.textContent).toBe("Tolkning");
    expect(chip("Läsa en bok i månaden")!.textContent).toBe("Uppgift");
    expect(chip("Morgonlöpning tre dagar i veckan")).toBeNull();
    expect(chip("Byta bil")).toBeNull();
  });

  it("says a linked record lies in the trash, and the link can still be removed", () => {
    card(fullBoard);
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Vad Läsa en bok i månaden syftar på/,
      }),
    );
    const links = screen.getByRole("list", {
      name: "Vad Läsa en bok i månaden syftar på",
    });
    expect(links.textContent).toBe("Uppgift Boklistan · i papperskorgen");
    expect(
      screen.getByRole("button", {
        name: "Ta bort kopplingen Uppgift: Boklistan",
      }),
    ).toBeTruthy();
  });

  it("opens an entry's reading and links from its chip, and confirms an assumed link with one tap", async () => {
    const after = written(fullBoard, (board) => {
      board.top = board.top.map((entry) =>
        entry.id === prioIds.thesis
          ? {
              ...entry,
              links: entry.links.map((link) => ({
                ...link,
                status: "verified" as const,
              })),
            }
          : entry,
      );
    });
    const { call } = card(fullBoard, { set_priorities: () => after });
    const chip = screen.getByRole("button", {
      name: /^Vad Avsluta uppsatsen syftar på/,
    });
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByText(
        "Jag tolkar det som projektet Uppsatsen och de öppna uppgifterna med Handledaren",
      ),
    ).toBeTruthy();
    const links = screen.getByRole("list", {
      name: "Vad Avsluta uppsatsen syftar på",
    });
    expect(within(links).getAllByRole("listitem")).toHaveLength(2);
    // The confirmed project stands plainly; only the assumed contact offers Stämmer.
    expect(
      screen.queryByRole("button", { name: "Stämmer: Projekt: Uppsatsen" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Stämmer: Kontakt: Handledaren" }),
    );
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]).toMatchObject({
      expected_version: 7,
      changes: [
        {
          op: "verify_link",
          id: prioIds.thesis,
          link: { kind: "contact", id: linkIds.contact },
        },
      ],
    });
    expect(typeof writes(call)[0]!.idempotency_key).toBe("string");
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Stämmer: Kontakt: Handledaren" }),
      ).toBeNull(),
    );
    expect(chip.textContent).toBe("Projekt +1");
  });

  it("removes a wrong link with one change", async () => {
    const after = written(fullBoard, (board) => {
      board.important = board.important.map((entry) =>
        entry.id === prioIds.garden ? { ...entry, links: [] } : entry,
      );
    });
    const { call } = card(fullBoard, { set_priorities: () => after });
    fireEvent.click(
      screen.getByRole("button", { name: /^Vad Trädgården syftar på/ }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ta bort kopplingen Område: Hemmet",
      }),
    );
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]!.changes).toEqual([
      {
        op: "remove_link",
        id: prioIds.garden,
        link: { kind: "domain", id: linkIds.area },
      },
    ]);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Vad Trädgården syftar på/ }),
      ).toBeNull(),
    );
  });

  it("speaks English where the app does", () => {
    setLocale("en");
    card(partBoard);
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent),
    ).toEqual(["Top", "Important", "Not now"]);
    expect(screen.getByRole("button", { name: "Add to Not now" })).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "More actions for Avsluta uppsatsen",
      }),
    ).toBeTruthy();
  });

  it("adds an entry with one change against the version it read, and draws the board the server answers", async () => {
    const after = written(partBoard, (board) => {
      board.not_now = [opened(1, "Nya sidoprojekt")];
    });
    const { call, updateModelContext } = card(partBoard, {
      set_priorities: () => after,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Lägg till i Inte nu" }),
    );
    const field = screen.getByLabelText("Lägg till i Inte nu");
    // "input", not "change": preact/compat listens to input for onChange on text fields; React takes both.
    fireEvent.input(field, { target: { value: "  Nya   sidoprojekt " } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(within(tier("Inte nu")).getByText("Nya sidoprojekt")).toBeTruthy(),
    );
    const [args] = writes(call);
    expect(args).toMatchObject({
      expected_version: 3,
      changes: [{ op: "add", tier: "not_now", title: "Nya sidoprojekt" }],
    });
    expect(typeof args!.idempotency_key).toBe("string");
    // The host model hears the new version, never the title.
    expect(updateModelContext).toHaveBeenCalledWith(
      expect.stringContaining("version 4"),
    );
    expect(JSON.stringify(updateModelContext.mock.calls)).not.toContain(
      "sidoprojekt",
    );
  });

  it("moves an entry down within its tier and to another tier from its ⋯", async () => {
    let board = partBoard;
    const { call } = card(partBoard, {
      set_priorities: (args) => {
        const [change] = args.changes as { op: string; id: string }[];
        board = written(board, (next) => {
          if (change!.op === "reorder") next.top = [...next.top].reverse();
          else {
            next.top = next.top.filter((entry) => entry.id !== change!.id);
            next.not_now = [opened(2, "Familjemiddagar varje söndag")];
          }
        });
        return board;
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Avsluta uppsatsen" }),
    );
    // The first entry has no "Flytta upp"; Viktigt has room, so moving there is offered.
    expect(screen.queryByRole("button", { name: "Flytta upp" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Flytta ned" }));
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]!.changes).toEqual([
      { op: "reorder", id: prioIds.thesis, position: 2 },
    ]);
    await waitFor(() =>
      expect(
        within(tier("Viktigast"))
          .getAllByRole("listitem")[0]!
          .textContent?.includes("Familjemiddagar"),
      ).toBe(true),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Fler val för Familjemiddagar varje söndag",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Flytta till Inte nu" }),
    );
    await waitFor(() => expect(writes(call)).toHaveLength(2));
    expect(writes(call)[1]).toMatchObject({
      expected_version: 4,
      changes: [{ op: "move", id: prioIds.dinners, tier: "not_now" }],
    });
    await waitFor(() =>
      expect(
        within(tier("Inte nu")).getByText("Familjemiddagar varje söndag"),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText("Familjemiddagar varje söndag står nu under Inte nu"),
    ).toBeTruthy();
  });

  it("offers no move into a full tier", () => {
    card(fullBoard);
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Lära mig spanska" }),
    );
    const toTop = screen.getByRole("button", {
      name: /^Flytta till Viktigast/,
    });
    expect((toTop as HTMLButtonElement).disabled).toBe(true);
  });

  it("removes an entry with Ångra in the receipt, which puts it back", async () => {
    let board = partBoard;
    const { call } = card(partBoard, {
      set_priorities: (args) => {
        const [change] = args.changes as { op: string; id?: string }[];
        board = written(board, (next) => {
          if (change!.op === "remove")
            next.important = next.important.filter((e) => e.id !== change!.id);
          else next.important = [opened(3, "Lära mig spanska")];
        });
        return board;
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Lära mig spanska" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    await waitFor(() =>
      expect(screen.getByText("Borttagen: Lära mig spanska")).toBeTruthy(),
    );
    expect(writes(call)[0]!.changes).toEqual([
      { op: "remove", id: prioIds.spanish },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(writes(call)).toHaveLength(2));
    expect(writes(call)[1]).toMatchObject({
      expected_version: 4,
      changes: [
        {
          op: "add",
          tier: "important",
          title: "Lära mig spanska",
          note: "En halvtimme om dagen",
        },
      ],
    });
  });

  it("rewords an entry in place: a tap on its title, then Enter", async () => {
    const after = written(partBoard, (board) => {
      board.top = [
        { ...board.top[0]!, title: "Skriva klart uppsatsen" },
        board.top[1]!,
      ];
    });
    const { call } = card(partBoard, { set_priorities: () => after });
    fireEvent.click(
      screen.getByRole("button", { name: "Ändra Avsluta uppsatsen" }),
    );
    const field = screen.getByLabelText("Prioritering");
    expect(screen.getByLabelText("Vad det betyder")).toBeTruthy();
    // "input", not "change": preact/compat listens to input for onChange on text fields; React takes both.
    fireEvent.input(field, { target: { value: "Skriva klart uppsatsen" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(screen.getByText("Skriva klart uppsatsen")).toBeTruthy(),
    );
    expect(writes(call)[0]!.changes).toEqual([
      { op: "reword", id: prioIds.thesis, title: "Skriva klart uppsatsen" },
    ]);
    expect(screen.queryByLabelText("Prioritering")).toBeNull();
  });

  it("leaves the editor on Escape without a write", () => {
    const { call } = card(partBoard);
    fireEvent.click(
      screen.getByRole("button", { name: "Ändra Avsluta uppsatsen" }),
    );
    fireEvent.keyDown(screen.getByLabelText("Prioritering"), { key: "Escape" });
    expect(screen.queryByLabelText("Prioritering")).toBeNull();
    expect(writes(call)).toHaveLength(0);
  });

  it("moves an entry with Alt+arrow on its title", async () => {
    const { call } = card(partBoard, {
      set_priorities: () =>
        written(partBoard, (board) => {
          board.top = [...board.top].reverse();
        }),
    });
    fireEvent.keyDown(
      screen.getByRole("button", {
        name: "Ändra Familjemiddagar varje söndag",
      }),
      { key: "ArrowUp", altKey: true },
    );
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]!.changes).toEqual([
      { op: "reorder", id: prioIds.dinners, position: 1 },
    ]);
  });

  it("shows the board as it is now when the version was stale (the conflict view)", async () => {
    const now = written(fullBoard, () => undefined);
    let reads = 0;
    card(partBoard, {
      get_priorities: () => {
        reads += 1;
        return now;
      },
      set_priorities: () => {
        throw new HostToolError("conflict", "stale_version", now.version);
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Lägg till i Inte nu" }),
    );
    const field = screen.getByLabelText("Lägg till i Inte nu");
    // "input", not "change": preact/compat listens to input for onChange on text fields; React takes both.
    fireEvent.input(field, { target: { value: "Något nytt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(
        screen.getByText("Prioriteringarna ändrades någon annanstans"),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(screen.getByText("Byta bil")).toBeTruthy());
    expect(reads).toBe(1);
  });

  it("puts a failed write under its tier with Försök igen, which sends the same action with the same key", async () => {
    let fail = true;
    const { call } = card(partBoard, {
      set_priorities: () => {
        if (fail) throw new HostToolError("internal_error");
        return written(partBoard, (board) => {
          board.important = [];
        });
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Lära mig spanska" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Det gick inte att spara");
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Försök igen" }));
    await waitFor(() => expect(writes(call)).toHaveLength(2));
    const [first, second] = writes(call);
    expect(second!.idempotency_key).toBe(first!.idempotency_key);
  });

  it("says a full tier the server refused, and reads the board again", async () => {
    let reads = 0;
    card(partBoard, {
      get_priorities: () => {
        reads += 1;
        return partBoard;
      },
      set_priorities: () => {
        throw new HostToolError("validation_error", "tier_full");
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Lära mig spanska" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Flytta till Inte nu" }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          "Inte nu har redan tre. Flytta eller ta bort en för att ge plats.",
          { exact: false },
        ),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(reads).toBe(1));
  });

  it.each([
    [
      "contact_not_in_not_now",
      "En person kan inte kopplas under Inte nu. Ta bort kopplingen först, eller välj en annan nivå.",
    ],
    [
      "link_not_found",
      "Det som var kopplat finns inte längre. Prioriteringarna är inlästa på nytt.",
    ],
  ])(
    "says the server's %s under the entry's tier and reads the board again",
    async (reason, said) => {
      let reads = 0;
      card(partBoard, {
        get_priorities: () => {
          reads += 1;
          return partBoard;
        },
        set_priorities: () => {
          throw new HostToolError("validation_error", reason);
        },
      });
      // An entry without a person: the card holds a move with one back itself (see the links tests).
      fireEvent.click(
        screen.getByRole("button", {
          name: "Fler val för Familjemiddagar varje söndag",
        }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Flytta till Inte nu" }),
      );
      await waitFor(() =>
        expect(
          within(tier("Viktigast").closest("section") as HTMLElement).getByRole(
            "alert",
          ).textContent,
        ).toContain(said),
      );
      await waitFor(() => expect(reads).toBe(1));
      expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
    },
  );

  it("waits with a skeleton, then says a failed read with Försök igen", async () => {
    let fail = true;
    const host = transportOf({
      get_priorities: () => {
        if (fail) throw new Error("offline");
        return partBoard;
      },
    });
    render(
      <StartRoom mode="inline" view="priorities" transport={host.transport} />,
    );
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    const retry = await screen.findByRole("button", { name: "Försök igen" });
    fail = false;
    fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.getByText("Avsluta uppsatsen")).toBeTruthy(),
    );
  });

  it("treats an answer that is not a board as a failed read, never a crash", async () => {
    const host = transportOf({ get_priorities: () => ({ day: "2026-11-23" }) });
    render(
      <StartRoom mode="full" view="priorities" transport={host.transport} />,
    );
    expect(
      await screen.findByRole("button", { name: "Försök igen" }),
    ).toBeTruthy();
  });

  it("is read only where the host has no set_priorities", () => {
    card(partBoard, {}, { offered: (name) => name !== "set_priorities" });
    expect(
      screen.queryByRole("button", { name: /^Fler val för Avsluta/ }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /^Lägg till i/ })).toBeNull();
    expect(screen.getByText("Avsluta uppsatsen")).toBeTruthy();
  });

  it("says an empty board once and still offers the three add rows", () => {
    card(emptyBoard);
    expect(screen.getByText("Inga prioriteringar än")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: /^Lägg till i/ }),
    ).toHaveLength(3);
  });

  it("confirms the board from ⋯ and opens Tidigare with Lägg tillbaka", async () => {
    const { call } = card(partBoard, {
      get_priorities: (args) =>
        args.include_history ? withHistory(partBoard) : partBoard,
      set_priorities: () => written(partBoard, () => undefined),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Prioriteringar" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Stämmer fortfarande" }),
    );
    await waitFor(() =>
      expect(
        screen.getByText("Prioriteringarna stämmer fortfarande"),
      ).toBeTruthy(),
    );
    expect(writes(call)[0]!.changes).toEqual([{ op: "confirm" }]);

    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Prioriteringar" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Tidigare" }));
    await waitFor(() =>
      expect(screen.getByText("Flytta till lägenheten")).toBeTruthy(),
    );
    expect(call).toHaveBeenCalledWith("get_priorities", {
      include_history: true,
      limit: 20,
    });
    expect(screen.getByText("Viktigast · 12 sep – 3 nov")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Lägg tillbaka Flytta till lägenheten",
      }),
    );
    await waitFor(() => expect(writes(call)).toHaveLength(2));
    expect(writes(call)[1]!.changes).toEqual([
      { op: "add", tier: "top", title: "Flytta till lägenheten" },
    ]);
  });

  it("shows the notes, the readings, the links and the foot in the full view", () => {
    card(fullBoard, {}, { mode: "full" });
    expect(screen.getByText("Första utkastet klart före jul")).toBeTruthy();
    expect(
      screen.getByText("Tid med familjen, inget särskilt projekt"),
    ).toBeTruthy();
    // No chips: the room shows every entry's links under it.
    expect(screen.queryByRole("button", { name: /syftar på/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Stämmer: Kontakt: Handledaren" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Ta bort kopplingen Område: Hemmet",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Stämmer fortfarande" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Tidigare/ })).toBeTruthy();
  });
});
