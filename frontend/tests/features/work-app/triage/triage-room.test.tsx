import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { UnsavedGuardContext } from "@/features/mcp-apps/unsaved-guard";
import { WorkRoom } from "@/features/work-app/room";

import { TriageServer } from "../../../fixtures/triage-server";
import { openTriage, transportOver } from "../../../helpers/triage-room";

// The review in jsdom (one column) over a made-up server that remembers decisions. Not a real host.

afterEach(cleanup);

// Every look at the clock is a second later: these presses all come when the row has stood long enough
// (triage-press.test.tsx has the ones that do not).
let clock = 0;
beforeAll(() => {
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 1_000));
});
afterAll(() => vi.restoreAllMocks());

const key = (name: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: name,
    ...init,
  });
const toggles = () => [
  ...document.querySelectorAll<HTMLElement>("[data-triage-toggle]"),
];
const shown = async () =>
  waitFor(() => {
    expect(toggles().length).toBeGreaterThan(0);
    return toggles();
  });
const sent = (server: TriageServer, name = "decide_triage_item") =>
  server.calls.filter((call) => call.name === name).map((call) => call.args);
const openRow = () =>
  document.querySelector<HTMLElement>("[data-triage-row][data-open]");

async function open(
  kind: ConstructorParameters<typeof TriageServer>[0],
  props?: Parameters<typeof openTriage>[1],
) {
  const opened = await openTriage(new TriageServer(kind), props);
  if (kind === "ready" || kind === "mixed") {
    const [first] = await shown();
    first!.focus();
  }
  return opened;
}
/** A row to check is decided once its text is there. */
const textRead = () =>
  waitFor(() =>
    expect(openRow()?.textContent).toContain("Claudes bedömningar"),
  );
/** Asks for the choices of "change" on the row the review stands on. */
const choices = async () => {
  key("e");
  return screen.findByRole("group", { name: "Ändra till" });
};
const chapter = async (name: RegExp) => {
  key("]");
  await waitFor(() =>
    expect(screen.getByRole("heading", { level: 3, name })).toBeTruthy(),
  );
  await waitFor(() => expect(document.activeElement).toBe(toggles()[0]));
};

describe("the keys of the review", () => {
  it("walk the rows with j, k and the arrows, and open with Space", async () => {
    await open("ready");
    const list = toggles();
    key("j");
    await waitFor(() => expect(document.activeElement).toBe(list[1]));
    key("ArrowDown");
    await waitFor(() => expect(document.activeElement).toBe(list[2]));
    key("k");
    await waitFor(() => expect(document.activeElement).toBe(list[1]));
    act(() => document.body.focus());
    key("j");
    expect(openRow()).toBeNull();
  });

  it("open a row to check before it can be approved", async () => {
    const { server } = await open("ready");
    key("a");
    await textRead();
    expect(sent(server)).toEqual([]);
    key("a");
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    expect(sent(server)[0]).toMatchObject({ decision: "approve" });
  });

  it("decide, go to the next row and take back", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    const [first, second] = toggles();
    key("a");
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(first!.closest("li")!.textContent).toContain("Klar");
    await choices();
    key("2");
    await waitFor(() => expect(sent(server)).toHaveLength(2));
    expect(sent(server)[1]).toMatchObject({
      decision: "change",
      final_verdict: "drop",
    });
    await waitFor(() => expect(document.activeElement).toBe(toggles()[2]));
    key("u");
    await waitFor(() => expect(document.activeElement).toBe(toggles()[1]));
    expect(server.run).toMatchObject({ approved: 1, changed: 0 });
  });

  it("send one decision for a held key, and none while one is on its way", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    key("a");
    key("a", { repeat: true });
    key("r");
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(toggles()[1]));
    expect(server.run!.rejected).toBe(0);
  });

  it("have the arrows beside the brackets for a chapter", async () => {
    await open("ready");
    key("ArrowRight");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 3 }).textContent).toMatch(
        /Redan besvarade/,
      ),
    );
    key("ArrowLeft");
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 3 }).textContent).toBe(
        "Kontrollera själv",
      ),
    );
  });

  it("do nothing while a field has the focus", async () => {
    const { server } = await open("ready");
    key(" ");
    fireEvent.click(toggles()[0]!);
    await textRead();
    await choices();
    key("7");
    const day = await screen.findByLabelText("Annan dag");
    act(() => day.focus());
    key("r");
    key("a");
    key("1");
    expect(sent(server)).toEqual([]);
    expect(day.isConnected).toBe(true);
  });
});

describe("a habit from the Agenda", () => {
  it("decides nothing: x is not a key here, nor a digit before the choices are out", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    const standing = toggles()[0];
    const before = document.querySelector(".triage")!.textContent;
    const press = () => {
      for (const pressed of ["x", "1", "2", "3", "4", "7"]) key(pressed);
    };
    press();
    // Nor on an opened row, while "Ändra" is folded.
    fireEvent.click(standing!);
    await waitFor(() => expect(openRow()).toBeTruthy());
    press();
    expect(screen.queryByRole("group", { name: "Ändra till" })).toBeNull();
    fireEvent.click(standing!);
    await waitFor(() => expect(openRow()).toBeNull());
    expect(sent(server)).toEqual([]);
    expect(document.activeElement).toBe(standing);
    expect(document.querySelector(".triage")!.textContent).toBe(before);
  });

  it("finds the digits once e has the choices out, and e folds them again", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    await choices();
    key("e");
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Ändra till" })).toBeNull(),
    );
    key("5");
    expect(sent(server)).toEqual([]);
    await choices();
    key("5");
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    expect(sent(server)[0]).toMatchObject({ final_verdict: "keep" });
  });
});

it.each([
  ["2", "drop", false],
  ["5", "keep", true],
])(
  "offers the Task's page after choice %s (%s): %s",
  async (digit, verdict, offered) => {
    const { server } = await open("ready", { onNavigate: vi.fn() });
    await chapter(/Redan besvarade/);
    const id =
      toggles()[0]!.closest<HTMLElement>("[data-triage-row]")!.dataset
        .triageRow!;
    const row = () =>
      document.querySelector<HTMLElement>(`[data-triage-row="${id}"]`)!;
    await choices();
    expect(
      screen.getByRole("button", { name: "Öppna uppgiften" }),
    ).toBeTruthy();
    key(digit);
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    expect(sent(server)[0]).toMatchObject({ final_verdict: verdict });
    // The review went on to the next row; go back to this one.
    await waitFor(() => expect(row().hasAttribute("data-open")).toBe(false));
    fireEvent.click(row().querySelector("[data-triage-toggle]")!);
    await waitFor(() => expect(row().textContent).toContain("Din uppgift"));
    expect(row().textContent.includes("Öppna uppgiften")).toBe(offered);
  },
);

describe("a choice that needs more", () => {
  it("saves waiting with the person and the day chosen", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    await choices();
    key("6");
    fireEvent.click(await screen.findByRole("button", { name: "Välj" }));
    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "Robin" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /Robin/ }));
    fireEvent.change(await screen.findByLabelText("Följ upp"), {
      target: { value: "2027-01-15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sätt som väntar" }));
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    expect(sent(server)[0]).toMatchObject({
      decision: "change",
      final_verdict: "waiting",
      waiting_contact_id: "contact-robin",
      follow_up_on: "2027-01-15",
    });
  });

  it("saves a move to the day chosen, and to none before that", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    await choices();
    key("7");
    const move = await screen.findByRole("button", { name: "Flytta" });
    expect(move).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Annan dag"), {
      target: { value: "2027-01-15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Flytta" }));
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    expect(sent(server)[0]).toMatchObject({
      decision: "change",
      final_verdict: "move",
      when: "2027-01-15",
    });
  });
});

describe("a merge", () => {
  it("chooses nothing for the owner, and cannot be sent empty", async () => {
    const { server } = await open("ready");
    fireEvent.click(toggles()[0]!);
    await textRead();
    await choices();
    key("4");
    const merge = await screen.findByRole("button", { name: "Slå ihop" });
    expect(merge).toHaveProperty("disabled", true);
    expect(screen.getByText("Ingen uppgift vald")).toBeTruthy();
    expect(screen.getByText(/arkiveras\. Inget flyttas över/)).toBeTruthy();
    fireEvent.click(merge);
    expect(sent(server)).toEqual([]);
  });

  it("starts on the Task Claude proposed, for the owner to confirm", async () => {
    const { server } = await open("ready");
    const at = server.rows.findIndex((row) => row.proposal?.merge_into);
    const row = server.rows[at]!;
    fireEvent.click(toggles()[at]!);
    await textRead();
    await choices();
    key("4");
    fireEvent.click(await screen.findByRole("button", { name: "Slå ihop" }));
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    expect(sent(server)[0]).toMatchObject({
      final_verdict: "merge",
      merge_into_task_id: row.proposal!.merge_into!.task_id,
    });
  });
});

describe("a row that cannot be decided", () => {
  it("says why and sends nothing", async () => {
    const { server } = await open("mixed");
    fireEvent.click(toggles()[2]!);
    expect(
      await screen.findByText(/har ändrats sedan Claude läste den/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Avslå/ })).toBeNull();
    key("r");
    key("e");
    key("1");
    expect(sent(server)).toEqual([]);
  });

  it("offers the choices on a question, not an approval", async () => {
    await open("mixed");
    fireEvent.click(toggles()[1]!);
    const choices = await screen.findByRole("group", { name: "Ändra till" });
    expect(within(choices).getAllByRole("button")).toHaveLength(7);
    expect(screen.queryByRole("button", { name: /Godkänn/ })).toBeNull();
  });
});

it("asks before leaving with a choice that is filled in and not saved", async () => {
  const server = new TriageServer("ready");
  const { transport } = transportOver(server);
  const initial = await transport.call("get_triage_run", {});
  const held = new Set<string>();
  const set = (_layer: string, token: string, dirty: boolean) =>
    void (dirty ? held.add(token) : held.delete(token));
  render(
    <UnsavedGuardContext.Provider value={{ layer: "triage", set }}>
      <WorkRoom
        transport={transport}
        mode="full"
        view="triage"
        initial={initial}
        resultId={1}
        active
      />
    </UnsavedGuardContext.Provider>,
  );
  (await shown())[0]!.focus();
  await chapter(/Redan besvarade/);
  fireEvent.click(toggles()[0]!);
  await textRead();
  for (const [digit, field] of [
    ["7", "Annan dag"],
    ["6", "Följ upp"],
  ] as const) {
    await choices();
    key(digit);
    const day = await screen.findByLabelText(field);
    expect(held.size).toBe(0);
    fireEvent.change(day, { target: { value: "2030-05-02" } });
    expect(held.size).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Tillbaka" }));
    expect(held.size).toBe(0);
    fireEvent.click(toggles()[0]!);
    fireEvent.click(toggles()[0]!);
    await textRead();
  }
});

describe("when the contact is lost", () => {
  it("shows it, refuses decisions and says whether the last one got through", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    server.loseNextAnswer = true;
    key("a");
    expect(await screen.findByText("Ingen kontakt med Sidekick")).toBeTruthy();
    expect(toggles()[0]!.closest("li")!.dataset.state).toBe("proposed");
    key("r");
    expect(sent(server)).toHaveLength(1);
    server.offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    await waitFor(() =>
      expect(screen.queryByText("Ingen kontakt med Sidekick")).toBeNull(),
    );
    expect(toggles()[0]!.closest("li")!.dataset.state).toBe("approved");
  });
});

describe("a row's text that got no answer", () => {
  const poll = () => act(() => void window.dispatchEvent(new Event("focus")));
  const failed = "Uppgiftens text kunde inte hämtas";
  /** The order of the answers is the test's: each read of a row's text waits for its own word. */
  function byHand(server: TriageServer) {
    const handle = server.handle.bind(server);
    const waiting: ((lost: boolean) => void)[] = [];
    server.handle = (name, args) =>
      name === "get_triage_item"
        ? new Promise((done) =>
            waiting.push((lost) =>
              done(lost ? { isError: true } : handle(name, args)),
            ),
          )
        : handle(name, args);
    return async (lost: boolean) => {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
      await act(async () => {
        waiting.shift()!(lost);
        await Promise.resolve();
      });
    };
  }

  it("is read again by itself when the contact is back", async () => {
    const { server } = await open("ready");
    const next = byHand(server);
    fireEvent.click(toggles()[0]!);
    await next(true);
    expect(await screen.findByText(failed)).toBeTruthy();
    // The rest of the review was never without an answer, and the text is still fetched.
    poll();
    await next(false);
    await textRead();
    expect(screen.queryByText(failed)).toBeNull();
    await waitFor(() =>
      expect(screen.queryByText("Ingen kontakt med Sidekick")).toBeNull(),
    );
  });

  it("is read again also when its failure is told after the contact is back", async () => {
    const { server } = await open("ready");
    const next = byHand(server);
    fireEvent.click(toggles()[0]!);
    server.offline = true;
    poll();
    expect(await screen.findByText("Ingen kontakt med Sidekick")).toBeTruthy();
    server.offline = false;
    poll();
    await waitFor(() =>
      expect(screen.queryByText("Ingen kontakt med Sidekick")).toBeNull(),
    );
    await next(true);
    await next(false);
    await textRead();
    expect(screen.queryByText("Ingen kontakt med Sidekick")).toBeNull();
  });
});

describe("a text that never gets an answer", () => {
  const failed = "Uppgiftens text kunde inte hämtas";

  it("stays with its own row, which can ask again", async () => {
    const { server } = await open("ready");
    const handle = server.handle.bind(server);
    let reads = 0;
    let answers = false;
    server.handle = (name, args) => {
      if (name !== "get_triage_item" || answers) return handle(name, args);
      // The first read times out; every later one is left hanging.
      return reads++ === 0 ? { isError: true } : new Promise(() => {});
    };
    fireEvent.click(toggles()[0]!);
    expect(await screen.findByText(failed)).toBeTruthy();
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    expect(screen.queryByText("Ingen kontakt med Sidekick")).toBeNull();
    answers = true;
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    await textRead();
    expect(screen.queryByText(failed)).toBeNull();
  });
});

describe("a conflict", () => {
  it("reads the row again and says it, without deciding", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    const row = server.chapters[1]!.rows[0]!;
    row.digest = "f".repeat(64);
    row.version += 1;
    key("a");
    await waitFor(() =>
      expect(sent(server, "get_triage_item").at(-1)).toEqual({
        item_id: row.item_id,
      }),
    );
    expect(server.run!.approved).toBe(0);
    await waitFor(() => key("a"));
    await waitFor(() => expect(server.run!.approved).toBe(1));
  });

  it("shows the Task's text as it is now on a row that became stale", async () => {
    const { server } = await open("ready");
    await chapter(/Redan besvarade/);
    const row = server.chapters[1]!.rows[0]!;
    server.notes.set(row.item_id, "As it was");
    fireEvent.click(toggles()[0]!);
    expect(await screen.findByText("As it was")).toBeTruthy();
    server.notes.set(row.item_id, "As it is now");
    Object.assign(row, { stale: true, blocked: "stale" });
    row.version += 1;
    key("a");
    expect(await screen.findByText("As it is now")).toBeTruthy();
    expect(screen.queryByText("As it was")).toBeNull();
  });
});

describe("the states of a run", () => {
  it("tell what to say to Claude when there is none", async () => {
    const sendMessage = vi.fn().mockResolvedValue(true);
    await openTriage(new TriageServer("none"), { sendMessage });
    fireEvent.click(
      screen.getByRole("button", { name: /Gå igenom mina öppna uppgifter/ }),
    );
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("show how far an investigation has come", async () => {
    await open("investigating");
    expect(screen.getByText("Claude går igenom dina uppgifter")).toBeTruthy();
    expect(screen.getByText(/av 37 genomgångna/)).toBeTruthy();
  });

  it("let the owner alone end an investigation early, told what is left out", async () => {
    const server = new TriageServer("investigating");
    server.run!.not_investigated = 12;
    await openTriage(server);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Börja granska nu (12 inte genomgångna)",
      }),
    );
    await shown();
    expect(sent(server, "finish_triage_run")).toHaveLength(1);
    expect(sent(server, "finish_triage_run")[0]).toMatchObject({ to: "ready" });
    expect(screen.getByText(/12 uppgifter hann inte bedömas/)).toBeTruthy();
  });

  it("offer no early end before anything is investigated", async () => {
    await open("investigating");
    expect(screen.queryByRole("button", { name: /Börja granska/ })).toBeNull();
  });

  it.each([
    ["closed", "Granskningen är avslutad"],
    ["cancelled", "Granskningen avbröts"],
    ["expired", "Granskningen har gått ut"],
  ] as const)("tell of a run that is %s", async (state, text) => {
    const server = new TriageServer("ready");
    server.run!.state = state;
    await openTriage(server);
    expect(screen.getByText(text)).toBeTruthy();
    expect(toggles()).toHaveLength(0);
  });

  it("tell when the text is erased", async () => {
    const server = new TriageServer("ready");
    Object.assign(server.run!, { state: "closed", text_erased: true });
    await openTriage(server);
    expect(screen.getByText(/Texten är raderad/)).toBeTruthy();
  });

  it("offer nothing to decide where the host has no tickets", async () => {
    const server = new TriageServer();
    const transport = {
      ...transportOver(server).transport,
      holdsDecision: undefined,
    };
    await openTriage(server, { transport });
    const [first] = await shown();
    fireEvent.click(first!);
    expect(screen.queryByRole("button", { name: /Avslå/ })).toBeNull();
  });
});

describe("the App Tools", () => {
  it("read and move the view, and decide nothing", async () => {
    const { server, registry } = await open("ready");
    const names = registry.list().map((tool) => tool.name);
    expect(names).toEqual([
      "current_triage_row",
      "open_triage_row",
      "go_to_triage_chapter",
      "open_next_triage_check",
    ]);
    const call = (name: string, args = {}) =>
      act(() => registry.call(name, args));
    expect((await call("open_next_triage_check")).structuredContent).toEqual({
      opened: server.rows[0]!.item_id,
    });
    await call("open_triage_row", { item_id: server.rows[3]!.item_id });
    const now = await call("current_triage_row");
    expect(now.structuredContent).toMatchObject({
      item_id: server.rows[3]!.item_id,
      open: true,
      left: 120,
    });
    await call("go_to_triage_chapter", { chapter: "stays" });
    expect((await call("current_triage_row")).structuredContent).toMatchObject({
      chapter: "stays:1",
    });
    await call("open_triage_row", { item_id: "made-up" });
    expect(
      server.calls.every((one) => !/decide|undo|finish/.test(one.name)),
    ).toBe(true);
    const told = JSON.stringify(now);
    for (const row of server.rows) expect(told).not.toContain(row.task.title);
  });
});

it("draws a row whose risk it has no words for, without a gap", async () => {
  const server = new TriageServer("ready");
  const [row] = server.rows;
  // A newer server may send a flag this app has never heard of.
  const newer = "from_a_newer_server" as "judged_once";
  row!.signals = [
    { flag: "judged_once", points: 3 },
    { flag: newer, points: 3 },
  ];
  await openTriage(server);
  const [first] = await shown();
  expect(first!.textContent).toContain("Claude har bara bedömt den en gång");
  expect(first!.textContent).not.toMatch(/undefined|·\s*$|from_a_newer/);
  fireEvent.click(first!);
  await waitFor(() => expect(openRow()).toBeTruthy());
  expect(openRow()!.textContent).not.toMatch(/undefined|from_a_newer/);
});

it("draws Claude's words as text, under Claude's name", async () => {
  const server = new TriageServer("ready");
  const [row] = server.rows;
  row!.proposal!.evidence = '<img src=x onerror="alert(1)"> **bold**';
  await openTriage(server);
  const [first] = await shown();
  fireEvent.click(first!);
  const text = await screen.findByText(/onerror/);
  expect(text.querySelector("img")).toBeNull();
  expect(text.closest(".triage-claude")!.textContent).toContain("Claude");
});

it("keeps the open row and the focus when Claude's work is read again", async () => {
  const { server, rerender } = await open("ready");
  fireEvent.click(toggles()[0]!);
  act(() => toggles()[0]!.focus());
  const row = server.rows[0]!;
  row.digest = "f".repeat(64);
  row.proposal!.short = "A newer reason";
  rerender({ refreshKey: 1 });
  expect(await screen.findByText(/Raden har ändrats/)).toBeTruthy();
  expect(document.activeElement).toBe(toggles()[0]);
  expect(openRow()).toBeTruthy();
  expect(screen.queryByText(/A newer reason/)).toBeNull();
  key("a");
  expect(sent(server)).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Visa det nya" }));
  expect((await screen.findAllByText(/A newer reason/)).length).toBeGreaterThan(
    0,
  );
});

describe("a run that Claude begins after one that has ended", () => {
  /** The next poll comes at once when the window takes the focus. */
  const poll = () => act(() => void window.dispatchEvent(new Event("focus")));
  const closed = () => {
    const server = new TriageServer("ready");
    server.run!.state = "closed";
    return server;
  };
  const offer = () => screen.findByRole("button", { name: "Öppna den" });

  it("takes its place when the owner is in the middle of nothing", async () => {
    const server = closed();
    await openTriage(server);
    expect(screen.getByText("Granskningen är avslutad")).toBeTruthy();
    server.begin("ready");
    poll();
    await shown();
    expect(screen.queryByText("Granskningen är avslutad")).toBeNull();
    expect(screen.queryByRole("button", { name: "Öppna den" })).toBeNull();
    expect(
      screen.getAllByRole("status").map((one) => one.textContent),
    ).toContain("En nyare granskning visas");
  });

  it("is found also when the old one ended in the same moment", async () => {
    const { server } = await open("ready");
    server.run!.state = "closed";
    server.begin("ready");
    poll();
    await waitFor(() =>
      expect(toggles()[0]?.closest("li")?.getAttribute("data-triage-row")).toBe(
        server.rows[0]!.item_id,
      ),
    );
  });

  it("is offered while a row of the old one is open, which stays as it is", async () => {
    const server = closed();
    server.run!.approved = 1;
    await openTriage(server);
    fireEvent.click(screen.getByRole("button", { name: "Se besluten" }));
    const [first] = await shown();
    fireEvent.click(first!);
    await waitFor(() => expect(openRow()).toBeTruthy());
    const id = openRow()!.getAttribute("data-triage-row");
    server.begin("ready");
    poll();
    const button = await offer();
    expect(openRow()!.getAttribute("data-triage-row")).toBe(id);
    button.focus();
    fireEvent.click(button);
    await waitFor(() =>
      expect(toggles()[0]?.closest("li")?.getAttribute("data-triage-row")).toBe(
        server.rows[0]!.item_id,
      ),
    );
    expect(openRow()).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 2 }),
    );
  });

  it("is offered while the last decision can still be undone", async () => {
    const { server } = await open("ready");
    const row = server.rows[0]!;
    fireEvent.click(toggles()[0]!);
    await textRead();
    key("a");
    await screen.findByRole("button", { name: "Ångra" });
    expect(sent(server)[0]).toMatchObject({ item_id: row.item_id });
    server.run!.state = "closed";
    server.begin("ready");
    poll();
    await offer();
    expect(screen.getByRole("button", { name: "Ångra" })).toBeTruthy();
  });

  /** Claude opens the run it has just begun: a new result reaches the same view. */
  async function claudeOpens(
    opened: Pick<
      Awaited<ReturnType<typeof openTriage>>,
      "server" | "transport" | "rerender"
    >,
  ) {
    opened.server.begin("ready");
    const initial = await opened.transport.call("get_triage_run", {});
    act(() => opened.rerender({ initial, resultId: 2 }));
  }

  it("is offered when Claude opens it while a decision is in hand", async () => {
    const opened = await open("ready");
    fireEvent.click(toggles()[0]!);
    await textRead();
    const id = openRow()!.getAttribute("data-triage-row");
    await claudeOpens(opened);
    expect(await offer()).toBeTruthy();
    expect(openRow()?.getAttribute("data-triage-row")).toBe(id);
  });

  it("is shown when Claude opens it and nothing is in hand", async () => {
    const opened = await open("ready");
    await claudeOpens(opened);
    await waitFor(() =>
      expect(toggles()[0]?.closest("li")?.getAttribute("data-triage-row")).toBe(
        opened.server.rows[0]!.item_id,
      ),
    );
    expect(screen.queryByRole("button", { name: "Öppna den" })).toBeNull();
  });

  it("is shown when Claude opens it after a result that failed", async () => {
    const opened = await openTriage(new TriageServer("ready"), {
      initial: { isError: true },
      initialError: true,
    });
    await claudeOpens(opened);
    await shown();
  });

  it("does not take the place of an ended run that was asked for by its id", async () => {
    const server = closed();
    await openTriage(server, {
      toolArgs: { tool: "get_triage_run", id: server.run!.id },
    });
    server.begin("ready");
    poll();
    await offer();
    expect(screen.getByText("Granskningen är avslutad")).toBeTruthy();
  });
});
