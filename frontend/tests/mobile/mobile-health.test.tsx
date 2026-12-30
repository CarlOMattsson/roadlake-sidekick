import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import {
  askedHours,
  createPhoneHealth,
  useHealthHost,
} from "@/mobile/use-health-host";
import { HealthSetup } from "@/mobile/health-setup";
import { fakeNative, ok } from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import { fullStart } from "@tests/e2e/start-home-fixtures";
import { fullHealth } from "../e2e/health-fixtures";
import {
  allOn,
  askingNow,
  createHealthPhone,
  type HealthPhone,
} from "../e2e/health-phone";

/*
 * Health's screen in the phone's settings, and the phone's reads (ADR-018 section 4). A simulated plugin and server:
 * no Android, no Health Connect.
 */

function setup(phone: HealthPhone) {
  const made = createHealthPhone(phone);
  const onChanged = vi.fn();
  render(
    <HealthSetup
      phone={{ plugin: made.plugin, native: made }}
      locale="sv"
      refreshKey={0}
      back="Inställningar"
      onBack={vi.fn()}
      onChanged={onChanged}
    />,
  );
  return { ...made, onChanged };
}
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const named = (writes: [string, unknown?][], name: string) =>
  writes.filter(([method]) => method === name).map(([, options]) => options);

afterEach(() => vi.useRealTimers());

describe("turning on sleep and movement", () => {
  it("asks for reading, storing and Claude in turn, each with its own yes", async () => {
    const { writes } = setup({ read: fullHealth });
    await press("Sömn och rörelse");
    // Nothing is asked of Android before the owner has read what is read.
    expect(writes).toEqual([]);
    await press("Fortsätt till Android");
    await screen.findByText("Spara på din server");
    // One question from Android for all of them.
    expect(named(writes, "setReading")).toEqual([
      {
        categories: [
          "sleep",
          "steps",
          "distance",
          "active_minutes",
          "exercise",
        ],
        on: true,
      },
    ]);
    expect(named(writes, "allow")).toEqual([]);
    await press("Spara på min server");
    await screen.findByText("Låt Claude läsa det som mäts");
    expect(named(writes, "allow")).toEqual(
      ["sleep", "steps", "distance", "active_minutes", "exercise"].map(
        (purpose) => ({ purpose, version: 3 }),
      ),
    );
    await press("Nej tack");
    expect(
      await screen.findByRole("button", { name: /^Sömn På/ }),
    ).toBeTruthy();
    expect(named(writes, "allow")).toHaveLength(5);
  });

  it("reads nothing after a no to storing", async () => {
    const { plugin } = setup({});
    await press("Sömn och rörelse");
    await press("Fortsätt till Android");
    await press("Nej tack");
    expect(await screen.findByText(/telefonen läser inget/)).toBeTruthy();
    const { categories } = await plugin.status();
    expect(categories.some(({ reading }) => reading)).toBe(false);
  });

  it("goes on with what Android allowed, and says what it did not", async () => {
    const { plugin } = setup({ denied: ["exercise"] });
    await press("Sömn och rörelse");
    await press("Fortsätt till Android");
    expect(
      await screen.findByText("Android gav inte tillgång till: träning."),
    ).toBeTruthy();
    const { categories } = await plugin.status();
    expect(
      categories.find(({ category }) => category === "exercise")?.reading,
    ).toBe(false);
  });

  it("starts without any category ticked when the owner chooses", async () => {
    setup({});
    await press("Välj själv");
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes).toHaveLength(7);
    expect(boxes.some((box) => (box as HTMLInputElement).checked)).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Vilopuls" }));
    await press("Fortsätt");
    expect(
      await screen.findByText("Sidekick läser från Health Connect: vilopuls."),
    ).toBeTruthy();
  });
});

describe("one category", () => {
  it("is paused, and stopped only after a question", async () => {
    const { writes, onChanged } = setup({ read: fullHealth, consents: allOn });
    await press(/^Sömn På/);
    await press("Pausa");
    expect(
      await screen.findByRole("button", { name: "Fortsätt spara" }),
    ).toBeTruthy();
    expect(named(writes, "pause")).toEqual([
      { purpose: "sleep", paused: true },
    ]);
    await press("Sluta spara och radera");
    expect(named(writes, "withdraw")).toEqual([]);
    await press("Radera");
    expect(
      await screen.findByRole("button", { name: /^Sömn Av/ }),
    ).toBeTruthy();
    expect(named(writes, "withdraw")).toEqual([{ purpose: "sleep" }]);
    expect(onChanged).toHaveBeenCalled();
  });

  it("says that Android took the permission back, and guesses nothing from it", async () => {
    const { writes } = setup({
      read: fullHealth,
      consents: allOn,
      denied: ["sleep"],
    });
    await press(/^Sömn Android tillåter inte läsning/);
    expect(
      await screen.findByText(/Det som är sparat ligger kvar/),
    ).toBeTruthy();
    expect(writes).toEqual([]);
  });
});

describe("the questions", () => {
  it("are morning and evening at first, and Claude is asked about apart", async () => {
    const { writes } = setup({});
    await press(/^Frågor om hur du mår/);
    expect(
      await screen.findByText("Hur stressad har du känt dig i dag?"),
    ).toBeTruthy();
    await press("Börja fråga mig");
    await screen.findByText("Låt Claude läsa dina svar");
    expect(named(writes, "allow")).toEqual([
      { purpose: "check_ins", version: 3 },
    ]);
    expect(named(writes, "setQuestions")).toEqual([{ questions: askingNow }]);
  });

  it("move with the time chosen, and can all be turned off", async () => {
    const { writes } = setup({ consents: allOn });
    await press(/^Frågor om hur du mår/);
    fireEvent.change(await screen.findByLabelText("Kväll, från"), {
      target: { value: "21:00" },
    });
    expect(
      await screen.findByText("Försvinner av sig själv 23:00"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Morgon" }));
    await waitFor(() => expect(named(writes, "setQuestions")).toHaveLength(2));
    await waitFor(() =>
      expect(screen.queryByLabelText("Morgon, från")).toBeNull(),
    );
    fireEvent.click(screen.getByRole("switch", { name: "Kväll" }));
    expect(await screen.findByText(/^Inga frågor kommer/)).toBeTruthy();
  });

  it("say quietly that they rest, and start again on a press", async () => {
    const { writes } = setup({ consents: allOn, asking: { mode: "paused" } });
    await press(/^Frågor om hur du mår Pausad/);
    await press("Fråga mig igen");
    await waitFor(() => expect(screen.queryByText(/har pausats/)).toBeNull());
    expect(named(writes, "resumeQuestions")).toHaveLength(1);
  });
});

describe("states that wait", () => {
  it("shows restored data as one question and nothing else", async () => {
    const { writes } = setup({
      consents: allOn,
      held: {
        newest_day: "2026-11-12",
        categories: ["sleep"],
        rows: 40,
        claude: [],
      },
    });
    expect(await screen.findByText(/återställt 40 dagsvärden/)).toBeTruthy();
    expect(screen.queryByText("Det som mäts")).toBeNull();
    // What each answer does is said before either is given.
    expect(screen.getByText(/telefonen fortsätter att spara/)).toBeTruthy();
    expect(screen.getByText(/inget nytt sparas förrän/)).toBeTruthy();
    await press("Använd igen");
    expect(await screen.findByText("Det som mäts")).toBeTruthy();
    // Through the plugin, which says what the phone has seen.
    expect(writes).toEqual([["answerHeld", { answer: "keep" }]]);
  });

  it("deletes restored data only after a question", async () => {
    const { writes } = setup({
      consents: allOn,
      held: { newest_day: null, categories: ["sleep"], rows: 2, claude: [] },
    });
    await press("Radera");
    expect(writes).toEqual([]);
    await press("Radera");
    expect(await screen.findByText("Sömn och rörelse")).toBeTruthy();
    expect(writes).toEqual([["answerHeld", { answer: "delete" }]]);
  });

  it("says what to do when the phone lacks the right, and goes on once it has it", async () => {
    const phone: HealthPhone = { forbidden: true };
    setup(phone);
    expect(await screen.findByText(/har inte rätt att använda/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Sömn och rörelse")).toBeNull();
    phone.forbidden = false;
    await press("Försök igen");
    expect(await screen.findByText("Sömn och rörelse")).toBeTruthy();
  });

  it("says what a pause and each deletion do", async () => {
    setup({ consents: allOn });
    await press(/^Sömn På/);
    expect(await screen.findByText(/^Pausar du, eller tar bort/)).toBeTruthy();
    expect(screen.getByText(/klockans app, till exempel/)).toBeTruthy();
    await press("Sluta spara och radera");
    expect(screen.getByText(/^Telefonen slutar läsa/)).toBeTruthy();
    expect(screen.getByText(/^Säkerhetskopior/)).toBeTruthy();
  });

  it("says that the server has not deleted yet, and turns nothing on without it", async () => {
    setup({ offline: true, consents: allOn, deleting: ["steps"] });
    expect(
      await screen.findByText(/inte bekräftat än att detta är raderat: steg/),
    ).toBeTruthy();
    expect(screen.getByText(/Servern svarar inte/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Steg/ })).toBeNull();
  });

  it("says when Health Connect is missing", async () => {
    const { writes } = setup({ availability: "missing" });
    await press("Hämta Health Connect");
    expect(named(writes, "openSettings")).toHaveLength(1);
  });
});

describe("whether there is health on the phone", () => {
  const host = (phone: HealthPhone) => {
    const made = createHealthPhone(phone);
    const both = { plugin: made.plugin, native: made };
    const open = () => undefined;
    return renderHook(() => useHealthHost(both, 0, open)).result;
  };
  const settled = () => act(() => new Promise((done) => setTimeout(done, 20)));

  it("is known once the server has been asked", async () => {
    const result = host({});
    expect(result.current.host).toBeNull();
    await waitFor(() => expect(result.current.host).not.toBeNull());
    expect(result.current.offered).toBe(true);
  });

  it.each([
    ["off on the server", { on: false }, false],
    ["never heard of", { offline: true }, false],
    ["not for this phone", { forbidden: true }, true],
  ])("when it is %s", async (_, phone, offered) => {
    const result = host(phone);
    await settled();
    expect(result.current.host).toBeNull();
    expect(result.current.offered).toBe(offered);
  });

  // Both sides of the hour each question starts, by the owner's clock. Within its hours Start under the check-in asks
  // the same thing: that view is mounted but hidden, and only what is shown counts.
  it.each([
    ["morning", "07:29", /^Hur sov du i natt/],
    ["morning", "07:31", /^Hur sov du i natt/],
    ["evening", "20:29", /^Hur har du mått i dag/],
    ["evening", "20:31", /^Hur har du mått i dag/],
  ])(
    "opens the %s questions a notification asked, once, at %s, though the phone had not heard yet",
    async (slot, clock, question) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(`2026-11-23T${clock}:00+01:00`));
      const made = createHealthPhone({ consents: allOn });
      const native = fakeNative((request) =>
        request.path === "/companion/v1/start"
          ? ok(fullStart)
          : { status: 404, body: { code: "not_found" } },
      );
      render(
        <MobileApp
          transport={new CompanionRoomTransport(native)}
          platform={{
            ...simulatedPlatform(),
            launchSearch: () =>
              `?view=checkin&instrument=${slot}&version=1&slot=${slot}&day=2026-11-23`,
          }}
          locale="sv"
          native={native}
          health={{ plugin: made.plugin, native: made }}
        />,
      );
      // A role query leaves hidden views out, and fails on a second shown one.
      expect(await screen.findByRole("group", { name: question })).toBeTruthy();
      expect(
        screen.getByRole("heading", { name: "Hur är läget?" }),
      ).toBeTruthy();
    },
  );
});

describe("the phone's reads", () => {
  it("ask only for what is stored", async () => {
    const made = createHealthPhone({
      read: fullHealth,
      consents: { sleep: "active", steps: "paused", hrv: "outdated" },
    });
    const request = vi.fn(made.request);
    const read = await createPhoneHealth({ request }, made.plugin).read();
    expect(new Set(read.measured?.map((row) => row.category))).toEqual(
      new Set(["sleep", "steps"]),
    );
    expect(read.check_ins).toBeUndefined();
    expect(read.hours).toBeUndefined();
    expect(request.mock.calls.map(([{ path }]) => path)).toEqual([
      "/companion/v1/health/consents",
      "/companion/v1/health/summaries/sleep",
      "/companion/v1/health/summaries/steps",
    ]);
  });

  it("say whether an answer given here would be saved", async () => {
    const recording = async (state?: "active" | "paused") => {
      const made = createHealthPhone({
        read: fullHealth,
        consents: state && { check_ins: state },
      });
      return (await createPhoneHealth(made, made.plugin).read()).recording;
    };
    expect(await recording("active")).toBe(true);
    expect(await recording("paused")).toBe(false);
    expect(await recording()).toBeUndefined();
  });

  it("give nothing but that restored data waits for its answer", async () => {
    const made = createHealthPhone({
      read: fullHealth,
      consents: allOn,
      held: { newest_day: null, categories: [], rows: 1, claude: [] },
    });
    expect(await createPhoneHealth(made, made.plugin).read()).toEqual({
      held: true,
    });
  });

  it("ask in fewer hours after silent days, and in none after more", () => {
    const asking = { questions: askingNow, notificationsAllowed: true };
    const slots = (mode: "all" | "evening_only" | "paused") =>
      askedHours({ ...asking, mode })?.map(({ slot }) => slot);
    expect(slots("all")).toEqual(["morning", "evening"]);
    expect(slots("evening_only")).toEqual(["evening"]);
    expect(slots("paused")).toEqual([]);
  });
});
