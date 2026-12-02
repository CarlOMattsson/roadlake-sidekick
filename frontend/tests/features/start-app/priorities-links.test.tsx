import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { priorityShortcut } from "@/features/mcp-apps/priority-prefill";
import { StartRoom } from "@/features/start-app/room";
import type { PrioritiesBoard } from "@/features/start-app/priorities/model";
import { createLinkSearch } from "@/features/start-app/priorities/link-search";
import {
  fullBoard,
  linkIds,
  opened,
  partBoard,
  prioIds,
  written,
} from "../../e2e/priorities-fixtures";

// The priorities card's links while adding and editing (issue #62 phase 2): the search sheet, the chips, the person
// held back under Inte nu, and the add flow a record elsewhere opens. Simulated host in jsdom, no server.

type Answers = Record<string, (args: Record<string, unknown>) => unknown>;

const ids = {
  area: "019f0000-0000-7000-8000-000000002001",
  process: "019f0000-0000-7000-8000-000000002002",
  project: "019f0000-0000-7000-8000-000000002003",
  doneProject: "019f0000-0000-7000-8000-000000002004",
  contact: "019f0000-0000-7000-8000-000000002005",
  task: "019f0000-0000-7000-8000-000000002006",
};

/** What the host answers for the link search: one of each kind, a finished Project among them. */
const searchAnswers: Answers = {
  list_domains: () => ({
    domains: [{ id: ids.area, name: "Uppväxten", status: "active" }],
    next_cursor: null,
  }),
  list_processes: () => ({
    processes: [
      { id: ids.process, name: "Uppföljning varje vecka", status: "active" },
      { id: "p-archived", name: "Uppföljning förr", status: "archived" },
    ],
    next_cursor: null,
  }),
  search: (args) => ({
    searched: args.kinds,
    projects: {
      hits: [
        { id: ids.project, title: "Uppsatsen 2", status: "active", version: 1 },
        {
          id: ids.doneProject,
          title: "Uppsatsen 1",
          status: "completed",
          version: 1,
        },
      ],
    },
    contacts: (args.kinds as string[]).includes("contact")
      ? { hits: [{ id: ids.contact, display_name: "Uppdragsgivaren" }] }
      : null,
    tasks: {
      hits: [
        { id: ids.task, title: "Uppringning", status: "todo", version: 1 },
      ],
    },
  }),
};

function transportOf(answers: Answers) {
  const call = vi.fn((name: string, args: object) =>
    Promise.resolve().then(() => {
      const answer = answers[name];
      if (!answer) throw new Error(`no answer for ${name}`);
      return answer(args as Record<string, unknown>);
    }),
  );
  const transport = {
    call,
    requestDisplayMode: vi.fn(() => Promise.resolve("inline" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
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

afterEach(() => {
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

function card(
  board: PrioritiesBoard,
  answers: Answers = {},
  initial: unknown = board,
) {
  const host = transportOf({
    get_priorities: () => board,
    ...searchAnswers,
    ...answers,
  });
  render(
    <StartRoom
      mode="inline"
      view="priorities"
      initial={initial}
      transport={host.transport}
    />,
  );
  return host;
}

const writes = (call: ReturnType<typeof transportOf>["call"]) =>
  call.mock.calls
    .filter(([name]) => name === "set_priorities")
    .map(([, args]) => args as { changes: unknown[] });

const searches = (call: ReturnType<typeof transportOf>["call"]) =>
  call.mock.calls
    .filter(([name]) => name === "search")
    .map(([, args]) => args as { kinds: string[] });

/** Opens the sheet with "+ Koppla", types the words and waits for the hits. */
async function searchFor(words: string) {
  fireEvent.click(screen.getByRole("button", { name: /^(Koppla|Link)$/ }));
  const field = screen.getByRole("searchbox");
  // "input", not "change": preact/compat listens to input for onChange on text fields.
  fireEvent.input(field, { target: { value: words } });
  return waitFor(() => {
    const list = document.querySelector(".sk-search-sheet__list");
    expect(list).not.toBeNull();
    return list as HTMLElement;
  });
}

describe("the link search", () => {
  it("finds Areas and Processes by name and the rest by search, open records only, in kind order", async () => {
    const { transport, call } = transportOf(searchAnswers);
    const search = createLinkSearch(transport)!;
    const page = await search("Upp", { withContacts: true });
    expect(page.items.map((hit) => [hit.kind, hit.title])).toEqual([
      ["domain", "Uppväxten"],
      ["project", "Uppsatsen 2"],
      ["process", "Uppföljning varje vecka"],
      ["contact", "Uppdragsgivaren"],
      ["task", "Uppringning"],
    ]);
    expect(page.next_cursor).toBeNull();
    // The Areas and Processes are read once and matched here.
    await search("Uppv", { withContacts: true });
    expect(call.mock.calls.filter(([n]) => n === "list_domains")).toHaveLength(
      1,
    );
    expect(searches(call)[0]!.kinds).toEqual(["project", "contact", "task"]);
  });

  it("leaves people out when asked, and still answers when the Areas cannot be read", async () => {
    const { transport, call } = transportOf({
      ...searchAnswers,
      list_domains: () => {
        throw new Error("offline");
      },
    });
    const page = await createLinkSearch(transport)!("Upp", {
      withContacts: false,
    });
    expect(page.items.map((hit) => hit.kind)).toEqual([
      "project",
      "process",
      "task",
    ]);
    expect(searches(call)[0]!.kinds).toEqual(["project", "task"]);
  });

  it("is absent where the host has no search", () => {
    const { transport } = transportOf(searchAnswers);
    const closed = {
      ...transport,
      supportsTool: (name: string) => name !== "search",
    } as RoomTransport;
    expect(createLinkSearch(closed)).toBeUndefined();
  });
});

describe("links while adding", () => {
  it("adds an entry with the links picked in the sheet, each a confirmed link of the owner's", async () => {
    const after = written(partBoard, (board) => {
      board.top = [...board.top, opened(1, "Skriva klart")];
    });
    const { call } = card(partBoard, { set_priorities: () => after });
    fireEvent.click(
      screen.getByRole("button", { name: "Lägg till i Viktigast" }),
    );
    const list = await searchFor("Upp");
    // Every kind is offered, each with its kind under its name.
    expect(within(list).getByText("Uppdragsgivaren")).toBeTruthy();
    fireEvent.click(within(list).getByText("Uppsatsen 2"));
    expect(
      screen.getByRole("button", { name: "Ta bort Projekt: Uppsatsen 2" }),
    ).toBeTruthy();
    await searchFor("Upp");
    fireEvent.click(screen.getByText("Uppväxten"));
    const field = screen.getByLabelText("Lägg till i Viktigast");
    fireEvent.input(field, { target: { value: "Skriva klart" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]!.changes).toEqual([
      {
        op: "add",
        tier: "top",
        title: "Skriva klart",
        links: [
          { kind: "project", id: ids.project },
          { kind: "domain", id: ids.area },
        ],
      },
    ]);
  });

  it("says under Inte nu that a person cannot be linked, and does not search for people", async () => {
    const { call } = card(partBoard);
    fireEvent.click(
      screen.getByRole("button", { name: "Lägg till i Inte nu" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Koppla" }));
    expect(
      screen.getByText("Under Inte nu kan en person inte kopplas."),
    ).toBeTruthy();
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "Upp" },
    });
    await waitFor(() => expect(screen.getByText("Uppsatsen 2")).toBeTruthy());
    expect(screen.queryByText("Uppdragsgivaren")).toBeNull();
    expect(
      searches(call).every((args) => !args.kinds.includes("contact")),
    ).toBe(true);
  });

  it("holds a move to Inte nu back for an entry that links a person, and says why", () => {
    card(partBoard);
    fireEvent.click(
      screen.getByRole("button", { name: "Fler val för Avsluta uppsatsen" }),
    );
    const move = screen.getByRole("button", { name: /^Flytta till Inte nu/ });
    expect((move as HTMLButtonElement).disabled).toBe(true);
    expect(move.textContent).toContain("har en person");
  });

  it("speaks English", () => {
    setLocale("en");
    card(partBoard);
    fireEvent.click(screen.getByRole("button", { name: "Add to Not now" }));
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(screen.getByText("Link to")).toBeTruthy();
    expect(
      screen.getByText("A person cannot be linked under Not now."),
    ).toBeTruthy();
  });
});

describe("links while editing", () => {
  it("leaves a link out and adds another in one relink; the title unchanged sends no reword", async () => {
    const { call } = card(partBoard, {
      set_priorities: () => written(partBoard, () => undefined),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Ändra Avsluta uppsatsen" }),
    );
    // The assumed person is a dashed chip that says so to a screen reader.
    const assumed = screen
      .getByRole("button", { name: "Ta bort Kontakt: Handledaren" })
      .closest("li")!;
    expect(assumed.dataset.assumed).toBe("true");
    expect(assumed.textContent).toContain("stämmer det?");
    fireEvent.click(
      screen.getByRole("button", { name: "Ta bort Kontakt: Handledaren" }),
    );
    const list = await searchFor("Upp");
    fireEvent.click(within(list).getByText("Uppringning"));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]!.changes).toEqual([
      {
        op: "relink",
        id: prioIds.thesis,
        links: [
          { kind: "project", id: linkIds.project },
          { kind: "task", id: ids.task },
        ],
      },
    ]);
  });

  it("sends the reword first and the relink after it when both changed, and offers no + Koppla at three links", async () => {
    const { call } = card(partBoard, {
      set_priorities: () => written(partBoard, () => undefined),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Ändra Avsluta uppsatsen" }),
    );
    fireEvent.input(screen.getByLabelText("Prioritering"), {
      target: { value: "Avsluta uppsatsen i år" },
    });
    const list = await searchFor("Upp");
    fireEvent.click(within(list).getByText("Uppföljning varje vecka"));
    expect(screen.queryByRole("button", { name: "Koppla" })).toBeNull();
    expect(screen.getByText("Tre kopplingar är max.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    const changes = writes(call)[0]!.changes as { op: string }[];
    expect(changes.map((change) => change.op)).toEqual(["reword", "relink"]);
  });
});

describe("the add flow a record elsewhere opens", () => {
  it("starts with the Contact linked, offers only the tiers that take a person, and adds there", async () => {
    const { target } = priorityShortcut(
      { kind: "contact", id: ids.contact, label: "Uppdragsgivaren" },
      "sv",
    );
    const after = written(partBoard, (board) => {
      board.important = [...board.important, opened(2, "Leveransen")];
    });
    const { call } = card(
      partBoard,
      { set_priorities: () => after },
      target.data,
    );
    const block = await screen.findByRole("region", {
      name: "Ny prioritering",
    });
    const tiers = within(block).getByRole("group", { name: "Lägg till i" });
    expect(
      within(tiers)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Viktigast", "Viktigt"]);
    expect(
      within(block).getByRole("button", {
        name: "Ta bort Kontakt: Uppdragsgivaren",
      }),
    ).toBeTruthy();
    fireEvent.click(within(tiers).getByRole("button", { name: "Viktigt" }));
    const field = within(block).getByLabelText("Lägg till i Viktigt");
    fireEvent.input(field, { target: { value: "Leveransen" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(writes(call)).toHaveLength(1));
    expect(writes(call)[0]!.changes).toEqual([
      {
        op: "add",
        tier: "important",
        title: "Leveransen",
        links: [{ kind: "contact", id: ids.contact }],
      },
    ]);
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Ny prioritering" }),
      ).toBeNull(),
    );
    expect(
      await screen.findByText("Tillagd under Viktigt: Leveransen"),
    ).toBeTruthy();
  });

  it("starts a lifted Task with its title, and × closes the flow without a write", async () => {
    const { target } = priorityShortcut(
      { kind: "task", id: ids.task, label: "Lära mig segla" },
      "sv",
    );
    const { call } = card(partBoard, {}, target.data);
    const block = await screen.findByRole("region", {
      name: "Ny prioritering",
    });
    expect(
      within(block).getByLabelText<HTMLInputElement>("Lägg till i Viktigast")
        .value,
    ).toBe("Lära mig segla");
    fireEvent.click(within(block).getByRole("button", { name: "Stäng" }));
    expect(
      screen.queryByRole("region", { name: "Ny prioritering" }),
    ).toBeNull();
    expect(writes(call)).toHaveLength(0);
  });

  it("says when no tier has room for it", async () => {
    const { target } = priorityShortcut(
      { kind: "project", id: ids.project, label: "Uppsatsen 2" },
      "sv",
    );
    card(fullBoard, {}, target.data);
    expect(
      await screen.findByText(
        "Alla nivåer som kan ta den här är fulla. Flytta eller ta bort en för att ge plats.",
      ),
    ).toBeTruthy();
  });
});
