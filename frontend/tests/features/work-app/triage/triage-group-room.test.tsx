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

import type { Surface } from "@/features/mcp-apps/group-surface";
import { TriageServer } from "../../../fixtures/triage-server";
import { openTriage } from "../../../helpers/triage-room";

// Approving many rows at once, against the made-up server. The clock is moved by hand, as in triage-press.

let ahead = 0;
beforeAll(() => {
  vi.spyOn(performance, "now").mockImplementation(() => (ahead += 0.001));
});
afterAll(() => vi.restoreAllMocks());
beforeEach(() => {
  ahead += 10_000;
});
afterEach(cleanup);

const pass = (ms = 700) =>
  act(async () => {
    ahead += ms;
    await new Promise((done) => setTimeout(done, 0));
  });
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const noButton = (name: RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const heading = (name: RegExp | string) =>
  screen.findByRole("heading", { level: 3, name });
const sent = (server: TriageServer, name = "approve_triage_group") =>
  server.calls.filter((call) => call.name === name).map((call) => call.args);
const text = () => document.querySelector(".triage")!.textContent;
const rowOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-triage-row="${id}"]`)!;

/** The review on its second section: 25 rows that Claude found answered. */
async function open(
  server = new TriageServer(),
  surface: Surface | (() => Surface) = "desktop",
) {
  const opened = await openTriage(server, {}, surface);
  await waitFor(() =>
    expect(document.querySelector("[data-triage-toggle]")).toBeTruthy(),
  );
  fireEvent.keyDown(document.body, { key: "]" });
  await heading(/Redan besvarade/);
  await waitFor(() => expect(text()).not.toContain("Inga uppgifter"));
  await waitFor(() =>
    expect(document.querySelector("[data-triage-toggle]")).toBeTruthy(),
  );
  await pass();
  return { ...opened, rows: server.chapters[1]!.rows };
}
async function look() {
  fireEvent.click(button(/^Godkänn de \d+$/));
  await heading(/^Godkänn \d+ tillsammans$/);
  await waitFor(() => expect(text()).not.toContain("Exemplen måste"));
  await pass();
}
async function ask() {
  await look();
  fireEvent.click(button("Gå vidare"));
  await heading(/^Godkänna \d+ uppgifter\?$/);
  await pass();
}
async function approve() {
  await ask();
  fireEvent.click(button(/^Ja, godkänn/));
}

describe("the way in", () => {
  it("is offered on a computer, with what would happen beside the button", async () => {
    const server = new TriageServer();
    const { rows } = server.chapters[1]!;
    rows[0]!.proposal!.verdict = "merge";
    rows[1]!.proposal!.verdict = "let_go";
    rows[2]!.score = 5;
    await open(server);
    expect(button("Godkänn de 24")).toBeTruthy();
    expect(text()).toContain(
      "22 blir klara, 1 släpps och arkiveras, 1 slås ihop. 1 är inte med",
    );
  });

  it("is not there anywhere else, and the server is asked as such", async () => {
    const { server } = await open(undefined, "other");
    noButton(/^Godkänn de/);
    const asked = sent(server, "get_triage_chapter");
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((args) => args.surface === "other")).toBe(true);
  });

  it("is never there among the rows to check", async () => {
    await openTriage(new TriageServer(), {}, "desktop");
    await heading("Kontrollera själv");
    await waitFor(() =>
      expect(document.querySelector("[data-triage-toggle]")).toBeTruthy(),
    );
    noButton(/^Godkänn de/);
  });

  it("follows the rows decided one by one", async () => {
    const { server } = await open();
    fireEvent.keyDown(document.body, { key: "a" });
    await waitFor(() => expect(button("Godkänn de 24")).toBeTruthy());
    await pass();
    await look();
    expect(await heading("Godkänn 24 tillsammans")).toBeTruthy();
    expect(server.rows.filter((row) => row.outcome)).toHaveLength(1);
  });
});

describe("before it is approved", () => {
  it("shows three examples in full and every row by name, and names the rows left out", async () => {
    const server = new TriageServer();
    const all = server.chapters[1]!.rows;
    const [unsure, stale] = [all[3]!, all[5]!];
    unsure.score = 4;
    unsure.signals = [{ flag: "says_still_open", points: 3 }];
    stale.stale = true;
    stale.blocked = "stale";
    await open(server);
    await look();
    const examples = document.querySelectorAll<HTMLElement>(
      "[data-triage-example]",
    );
    expect(examples).toHaveLength(3);
    for (const one of examples) {
      expect(one.textContent).toContain("Din uppgift");
      expect(one.textContent).toContain("A synthetic summary");
    }
    const list = within(screen.getByRole("list", { name: "Alla 23" }));
    expect(
      list
        .getAllByRole("listitem")
        .map((one) => one.querySelector(".triage-row__title")!.textContent),
    ).toEqual(
      all
        .filter((row) => row !== unsure && row !== stale)
        .map((row) => row.task.title),
    );
    expect(list.getAllByText("Klar")).toHaveLength(23);
    const out = screen.getByRole("list", { name: "Inte med (2)" }).textContent;
    expect(out).toContain(unsure.task.title);
    expect(out).toContain("Källan tyder på att den är öppen");
    expect(out).toContain(stale.task.title);
    expect(out).toContain("har ändrats sedan Claude läste den");
  });

  it("says when several of the chapter were rejected, both times", async () => {
    const server = new TriageServer();
    for (const row of server.chapters[1]!.rows.slice(0, 2))
      row.state = "rejected";
    await open(server);
    await look();
    expect(text()).toContain("Du har avslagit flera");
    fireEvent.click(button("Gå vidare"));
    await heading(/^Godkänna/);
    expect(text()).toContain("Du har avslagit flera");
  });

  it("does not go on before the examples are there, and offers one that failed again", async () => {
    const server = new TriageServer();
    const answer = server.handle.bind(server);
    let fail = true;
    vi.spyOn(server, "handle").mockImplementation((name, args) =>
      name === "get_triage_item" && fail
        ? { isError: true, structuredContent: { code: "unavailable" } }
        : answer(name, args),
    );
    await open(server);
    fireEvent.click(button(/^Godkänn de/));
    await heading(/tillsammans$/);
    await screen.findAllByText("Uppgiftens text kunde inte hämtas");
    await pass();
    expect(button("Gå vidare").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button("Gå vidare"));
    expect(await heading(/tillsammans$/)).toBeTruthy();
    fail = false;
    for (const again of screen.getAllByRole("button", { name: /Försök igen/ }))
      fireEvent.click(again);
    await waitFor(() =>
      expect(button("Gå vidare").getAttribute("aria-disabled")).toBeNull(),
    );
  });

  it("asks a second time, by verdict, and sends what was shown", async () => {
    const server = new TriageServer();
    const { rows } = server.chapters[1]!;
    for (const row of rows.slice(0, 5)) row.proposal!.verdict = "drop";
    for (const row of rows.slice(5, 7)) row.proposal!.verdict = "merge";
    await open(server);
    await ask();
    expect(sent(server)).toEqual([]);
    const effects = [...document.querySelectorAll(".triage-effects li")];
    expect(effects.map((one) => one.textContent)).toEqual([
      "18blir klara",
      "5arkiveras",
      expect.stringContaining("2slås ihopDubbletten arkiveras"),
    ]);
    fireEvent.click(button("Ja, godkänn 25"));
    await waitFor(() => expect(sent(server)).toHaveLength(1));
    const [call] = sent(server);
    expect(call).toMatchObject({
      chapter: "already_answered",
      part: 1,
      confirmed_count: 25,
      surface: "desktop",
      rows: rows.map((row) => ({
        item_id: row.item_id,
        item_digest: row.digest,
      })),
    });
    expect(call!.shown_example_ids).toHaveLength(3);
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
    expect(rows.every((row) => row.state === "approved")).toBe(true);
  });

  it("drops the second half of a double click in both steps", async () => {
    const { server } = await open();
    await look();
    const on = button("Gå vidare");
    fireEvent.click(on);
    await heading(/^Godkänna/);
    fireEvent.click(button(/^Ja, godkänn/));
    await pass(300);
    fireEvent.click(button(/^Ja, godkänn/));
    await pass(200);
    expect(sent(server)).toEqual([]);
    await pass(200);
    fireEvent.click(button(/^Ja, godkänn/));
    fireEvent.click(button(/Sparar|^Ja, godkänn/));
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
    expect(sent(server)).toHaveLength(1);
  });

  it("has no key that approves: the room's keys rest, and Escape goes back a step", async () => {
    const { server } = await open();
    await ask();
    const at = () => document.activeElement!;
    expect(at().tagName).toBe("H3");
    for (const key of ["a", "Enter", " ", "y", "j"])
      fireEvent.keyDown(at(), { key });
    await pass();
    expect(sent(server)).toEqual([]);
    expect(sent(server, "decide_triage_item")).toEqual([]);
    fireEvent.keyDown(at(), { key: "Escape" });
    await heading(/tillsammans$/);
    fireEvent.keyDown(at(), { key: "Escape" });
    await heading(/Redan besvarade/);
    await waitFor(() => expect(at()).toBe(button("Godkänn de 25")));
  });

  it("leads from a row in the list to the row itself, out of the group", async () => {
    const { rows } = await open();
    await look();
    fireEvent.click(
      within(screen.getByRole("list", { name: "Alla 25" })).getAllByRole(
        "button",
      )[4]!,
    );
    await waitFor(() =>
      expect(rowOf(rows[4]!.item_id).hasAttribute("data-open")).toBe(true),
    );
  });

  it("stands still while Claude writes, and is not approved as it was", async () => {
    const { server, rows, view, rerender } = await open();
    await ask();
    rows[2]!.digest = "f".repeat(64);
    rerender({ refreshKey: 1 });
    await screen.findByText(/Något har ändrats sedan du öppnade gruppen/);
    await pass();
    fireEvent.click(button(/^Ja, godkänn/));
    await pass();
    expect(sent(server)).toEqual([]);
    fireEvent.click(button("Visa gruppen på nytt"));
    await heading("Godkänn 25 tillsammans");
    expect(view.container.textContent).not.toContain("Något har ändrats");
  });

  it("is not approved from a device that is no longer a computer", async () => {
    let device: Surface = "desktop";
    const { server } = await open(undefined, () => device);
    await ask();
    device = "other";
    fireEvent.click(button(/^Ja, godkänn/));
    await heading(/Redan besvarade/);
    expect(text()).toContain("inget att godkänna tillsammans just nu");
    noButton(/^Godkänn de/);
    expect(sent(server)).toEqual([]);
  });
});

describe("what the server does not approve", () => {
  it("names the rows that stopped the group and why, and shows it again without them", async () => {
    const { server, rows } = await open();
    await ask();
    rows[1]!.stale = true;
    rows[1]!.blocked = "stale";
    server.stops.set(rows[4]!.item_id, "ai_run_active");
    fireEvent.click(button(/^Ja, godkänn/));
    await heading("Inget ändrades");
    expect(text()).toContain("2 rader stoppade gruppen");
    expect(text()).toContain(
      `${rows[1]!.task.title}Uppgiften har ändrats sedan Claude läste den`,
    );
    expect(text()).toContain(
      `${rows[4]!.task.title}Claude arbetar med uppgiften just nu`,
    );
    expect(rows.every((row) => row.state === "proposed")).toBe(true);
    server.stops.clear();
    await pass();
    fireEvent.click(button("Visa gruppen på nytt"));
    await heading("Godkänn 24 tillsammans");
  });

  it("sends once more when only the ticket was too old, and the group is the same", async () => {
    const { server } = await open();
    await ask();
    let refused = false;
    const answer = server.handle.bind(server);
    vi.spyOn(server, "handle").mockImplementation((name, args) => {
      if (name !== "approve_triage_group" || refused) return answer(name, args);
      refused = true;
      return {
        isError: true,
        structuredContent: { code: "forbidden", reason: "app_only" },
      };
    });
    fireEvent.click(button(/^Ja, godkänn/));
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
    expect(refused).toBe(true);
    expect(sent(server)).toHaveLength(1);
  });

  it("does not send another group in its place when the ticket was too old", async () => {
    const { server, rows } = await open();
    await ask();
    const answer = server.handle.bind(server);
    vi.spyOn(server, "handle").mockImplementation((name, args) => {
      if (name !== "approve_triage_group") return answer(name, args);
      server.calls.push({ name, args });
      rows[0]!.digest = "e".repeat(64);
      return {
        isError: true,
        structuredContent: { code: "forbidden", reason: "app_only" },
      };
    });
    fireEvent.click(button(/^Ja, godkänn/));
    await heading("Inget ändrades");
    expect(text()).toContain("Gruppen såg annorlunda ut");
    expect(sent(server)).toHaveLength(1);
  });
});

describe("an answer that never came", () => {
  /** The next call of a write is carried out, or not, and its answer is lost; every read after it gets through. */
  function lose(server: TriageServer, name: string, carriedOut: boolean) {
    const answer = server.handle.bind(server);
    let done = false;
    vi.spyOn(server, "handle").mockImplementation((tool, args) => {
      if (tool !== name || done) return answer(tool, args);
      done = true;
      if (carriedOut) void answer(tool, args);
      return { isError: true };
    });
  }

  it("is looked up at once, and a group that was approved is told as such", async () => {
    const { server } = await open();
    await ask();
    lose(server, "approve_triage_group", true);
    fireEvent.click(button(/^Ja, godkänn/));
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
    expect(text()).toContain("25 uppgifter godkända");
    expect(text()).not.toContain("Ingen kontakt");
  });

  it("says that nothing was approved only when the rows say so", async () => {
    const { server, rows } = await open();
    await ask();
    lose(server, "approve_triage_group", false);
    fireEvent.click(button(/^Ja, godkänn/));
    await waitFor(() =>
      expect(text()).toContain("Godkännandet sparades inte. Inget ändrades."),
    );
    expect(rows.every((row) => row.state === "proposed")).toBe(true);
    // The same question still stands, and the same press can be made again.
    await pass();
    fireEvent.click(button(/^Ja, godkänn/));
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
  });

  it("claims neither while the contact is gone", async () => {
    const { server } = await open();
    await ask();
    server.loseNextAnswer = true;
    fireEvent.click(button(/^Ja, godkänn/));
    await waitFor(() =>
      expect(text()).toContain(
        "Det är osäkert om ditt senaste beslut om gruppen",
      ),
    );
    expect(text()).not.toContain("Inget ändrades");
    expect(text()).not.toContain("uppgifter godkända");
    server.offline = false;
    fireEvent.click(button(/Försök igen/));
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
  });

  it("looks up an undo the same way", async () => {
    const { server, rows } = await open();
    await approve();
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
    await pass();
    lose(server, "undo_triage_decision", true);
    fireEvent.click(button("Ångra alla 25"));
    await waitFor(() =>
      expect(text()).toContain("Ångrat: 25 uppgifter är som förut"),
    );
    expect(rows.every((row) => row.state === "proposed")).toBe(true);
    expect(button("Godkänn de 25")).toBeTruthy();
  });
});

describe("taking a group back", () => {
  async function approved(server = new TriageServer()) {
    const opened = await open(server);
    await approve();
    await waitFor(() => expect(text()).toContain("25 godkända tillsammans"));
    await pass();
    return opened;
  }

  it("is done from the receipt, for all of it", async () => {
    const { rows, server } = await approved();
    fireEvent.click(button("Ångra"));
    await waitFor(() =>
      expect(rows.every((row) => row.state === "proposed")).toBe(true),
    );
    await waitFor(() => expect(button("Godkänn de 25")).toBeTruthy());
    expect(sent(server, "undo_triage_decision")).toHaveLength(1);
  });

  it("is not offered on one row, which says where it is", async () => {
    const { server, rows } = await approved();
    const row = rowOf(rows[3]!.item_id);
    expect(within(row).queryByRole("button", { name: /Ångra/ })).toBeNull();
    expect(row.textContent).toContain("Godkänd i grupp");
    fireEvent.click(row.querySelector("[data-triage-toggle]")!);
    await waitFor(() =>
      expect(row.textContent).toContain("Den går inte att ångra för sig"),
    );
    await pass();
    fireEvent.keyDown(document.body, { key: "u" });
    expect(sent(server, "undo_triage_decision")).toEqual([]);
  });

  it("names the rows it left also when the answer was lost", async () => {
    const { server, rows } = await approved();
    server.changedSince.add(rows[0]!.item_id);
    fireEvent.click(button("Ångra alla 25"));
    await waitFor(() => expect(button("Ångra de andra 24")).toBeTruthy());
    await pass();
    server.loseNextAnswer = true;
    fireEvent.click(button("Ångra de andra 24"));
    await waitFor(() => expect(text()).toContain("Det är osäkert"));
    server.offline = false;
    fireEvent.click(button(/Försök igen/));
    await waitFor(() =>
      expect(document.querySelector(".triage-met")?.textContent).toContain(
        `24 är som förut. En ligger kvar, för den har ändrats efter godkännandet.${rows[0]!.task.title}`,
      ),
    );
  });

  it("does not follow from a single key when the group was the last decision", async () => {
    const server = new TriageServer();
    server.chapters[1]!.rows[0]!.score = 5;
    await open(server);
    await approve();
    await waitFor(() => expect(text()).toContain("24 godkända tillsammans"));
    await pass();
    // The review stands on the row that was left out: it has no decision of its own to take back.
    fireEvent.keyDown(document.body, { key: "u" });
    await waitFor(() => expect(text()).toContain("inte med en tangent"));
    expect(sent(server, "undo_triage_decision")).toEqual([]);
  });

  it("changes nothing when rows changed since, names them, and can take back the others", async () => {
    const { server, rows } = await approved();
    const [first, second] = rows;
    server.changedSince.add(first!.item_id).add(second!.item_id);
    fireEvent.click(button("Ångra alla 25"));
    const note = await waitFor(() => {
      const met = document.querySelector(".triage-met");
      expect(met?.textContent).toContain(
        "Inget ångrades. 2 uppgifter har ändrats efter godkännandet.",
      );
      return met!;
    });
    expect(rows.every((row) => row.state === "approved")).toBe(true);
    expect(note.textContent).toContain(first!.task.title);
    expect(note.textContent).toContain(second!.task.title);
    fireEvent.click(button("Ångra de andra 23"));
    await pass(100);
    expect(sent(server, "undo_triage_decision")).toHaveLength(1);
    await pass();
    fireEvent.click(button("Ångra de andra 23"));
    await waitFor(() =>
      expect(text()).toContain("23 är som förut. 2 ligger kvar"),
    );
    expect(sent(server, "undo_triage_decision").at(-1)).toMatchObject({
      skip_changed: true,
    });
    expect(rows.filter((row) => row.state === "approved")).toEqual([
      first,
      second,
    ]);
    noButton(/^Ångra alla/);
    await waitFor(() => expect(button("Godkänn de 23")).toBeTruthy());
  });
});
