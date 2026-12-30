import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { RoomProps } from "@/features/mcp-apps/room-types";
import { TriageServer } from "../../../fixtures/triage-server";
import { openTriage } from "../../../helpers/triage-room";

// A press is about what the owner has in front of them, and has had time to see. The clock is moved by hand.

let ahead = 0;
beforeAll(() => {
  // Only just moving by itself, so a slow machine passes for no pause of the owner's.
  vi.spyOn(performance, "now").mockImplementation(() => (ahead += 0.001));
});
afterAll(() => vi.restoreAllMocks());
beforeEach(() => {
  ahead += 10_000;
});
afterEach(cleanup);

/** Lets `ms` go by for what stands on screen now. */
const pass = (ms = 700) =>
  act(async () => {
    ahead += ms;
    await new Promise((done) => setTimeout(done, 0));
  });
const press = (name: string, target?: Element) =>
  fireEvent.keyDown(target ?? document.activeElement ?? document.body, {
    key: name,
  });
const toggles = () => [
  ...document.querySelectorAll<HTMLElement>("[data-triage-toggle]"),
];
const openRow = () =>
  document.querySelector<HTMLElement>("[data-triage-row][data-open]");
const sent = (server: TriageServer, name = "decide_triage_item") =>
  server.calls.filter((call) => call.name === name).map((call) => call.args);
const inOpen = () => within(openRow()!);

async function open(props?: Partial<RoomProps>, server = new TriageServer()) {
  const opened = await openTriage(server, props);
  await waitFor(() => expect(toggles().length).toBeGreaterThan(0));
  toggles()[0]!.focus();
  await pass();
  return opened;
}
async function toChapter(name: RegExp) {
  press("]");
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 3, name })).toBeTruthy(),
  );
  await waitFor(() => expect(document.activeElement).toBe(toggles()[0]));
  await pass();
}
/** Opens the row the review stands on, with its text loaded and time to read it. */
async function openHere() {
  fireEvent.click(document.activeElement!);
  await waitFor(() =>
    expect(openRow()?.textContent).toContain("Claudes bedömningar"),
  );
  await pass();
}

describe("a press too soon after the review moved", () => {
  it("does not approve the next row: the second half of a double press is dropped", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    await openHere();
    press("a");
    await waitFor(() => expect(document.activeElement).toBe(toggles()[1]));
    expect(openRow()).toBe(toggles()[1]!.closest("li"));
    const before = document.querySelector(".triage")!.innerHTML;
    for (const again of ["a", "r"]) press(again);
    fireEvent.click(inOpen().getByRole("button", { name: /^Godkänn/ }));
    await pass(200);
    press("a");
    expect(sent(server)).toHaveLength(1);
    // Nothing is said or shown of a press that was not about this row.
    expect(document.querySelector(".triage")!.innerHTML).toBe(before);
    // It is not kept for later either; a new press counts.
    await pass(200);
    expect(sent(server)).toHaveLength(1);
    press("a");
    await waitFor(() => expect(sent(server)).toHaveLength(2));
  });

  it("does not choose for the next question", async () => {
    const server = new TriageServer();
    const [first, second] = server.rows;
    for (const row of [first!, second!]) row.blocked = "question";
    await open(undefined, server);
    await openHere();
    press("5");
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(toggles()[1]));
    press("5");
    fireEvent.click(inOpen().getByRole("button", { name: /^Behåll/ }));
    expect(sent(server)).toHaveLength(1);
  });

  it("waits in a row to check until its text is there, and then a little longer", async () => {
    const { server } = await open();
    const { answer, hold } = heldDetail(server);
    hold();
    press("a");
    await waitFor(() => expect(openRow()).toBeTruthy());
    await pass(2_000);
    press("a");
    press("r");
    expect(sent(server)).toEqual([]);
    act(() => answer());
    await waitFor(() =>
      expect(openRow()!.textContent).toContain("Claudes bedömningar"),
    );
    await pass(400);
    press("a");
    expect(sent(server)).toEqual([]);
    await pass(250);
    press("a");
    await waitFor(() => expect(sent(server)).toHaveLength(1));
  });

  it("does not take a row to check as rejected before it is opened", async () => {
    const { server } = await open();
    press("r");
    await waitFor(() => expect(openRow()).toBeTruthy());
    expect(sent(server)).toEqual([]);
  });

  it("does not take the first way to move that comes up under the pointer", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    await openHere();
    press("e");
    fireEvent.click(await screen.findByRole("button", { name: /^Flytta/ }));
    const tomorrow = await screen.findByRole("button", { name: "Imorgon" });
    fireEvent.click(tomorrow);
    expect(sent(server)).toEqual([]);
    await pass();
    fireEvent.click(tomorrow);
    await waitFor(() => expect(sent(server)).toHaveLength(1));
  });

  it("does not undo the decision it was the second half of", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    press("a");
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    const undo = await waitFor(() =>
      within(toggles()[0]!.closest("li")!).getByRole("button", {
        name: /^Ångra/,
      }),
    );
    fireEvent.click(undo);
    expect(sent(server, "undo_triage_decision")).toEqual([]);
    await pass();
    fireEvent.click(undo);
    await waitFor(() =>
      expect(sent(server, "undo_triage_decision")).toHaveLength(1),
    );
  });
});

/** Holds back the next answers to get_triage_item until `answer` is called. */
function heldDetail(server: TriageServer) {
  const handle = server.handle.bind(server);
  let waiting: (() => void)[] | undefined;
  return {
    hold: () => {
      waiting = [];
      server.handle = (name, args) => {
        const answer = handle(name, args);
        if (name !== "get_triage_item" || !waiting) return answer;
        // The transport of the tests resolves what it is given: a promise holds the answer back.
        return new Promise((done) => waiting!.push(() => done(answer)));
      };
    },
    answer: () => {
      waiting?.forEach((done) => done());
      waiting = undefined;
    },
  };
}

describe("a move by an App Tool", () => {
  it("is seen: the row has the focus and a press counts only once it has stood", async () => {
    const { server, registry } = await open();
    const shown: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push(this);
    };
    try {
      await toChapter(/Redan besvarade/);
      const row = server.chapters[1]!.rows[6]!;
      await act(() =>
        registry.call("open_triage_row", { item_id: row.item_id }),
      );
      await waitFor(() => expect(document.activeElement).toBe(toggles()[6]));
      expect(shown).toContain(toggles()[6]!.closest("li"));
      press("a");
      expect(sent(server)).toEqual([]);
      await pass();
      press("a");
      await waitFor(() =>
        expect(sent(server)[0]).toMatchObject({ item_id: row.item_id }),
      );
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it.each<[string, (server: TriageServer) => Promise<void> | void]>([
    [
      "a form",
      async () => {
        press("e");
        await screen.findByRole("group", { name: "Ändra till" });
        press("7");
        await screen.findByLabelText("Annan dag");
      },
    ],
    [
      "the choices",
      async () => {
        press("e");
        await screen.findByRole("group", { name: "Ändra till" });
      },
    ],
    [
      "a sheet",
      async () => {
        press("e");
        await screen.findByRole("group", { name: "Ändra till" });
        press("4");
        await pass();
        fireEvent.click(await screen.findByRole("button", { name: "Välj" }));
        await screen.findByRole("searchbox");
      },
    ],
    [
      "a decision on its way",
      (server: TriageServer) => {
        const handle = server.handle.bind(server);
        server.handle = (name, args) =>
          name === "decide_triage_item"
            ? new Promise(() => undefined)
            : handle(name, args);
        press("a");
      },
    ],
  ])("waits while the owner is in %s", async (_name, begin) => {
    const { server, registry } = await open();
    await toChapter(/Redan besvarade/);
    await openHere();
    await begin(server);
    await pass();
    const at = document.activeElement;
    const standing = openRow();
    const calls: [string, object][] = [
      ["open_triage_row", { item_id: server.chapters[1]!.rows[3]!.item_id }],
      ["go_to_triage_chapter", { chapter: "stays" }],
      ["open_next_triage_check", {}],
    ];
    for (const [name, args] of calls) {
      const answer = await act(() => registry.call(name, args));
      expect(JSON.stringify(answer)).toMatch(/busy/);
    }
    expect(openRow()).toBe(standing);
    expect(document.activeElement).toBe(at);
  });
});

describe("keys in what lies over the review", () => {
  it("stay in the sheet: r on a hit rejects nothing and an arrow keeps the form", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    await openHere();
    press("e");
    await screen.findByRole("group", { name: "Ändra till" });
    press("4");
    await pass();
    fireEvent.click(await screen.findByRole("button", { name: "Välj" }));
    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "boat" },
    });
    const hit = await screen.findByRole("button", { name: /Paint the boat/ });
    act(() => hit.focus());
    await pass();
    for (const name of ["r", "a", "ArrowDown", "ArrowRight", "j"]) press(name);
    // And with the focus lost from it.
    for (const name of ["r", "a", "j"]) press(name, document.body);
    expect(sent(server)).toEqual([]);
    expect(hit.isConnected).toBe(true);
  });

  it("stay in the question about ending the review", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    fireEvent.click(await screen.findByRole("button", { name: "Granskning" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Avbryt granskningen" }),
    );
    const no = await screen.findByRole("button", { name: "Fortsätt" });
    await pass();
    press("a", no);
    press("a", document.body);
    expect(sent(server)).toEqual([]);
    press("Escape", no);
    await waitFor(() => expect(no.isConnected).toBe(false));
  });
});

describe("a decision whose answer was lost", () => {
  it("can be undone when it turns out to be saved, and U takes that one", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    press("a");
    await waitFor(() => expect(document.activeElement).toBe(toggles()[1]));
    await pass();
    server.loseNextAnswer = true;
    press("a");
    await screen.findByText("Ingen kontakt med Sidekick");
    server.offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    await waitFor(() => expect(document.activeElement).toBe(toggles()[2]));
    const [first, second] = server.chapters[1]!.rows;
    const bar = document.querySelector(".sk-receipt")!;
    expect(bar.textContent).toContain(second!.task.title);
    await pass();
    press("u");
    await waitFor(() => expect(second!.state).toBe("proposed"));
    expect(first!.state).toBe("approved");
  });
});

describe("O", () => {
  it("opens the row before the link, so its title and address have been shown", async () => {
    const { transport } = await open();
    await toChapter(/Redan besvarade/);
    press("o");
    await waitFor(() => expect(openRow()).toBeTruthy());
    press("o");
    expect(transport.openLink).not.toHaveBeenCalled();
    expect(openRow()!.textContent).toContain("mail.example.com");
    await pass();
    press("o");
    expect(transport.openLink).toHaveBeenCalledTimes(1);
  });
});

describe("what is told and read again", () => {
  it("announces a saved decision once", async () => {
    await open();
    await toChapter(/Redan besvarade/);
    press("a");
    await waitFor(() => expect(document.activeElement).toBe(toggles()[1]));
    const told = screen
      .getAllByRole("status")
      .map((one) => one.textContent)
      .join("|");
    expect(told.match(/Klar: /g)).toHaveLength(1);
    expect(told).toContain("Nästa: ");
  });

  it("keeps a decision under the chapter it was made in when the owner goes on", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    const row = server.chapters[1]!.rows[0]!;
    let answer!: () => void;
    const handle = server.handle.bind(server);
    server.handle = (name, args) => {
      const now = handle(name, args);
      return name === "decide_triage_item"
        ? new Promise((done) => (answer = () => done(now)))
        : now;
    };
    press("a");
    press("]");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 3 }).textContent).toMatch(
        /del 2/,
      ),
    );
    act(() => answer());
    await pass();
    press("u");
    await waitFor(() =>
      expect(document.activeElement!.textContent).toContain(row.task.title),
    );
    expect(screen.getByRole("heading", { level: 3 }).textContent).toMatch(
      /del 1/,
    );
  });

  it("reads the open row's text again when its task changed", async () => {
    const { server, rerender } = await open();
    await openHere();
    server.notes.set(server.rows[0]!.item_id, "A line added elsewhere");
    rerender({ refreshKey: 1 });
    expect(await screen.findByText("A line added elsewhere")).toBeTruthy();
  });

  it("reads the row again when its ticket was refused, so the next press counts", async () => {
    const { server } = await open();
    await toChapter(/Redan besvarade/);
    const handle = server.handle.bind(server);
    let refuse = true;
    server.handle = (name, args) => {
      if (name !== "decide_triage_item" || !refuse) return handle(name, args);
      refuse = false;
      return {
        isError: true,
        structuredContent: { code: "forbidden", reason: "app_only" },
      };
    };
    press("a");
    expect(
      (await screen.findAllByText(/gick inte att spara härifrån/)).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(sent(server, "get_triage_item")).toHaveLength(1),
    );
    await pass();
    press("a");
    await waitFor(() => expect(server.run!.approved).toBe(1));
  });
});
