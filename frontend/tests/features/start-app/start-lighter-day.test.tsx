import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { HOME_LABELS } from "@/features/start-app/home/labels";
import { loadLine } from "@/features/start-app/home/lighter-day-model";
import { failedParts, type StartHome } from "@/features/start-app/home/model";
import { holdRound } from "@/features/start-app/home/next-step-session";
import { forgetLeft } from "@/features/start-app/home/use-lighter-day";
import { StartRoom } from "@/features/start-app/room";
import { deferred } from "@tests/helpers/deferred";
import {
  archive,
  calmerDay,
  movedReply,
  receipts,
} from "../../e2e/lighter-day-fixtures";

type Args = Record<string, unknown>;
type Answers = Record<string, (args: Args) => unknown>;

function openStart(answers: Answers, offered?: (name: string) => boolean) {
  const call = vi.fn((name: string, args: object) =>
    Promise.resolve().then(() => {
      const answer = answers[name];
      if (!answer) throw new Error(`no answer for ${name}`);
      return answer(args as Args);
    }),
  );
  const transport = {
    call,
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
    ...(offered ? { supportsTool: offered } : {}),
  } as unknown as RoomTransport;
  const view = render(
    <StartRoom mode="full" transport={transport} onNavigate={vi.fn()} />,
  );
  const sent = (name: string) =>
    call.mock.calls.filter(([tool]) => tool === name).map(([, args]) => args);
  return { ...view, sent };
}

/** The writes of a page that only reads get_start and moves Tasks. */
type Move = { items: [Args]; idempotency_key: string };

const block = () =>
  screen.queryByRole("region", { name: "Dagens arbetsmängd" });
const card = () => block()!.querySelector(".sk-card");
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const MOVE_RECEIPTS = "Flytta Sortera kvitton till ons 25 nov";
const KEEP_RECEIPTS = "Låt ligga kvar: Sortera kvitton";

beforeEach(() => {
  holdRound(undefined);
  forgetLeft();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-23T08:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  document.head
    .querySelectorAll('meta[name="sidekick-app-locale"]')
    .forEach((meta) => meta.remove());
});

/** The words of a line; its unbreakable spaces read as spaces. */
const spaced = (text: string | null) => (text ?? "").replaceAll("\u00a0", " ");
const plain = (...args: Parameters<typeof loadLine>) =>
  spaced(loadLine(...args));

describe("the load of a day in words", () => {
  const load = (tasks: number, minutes: number, unknown: number) => ({
    task_count: tasks,
    planned_minutes: minutes,
    unestimated_count: unknown,
  });
  it("says only what there is to say, in both languages", () => {
    expect(plain(load(0, 0, 0), HOME_LABELS.sv)).toBe("inga uppgifter");
    expect(plain(load(1, 60, 0), HOME_LABELS.sv)).toBe("1 uppgift · cirka 1 h");
    expect(plain(load(4, 90, 2), HOME_LABELS.sv)).toBe(
      "4 uppgifter · cirka 1 h 30 min · 2 utan tidsuppskattning",
    );
    expect(plain(load(2, 0, 2), HOME_LABELS.en)).toBe(
      "2 tasks · 2 without a time estimate",
    );
  });
});

describe("the lighter day on Start", () => {
  it("shows the day's load and one proposal with its dates and that day's load, and writes nothing", async () => {
    const { sent } = openStart({
      get_start: () => calmerDay([receipts, archive]),
    });
    await waitFor(() => expect(block()).toBeTruthy());
    expect(spaced(block()!.textContent)).toContain(
      "4 uppgifter · cirka 1 h 30 min · 1 utan tidsuppskattning",
    );
    expect(within(block()!).getAllByRole("heading", { level: 4 })).toHaveLength(
      1,
    );
    expect(spaced(card()!.textContent)).toContain("Sortera kvitton");
    expect(spaced(card()!.textContent)).toContain(
      "Förslag: från idag till ons 25 nov",
    );
    expect(spaced(card()!.textContent)).toContain("Den dagen: inga uppgifter");
    expect(sent("reschedule_tasks")).toEqual([]);
    // The whole agenda is one press away.
    expect(screen.getByRole("button", { name: /^Öppna Agenda/ })).toBeTruthy();
  });

  it.each([
    ["the usual pace", { pace: "usual" }],
    ["no proposal", { workload: calmerDay([]).workload }],
    ["no workload", { workload: null }],
  ] as [string, Partial<StartHome>][])(
    "is not there with %s",
    async (_, change) => {
      openStart({
        get_start: () => ({ ...calmerDay([receipts]), ...change }),
      });
      await screen.findByRole("heading", { level: 3, name: "Nästa steg" });
      expect(block()).toBeNull();
    },
  );

  it("is not there where the host cannot move a Task", async () => {
    openStart(
      { get_start: () => calmerDay([receipts]) },
      (name) => name !== "reschedule_tasks",
    );
    await screen.findByRole("heading", { level: 3, name: "Nästa steg" });
    expect(block()).toBeNull();
  });

  it("names a failed read of the load on a calmer day only", () => {
    const failed: Partial<StartHome> = {
      workload: null,
      unavailable: [{ part: "workload", code: "unavailable" }] as never,
    };
    expect(failedParts({ ...calmerDay([]), ...failed })).toEqual(["workload"]);
    expect(failedParts({ ...calmerDay([]), ...failed, pace: "usual" })).toEqual(
      [],
    );
  });

  it("leaves a Task with one press: nothing is sent, no other proposal comes by itself", async () => {
    const { sent } = openStart({
      get_start: () => calmerDay([receipts, archive]),
    });
    await waitFor(() => expect(block()).toBeTruthy());
    press(KEEP_RECEIPTS);
    expect(card()).toBeNull();
    expect(screen.getByText("Ligger kvar, inget är ändrat")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Dagens arbetsmängd");
    expect(sent("reschedule_tasks")).toEqual([]);
    expect(sent("get_start")).toHaveLength(1);

    press("Visa en annan uppgift");
    expect(spaced(card()!.textContent)).toContain("Gå igenom föreningens");
    expect(spaced(card()!.textContent)).toContain(
      "Förslag: från mån 16 nov till tors 26 nov",
    );
    expect(spaced(card()!.textContent)).toContain(
      "Den dagen: 2 uppgifter · cirka 1 h 45 min · 1 utan tidsuppskattning",
    );
    press(/^Låt ligga kvar/);
    expect(card()).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Visa en annan uppgift" }),
    ).toBeNull();
  });

  it("keeps what was left when Start is opened again the same day, and Ångra brings the proposal back", async () => {
    const answers = { get_start: () => calmerDay([receipts]) };
    const first = openStart(answers);
    await waitFor(() => expect(block()).toBeTruthy());
    press(KEEP_RECEIPTS);
    first.unmount();
    openStart(answers);
    await waitFor(() => expect(block()).toBeTruthy());
    expect(card()).toBeNull();
  });

  it("brings a left proposal back with Ångra", async () => {
    openStart({ get_start: () => calmerDay([receipts]) });
    await waitFor(() => expect(block()).toBeTruthy());
    press(KEEP_RECEIPTS);
    press("Ångra");
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("moves one Task, reads the page again before the next can be answered, and offers Ångra", async () => {
    const reread = deferred<StartHome>();
    let reads = 0;
    const { sent } = openStart({
      get_start: () =>
        ++reads === 1 ? calmerDay([receipts, archive]) : reread.promise,
      reschedule_tasks: () => movedReply(receipts),
    });
    await waitFor(() => expect(block()).toBeTruthy());
    press(MOVE_RECEIPTS);
    await screen.findByText("Flyttad till ons 25 nov: Sortera kvitton");
    const [move] = sent("reschedule_tasks") as Move[];
    expect(move!.items).toEqual([
      { task_id: receipts.task_id, expected_version: 4, when: "2026-11-25" },
    ]);
    expect(move!.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
    // Until the page is read again the moved Task stands there and cannot be pressed: no press reaches the next one.
    expect(spaced(card()!.textContent)).toContain("Sortera kvitton");
    for (const button of card()!.querySelectorAll("button"))
      expect(button.disabled).toBe(true);
    expect(document.activeElement?.textContent).toBe("Dagens arbetsmängd");

    await act(async () => {
      reread.resolve(
        calmerDay([archive], {
          task_count: 3,
          planned_minutes: 45,
          unestimated_count: 1,
        }),
      );
      await reread.promise;
    });
    await waitFor(() =>
      expect(spaced(card()!.textContent)).toContain("Gå igenom föreningens"),
    );
    expect(spaced(block()!.textContent)).toContain(
      "3 uppgifter · cirka 45 min",
    );
    expect(sent("reschedule_tasks")).toHaveLength(1);
  });

  it("Ångra puts the day back against the new version and leaves the Task alone after that", async () => {
    let back = false;
    const { sent } = openStart({
      get_start: () =>
        calmerDay(
          sent("reschedule_tasks").length === 1
            ? []
            : [{ ...receipts, version: back ? 6 : 4 }],
        ),
      reschedule_tasks: (args) => {
        back = (args.items as [Args])[0].when === "2026-11-23";
        return movedReply(receipts, back ? 6 : 5);
      },
    });
    await waitFor(() => expect(block()).toBeTruthy());
    press(MOVE_RECEIPTS);
    await screen.findByText("Flyttad till ons 25 nov: Sortera kvitton");
    // The last proposal took the block with it: the focus is on the page's title, not lost.
    await waitFor(() => expect(block()).toBeNull());
    expect(document.activeElement?.textContent).toBe("Måndag 23 november");
    press("Ångra");
    await screen.findByText("Tillbaka till idag: Sortera kvitton");
    expect((sent("reschedule_tasks") as Move[])[1]!.items).toEqual([
      { task_id: receipts.task_id, expected_version: 5, when: "2026-11-23" },
    ]);
    await waitFor(() => expect(block()).toBeTruthy());
    expect(card()).toBeNull();
  });

  it("a repeated press after a failure sends the same key", async () => {
    let tries = 0;
    const { sent } = openStart({
      get_start: () => calmerDay([receipts]),
      reschedule_tasks: () => {
        if (++tries === 1) throw new Error("connection lost");
        return movedReply(receipts);
      },
    });
    await waitFor(() => expect(block()).toBeTruthy());
    press(MOVE_RECEIPTS);
    await screen.findByText("Det gick inte att flytta uppgiften. Försök igen.");
    expect(sent("get_start")).toHaveLength(1);
    press(MOVE_RECEIPTS);
    await screen.findByText("Flyttad till ons 25 nov: Sortera kvitton");
    const [first, second] = sent("reschedule_tasks") as Move[];
    expect(second).toEqual(first);
  });

  it("a proposal that is out of date moves nothing, says so and shows what applies now", async () => {
    let reads = 0;
    const { sent } = openStart({
      get_start: () =>
        calmerDay([++reads === 1 ? receipts : { ...receipts, version: 7 }]),
      reschedule_tasks: (args) => {
        const [item] = args.items as [Args];
        if (item.expected_version !== 7)
          throw new HostToolError("conflict", "conflict");
        return movedReply(receipts, 8);
      },
    });
    await waitFor(() => expect(block()).toBeTruthy());
    press(MOVE_RECEIPTS);
    await screen.findByText(
      "Uppgiften har ändrats sedan dess och flyttades inte",
    );
    await waitFor(() =>
      expect(card()!.querySelector("button")!.disabled).toBe(false),
    );
    expect(sent("get_start")).toHaveLength(2);
    press(MOVE_RECEIPTS);
    await screen.findByText("Flyttad till ons 25 nov: Sortera kvitton");
    const [stale, fresh] = sent("reschedule_tasks") as Move[];
    expect(fresh!.items[0].expected_version).toBe(7);
    expect(fresh!.idempotency_key).not.toBe(stale!.idempotency_key);
  });

  it("leaves with the calmer pace, and a new choice of it proposes anew", async () => {
    let pace = "calmer";
    openStart({
      get_start: () => ({ ...calmerDay([receipts]), pace }),
      set_day_pace: (args) => {
        pace = args.pace as string;
        return { day: "2026-11-23", pace };
      },
    });
    await waitFor(() => expect(block()).toBeTruthy());
    press(KEEP_RECEIPTS);
    press("Som vanligt");
    expect(block()).toBeNull();
    press("Lugnare");
    await waitFor(() => expect(card()).toBeTruthy());
  });

  it("speaks of tasks, time and dates in both languages, never of health", () => {
    for (const { lighter, dateLocale } of Object.values(HOME_LABELS)) {
      const said = Object.values(lighter)
        .map((word) =>
          typeof word === "string"
            ? word
            : (word as (...args: unknown[]) => string)(2, "x"),
        )
        .join(" ");
      expect(said, dateLocale).not.toMatch(
        /hälsa|\b(orka?|mår|vila|rest)\b|energi|sömn|stress|trött|health|energy|sleep|tired|feel|should|borde|\bbör\b/i,
      );
    }
  });
});
