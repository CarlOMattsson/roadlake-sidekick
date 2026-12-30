import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import type { RoomProps, RoomTransport } from "@/features/mcp-apps/room-types";
import type { HealthRead } from "@/features/start-app/health/model";
import {
  HealthHostContext,
  type HealthApi,
  type HealthHost,
} from "@/features/start-app/health/transport";
import { StartRoom } from "@/features/start-app/room";
import { answered, fullHealth } from "../../e2e/health-fixtures";
import { fullStart } from "../../e2e/start-home-fixtures";

/*
 * Health in the Start room (ADR-018): the question while it stands, the line, Hälsa and the page in Claude. A simulated
 * host only: no phone, no server and no Claude.
 */

const MORNING = "2026-11-23T07:00:00Z";
const DAY = "2026-11-23T12:00:00Z";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

function phone(read: HealthRead = fullHealth) {
  let held = read;
  const api = {
    read: vi.fn(() => Promise.resolve(held)),
    record: vi.fn((next: Parameters<NonNullable<HealthApi["record"]>>[0]) => {
      held = {
        ...held,
        check_ins: [
          ...(held.check_ins ?? []).filter(
            (row) => row.day !== next.day || row.slot !== next.slot,
          ),
          {
            ...next,
            answers: {
              ...held.check_ins?.find(
                (row) => row.day === next.day && row.slot === next.slot,
              )?.answers,
              ...next.answers,
            },
          },
        ],
      };
      return Promise.resolve();
    }),
    remove: vi.fn(() => Promise.resolve()),
    skipped: vi.fn(),
  } satisfies HealthApi;
  return api;
}

function draw(
  at: string,
  host: HealthHost | undefined,
  props: Partial<RoomProps> = {},
  transport: Partial<RoomTransport> = {},
) {
  vi.setSystemTime(new Date(at));
  const onNavigate = vi.fn();
  const view = render(
    <HealthHostContext.Provider value={host}>
      <StartRoom
        mode="full"
        transport={
          {
            call: vi.fn(() => Promise.resolve(fullStart)),
            requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen")),
            updateModelContext: vi.fn(() => Promise.resolve()),
            ...transport,
          } as unknown as RoomTransport
        }
        onNavigate={onNavigate}
        {...props}
      />
    </HealthHostContext.Provider>,
  );
  return { ...view, onNavigate };
}
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("Start in the morning", () => {
  it("asks one question at a time, saves each tap at once, and then shows last night's sleep", async () => {
    const api = phone();
    draw(MORNING, { api, openSetup: vi.fn() });
    expect(await screen.findByText("Hur sov du i natt?")).toBeTruthy();
    const steps = within(
      screen.getByRole("group", { name: "Hur sov du i natt?" }),
    );
    expect(
      steps.getAllByRole("button").map((step) => step.textContent),
    ).toEqual([
      "Mycket dåligt",
      "Dåligt",
      "Varken bra eller dåligt",
      "Bra",
      "Mycket bra",
    ]);
    // The measured night would colour the answer.
    expect(screen.queryByText(/Sömn i natt/)).toBeNull();

    press("Bra");
    expect(api.record).toHaveBeenCalledTimes(0);
    const next = await screen.findByText("Hur pigg är du just nu?");
    await waitFor(() => expect(api.record).toHaveBeenCalledTimes(1));
    expect(api.record.mock.calls[0]![0]).toMatchObject({
      day: "2026-11-23",
      slot: "morning",
      instrument_version: 1,
      answers: { sleep_quality: 4 },
    });
    expect(document.activeElement).toBe(next);

    press("Trött");
    expect(
      await screen.findByText("Sparat. Sömn: Bra · Pigghet: Trött"),
    ).toBeTruthy();
    // Only the answer that was given: the server keeps the other one, or has deleted it.
    expect(api.record.mock.calls[1]![0].answers).toEqual({ energy: 2 });
    expect(await screen.findByText("Sömn i natt: 5 h 40 min")).toBeTruthy();
  });

  it("leaves the questions out for good when they are skipped, and tells the phone", async () => {
    const api = phone({ ...fullHealth, check_ins: [] });
    // A day of its own: a skip is remembered while the app is open.
    draw("2026-11-22T07:00:00Z", { api, openSetup: vi.fn() });
    await screen.findByText("Hur sov du i natt?");
    press("Hoppa över");
    expect(api.skipped).not.toHaveBeenCalled();
    await screen.findByText("Hur pigg är du just nu?");
    press("Hoppa över");
    expect(screen.queryByText("Hur pigg är du just nu?")).toBeNull();
    expect(api.skipped).toHaveBeenCalledWith({
      day: "2026-11-22",
      slot: "morning",
    });
    expect(api.record).not.toHaveBeenCalled();
  });

  it("puts the question back and says so when the answer was not saved", async () => {
    const api = phone({ ...fullHealth, check_ins: [] });
    api.record.mockRejectedValue(new Error("network"));
    draw(MORNING, { api, openSetup: vi.fn() });
    await screen.findByText("Hur sov du i natt?");
    press("Dåligt");
    expect(await screen.findByText(/Kunde inte spara svaret/)).toBeTruthy();
    expect(await screen.findByText("Hur sov du i natt?")).toBeTruthy();
  });
});

describe("Start at any other time", () => {
  it("has one line to Hälsa and one row to the questions", async () => {
    const { onNavigate } = draw(DAY, { api: phone(), openSetup: vi.fn() });
    const line = await screen.findByRole("button", { name: /^Sömn i natt/ });
    expect(screen.queryByText(/^Hur sov/)).toBeNull();
    fireEvent.click(line);
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ room: "start", view: "health" }),
    );
    press(/^Hur är läget/);
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ room: "start", view: "check-in" }),
    );
  });

  it.each([
    ["the server has it off", null],
    ["nothing is agreed to", { api: phone({}), openSetup: vi.fn() }],
    [
      "the read fails",
      {
        api: { read: () => Promise.reject(new Error("offline")) },
        openSetup: vi.fn(),
      },
    ],
  ])("shows nothing of health when %s", async (_why, host) => {
    draw(MORNING, host);
    await screen.findByText("Boka tid hos tandläkaren");
    expect(document.body.textContent).not.toMatch(/Sömn|läget|Hur sov|hälso/i);
  });
});

describe("data from a backup that waits for an answer", () => {
  const WAITS = /^Återställd hälsodata\s*väntar på ditt svar/;
  it("is one quiet row on Start, which opens the setup, and no question", async () => {
    const openSetup = vi.fn();
    draw(MORNING, { api: phone({ held: true }), openSetup });
    fireEvent.click(await screen.findByRole("button", { name: WAITS }));
    expect(openSetup).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Hur sov du i natt?")).toBeNull();
    expect(screen.queryByText("Hur är läget?")).toBeNull();
  });

  it.each(["health", "check-in"])(
    "is said instead of an empty page (%s)",
    async (view) => {
      const openSetup = vi.fn();
      draw(DAY, { api: phone({ held: true }), openSetup }, { view });
      fireEvent.click(await screen.findByRole("button", { name: WAITS }));
      expect(openSetup).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/Inget är registrerat/)).toBeNull();
    },
  );
});

describe("the questions by themselves", () => {
  it("answer the evening the notification asked about, and can be changed and deleted", async () => {
    const api = phone({
      ...fullHealth,
      check_ins: [answered(1, "evening", { wellbeing: 3, stress: 5 })],
    });
    draw(
      MORNING,
      { api, openSetup: vi.fn() },
      {
        view: "check-in",
        initial: { day: "2026-11-22", slot: "evening" },
      },
    );
    expect(await screen.findByText("Kväll igår")).toBeTruthy();
    press("Ändra: Stress");
    press("Lite");
    await waitFor(() =>
      expect(api.record.mock.calls[0]?.[0]).toEqual({
        instrument: "evening",
        instrument_version: 1,
        day: "2026-11-22",
        slot: "evening",
        answers: { stress: 2 },
      }),
    );
    // The other answer of the pair stands on the page as before.
    expect(screen.getByText("Lite")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Ändra: (?!Stress)/ }),
    ).toBeTruthy();
    press("Radera svaren den här dagen");
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("2026-11-22"));
  });
});

describe("paused questions", () => {
  const PAUSED = "Frågorna är pausade. Dina svar finns kvar.";
  const paused = () => phone({ ...fullHealth, recording: false, hours: [] });
  it("are not on Start", async () => {
    draw(DAY, { api: paused(), openSetup: vi.fn() });
    expect(await screen.findByText(/^Sömn i natt/)).toBeTruthy();
    expect(screen.queryByText("Hur är läget?")).toBeNull();
  });

  it("are said to be so in Hälsa, with the answers and no way to a question", async () => {
    draw(DAY, { api: paused(), openSetup: vi.fn() }, { view: "health" });
    expect(await screen.findByText(PAUSED)).toBeTruthy();
    expect(screen.getByText("Dina svar")).toBeTruthy();
    expect(screen.queryByText("Hur är läget?")).toBeNull();
  });

  it("have no button that would fail where a notification still opens them", async () => {
    draw(
      DAY,
      { api: paused(), openSetup: vi.fn() },
      { view: "check-in", initial: { day: "2026-11-23", slot: "evening" } },
    );
    expect(await screen.findByText(PAUSED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^(Svara|Ändra)/ })).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("are not mentioned where nothing was ever answered", async () => {
    const read = { ...fullHealth, check_ins: [], recording: false };
    draw(DAY, { api: phone(read), openSetup: vi.fn() }, { view: "health" });
    expect(await screen.findByText("Uppmätt")).toBeTruthy();
    expect(screen.queryByText(PAUSED)).toBeNull();
    expect(screen.queryByText("Hur är läget?")).toBeNull();
  });
});

describe("Hälsa", () => {
  it("names every value in words and opens a row to its days, source and average", async () => {
    draw(DAY, { api: phone(), openSetup: vi.fn() }, { view: "health" });
    const row = await screen.findByRole("button", {
      name: /^Sömn 5 h 40 min i natt Ditt snitt: 6 h 54 min$/,
    });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(row);
    const days = document.getElementById(row.getAttribute("aria-controls")!)!;
    expect(days.hidden).toBe(false);
    expect(days.textContent).toContain("Inget registrerat");
    expect(days.textContent).toContain("Från Fitbit, läst idag.");
    expect(days.textContent).toContain("senaste 14 registrerade nätterna");
  });

  it("holds back last night's sleep, and says why, while the morning's questions stand", async () => {
    draw(
      "2026-11-23T07:00:00Z",
      {
        api: phone({ ...fullHealth, check_ins: [answered(0, "evening", {})] }),
        openSetup: vi.fn(),
      },
      { view: "health" },
    );
    expect(await screen.findByText(/visas när morgonens frågor/)).toBeTruthy();
    expect(screen.queryByText(/5 h 40 min/)).toBeNull();
  });

  it("offers to read again after a failure", async () => {
    const read = vi
      .fn<HealthApi["read"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(fullHealth);
    draw(DAY, { api: { read }, openSetup: vi.fn() }, { view: "health" });
    fireEvent.click(
      await screen.findByRole("button", { name: /^Försök igen/ }),
    );
    expect(await screen.findByText("Uppmätt")).toBeTruthy();
  });
});

describe("Hälsa in Claude", () => {
  const text = { sv: "Vad Claude får läsa.", en: "What Claude may read." };
  /** The server's side of the two tools: a refusal until a part is shared, and the switches as they were last set. */
  const claude = (shared: boolean, start: object = fullStart) => {
    const on = { claude_measured: shared, claude_own_answers: false };
    const call = vi.fn((tool: string, args?: object) => {
      if (tool === "get_health")
        return on.claude_measured
          ? Promise.resolve({ measured: fullHealth.measured })
          : Promise.reject(new HostToolError("conflict", "not_shared"));
      if (tool === "set_health_sharing") {
        const set = args as { part: keyof typeof on; on: boolean };
        on[set.part] = set.on;
      }
      if (tool === "get_health_sharing" || tool === "set_health_sharing")
        return Promise.resolve({
          consent_version: 3,
          claude_measured: { on: on.claude_measured, text },
          claude_own_answers: { on: on.claude_own_answers, text },
        });
      return Promise.resolve(start);
    });
    return { call, supportsTool: () => true } as unknown as RoomTransport;
  };

  it("shows the two switches and nothing else until something is shared", async () => {
    const transport = claude(false);
    draw(DAY, undefined, { view: "health" }, transport);
    const own = await screen.findByRole("switch", {
      name: "Låt Claude läsa dina svar",
    });
    expect(screen.queryByText(/Kunde inte/)).toBeNull();
    expect(screen.queryByText("Uppmätt")).toBeNull();
    fireEvent.click(own);
    await waitFor(() =>
      expect(transport.call).toHaveBeenCalledWith(
        "set_health_sharing",
        expect.objectContaining({
          part: "claude_own_answers",
          on: true,
          version: 3,
        }),
      ),
    );
  });

  it("takes the values off the page as soon as the owner stops sharing them", async () => {
    draw(DAY, undefined, { view: "health" }, claude(true));
    expect(await screen.findByText("Uppmätt")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("switch", { name: "Låt Claude läsa det som mäts" }),
    );
    await waitFor(() => expect(screen.queryByText("Uppmätt")).toBeNull());
    expect(screen.queryByText(/Kunde inte/)).toBeNull();
    expect(screen.getAllByRole("switch")).toHaveLength(2);
  });

  it("says when the read failed, which is not the same as not shared", async () => {
    const transport = claude(false);
    const { call } = transport;
    draw(DAY, undefined, { view: "health" }, {
      supportsTool: () => true,
      call: (tool: string, args: object) =>
        tool === "get_health"
          ? Promise.reject(new HostToolError(undefined))
          : call(tool, args),
    } as unknown as RoomTransport);
    expect(await screen.findByText(/Kunde inte läsa/)).toBeTruthy();
    expect(await screen.findAllByRole("switch")).toHaveLength(2);
  });

  describe("in a conversation that has run an automation", () => {
    const refusal = () =>
      Promise.reject(new HostToolError("forbidden", "run_session"));
    /** The server refuses the read and a yes there, and never a no. */
    const inRun = (transport: RoomTransport, ran = () => true) => {
      const { call } = transport;
      const refusing = vi.fn((tool: string, args: object) =>
        ran() &&
        (tool === "get_health" ||
          (tool === "set_health_sharing" && (args as { on: boolean }).on))
          ? refusal()
          : call(tool, args),
      );
      return { ...transport, call: refusing } as unknown as RoomTransport;
    };
    const WHY = /^Den här konversationen har kört en automation/;

    it("says why nothing is read, without a retry, and still turns the reading off", async () => {
      const transport = inRun(claude(true));
      draw(DAY, undefined, { view: "health" }, transport);
      expect(await screen.findByText(WHY)).toBeTruthy();
      expect(screen.queryByText(/Kunde inte/)).toBeNull();
      expect(screen.queryByRole("button", { name: /Försök igen/ })).toBeNull();
      const measured = await screen.findByRole("switch", {
        name: "Låt Claude läsa det som mäts",
      });
      // A yes would be refused here, so it is not offered.
      const own = screen.getByRole("switch", {
        name: "Låt Claude läsa dina svar",
      });
      expect((own as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(measured);
      await waitFor(() =>
        expect(transport.call).toHaveBeenCalledWith(
          "set_health_sharing",
          expect.objectContaining({ part: "claude_measured", on: false }),
        ),
      );
      await waitFor(() =>
        expect(measured.getAttribute("aria-checked")).toBe("false"),
      );
      expect(screen.queryByText(/Kunde inte/)).toBeNull();
      expect(screen.getByText(WHY)).toBeTruthy();
    });

    it("takes what was read before off Start", async () => {
      let ran = false;
      const start = { ...fullStart, health: true };
      const transport = inRun(claude(true, start), () => ran);
      const view = (refreshKey: number) => (
        <StartRoom mode="full" transport={transport} refreshKey={refreshKey} />
      );
      vi.setSystemTime(new Date(DAY));
      const { rerender } = render(view(0));
      expect(await screen.findByText(/^Sömn i natt/)).toBeTruthy();
      ran = true;
      rerender(view(1));
      await waitFor(() =>
        expect(screen.queryByText(/^Sömn i natt/)).toBeNull(),
      );
      expect(screen.queryByText(WHY)).toBeNull();
      expect(screen.queryByText("Hur är läget?")).toBeNull();
    });
  });

  it("is on Start only when the server says that it has health", async () => {
    const transport = claude(true);
    const { unmount } = draw(DAY, undefined, {}, transport);
    await screen.findByText("Boka tid hos tandläkaren");
    expect(transport.call).not.toHaveBeenCalledWith(
      "get_health",
      expect.anything(),
    );
    unmount();
    const on = claude(true, { ...fullStart, health: true });
    draw(DAY, undefined, {}, on);
    expect(await screen.findByText(/^Sömn i natt/)).toBeTruthy();
  });

  it("shows only the part that is shared", async () => {
    draw(DAY, undefined, { view: "health" }, claude(true));
    expect(await screen.findByText("Uppmätt")).toBeTruthy();
    expect(screen.queryByText("Dina svar")).toBeNull();
  });
});
