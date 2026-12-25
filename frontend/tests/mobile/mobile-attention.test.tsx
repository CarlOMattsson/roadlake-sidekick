import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type {
  AttentionOverview,
  AttentionSource,
  SidekickAttentionPlugin,
} from "@/mobile/attention-native";
import { AttentionScreen } from "@/mobile/attention-screen";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import type { MobilePlatform } from "@/mobile/platform";
import { fakeNative, ok } from "@tests/helpers/fake-native";

const totals = (
  received: number,
  interruptions: number,
  protectedOnes = 0,
) => ({
  received,
  interruptions,
  protected: protectedOnes,
});

const SHOP: AttentionSource = {
  id: "a1",
  app: "Example Shop",
  channel: "Offers",
  conversation: false,
  today: totals(3, 2),
  week: totals(21, 17),
  opened: 1,
  advice: "could_collect",
};

const CHAT: AttentionSource = {
  id: "b2",
  app: "Example Chat",
  conversation: true,
  today: totals(5, 4),
  week: totals(30, 25),
  opened: 20,
  advice: "conversation",
};

const COLLECTING: AttentionOverview = {
  supported: true,
  status: "collecting",
  since: Date.UTC(2027, 0, 4, 9),
  today: totals(8, 6, 4),
  week: totals(51, 42, 19),
  sources: [SHOP, CHAT],
  gaps: [],
  full: false,
  storeProblem: false,
};

const EMPTY: Partial<AttentionOverview> = {
  today: totals(0, 0),
  week: totals(0, 0),
  sources: [],
};

function fakeAttention(overview: Partial<AttentionOverview> = {}) {
  const value = { ...COLLECTING, ...overview };
  return {
    overview: vi.fn(() => Promise.resolve({ ...value })),
    stop: vi.fn(() => Promise.resolve()),
    start: vi.fn(() => Promise.resolve()),
    deleteAll: vi.fn(() => Promise.resolve({ deleted: true })),
    openAccessSettings: vi.fn(() => Promise.resolve({ opened: true })),
    openAppInfo: vi.fn(() => Promise.resolve({ opened: true })),
    openSourceSettings: vi.fn((options: { id: string }) =>
      Promise.resolve({ opened: options.id !== "gone" }),
    ),
    sendTestNotification: vi.fn(() => Promise.resolve({ sent: true })),
  } satisfies SidekickAttentionPlugin;
}

function show(
  overview: Partial<AttentionOverview> = {},
  locale: AppLocale = "sv",
) {
  const attention = fakeAttention(overview);
  render(
    <AttentionScreen
      attention={attention}
      locale={locale}
      refreshKey={0}
      onBack={() => undefined}
    />,
  );
  return attention;
}

afterEach(() => cleanup());

describe("the interruptions screen", () => {
  it("says what is read, kept and left alone before it opens Android's setting", async () => {
    const user = userEvent.setup();
    const attention = show({
      ...EMPTY,
      status: "access_missing",
      since: undefined,
    });

    const open = await screen.findByRole("button", {
      name: "Öppna Androids inställning",
    });
    for (const fact of [
      /Vilken app och kanal.*om du öppnade den/,
      /Antal aviseringar, avbrott och öppnade per dag, app och kanal.*tills du raderar det/,
      /Text, rubriker och avsändare\. Konversationer räknas bara per app/,
      /någon annan kanal efter en person kan det namnet ändå sparas/,
      /Ingen avisering tas bort, fördröjs, tystas eller ändras/,
      /Inget skickas till servern eller till Claude/,
      /stoppa den, radera siffrorna eller ta bort åtkomsten/,
      /Android varnar för/,
    ]) {
      const text = screen.getByText(fact);
      expect(text).toBeVisible();
      expect(
        text.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(attention.openAccessSettings).not.toHaveBeenCalled();

    await user.click(open);
    expect(attention.openAccessSettings).toHaveBeenCalledOnce();
  });

  it("can be left without opening Android", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const attention = fakeAttention({ ...EMPTY, status: "access_missing" });
    render(
      <AttentionScreen
        attention={attention}
        locale="sv"
        refreshKey={0}
        onBack={onBack}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Inte nu" }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(attention.openAccessSettings).not.toHaveBeenCalled();
  });

  it("says so when Android's access setting does not open", async () => {
    const user = userEvent.setup();
    const attention = show({ ...EMPTY, status: "access_missing" });
    attention.openAccessSettings.mockResolvedValueOnce({ opened: false });

    await user.click(
      await screen.findByRole("button", { name: "Öppna Androids inställning" }),
    );
    expect(
      await screen.findByText("Inställningen kunde inte öppnas."),
    ).toBeVisible();
  });

  it("helps with Android's restricted settings", async () => {
    const user = userEvent.setup();
    const attention = show({
      ...EMPTY,
      status: "access_missing",
      since: undefined,
    });

    await user.click(
      await screen.findByText("Säger Android att inställningen är begränsad?"),
    );
    await user.click(
      screen.getByRole("button", { name: "Öppna appinformationen" }),
    );
    expect(attention.openAppInfo).toHaveBeenCalledOnce();
  });

  it("shows the week first, and keeps received and interruptions apart", async () => {
    const user = userEvent.setup();
    show();

    const numbers = await screen.findByTestId("attention-totals");
    expect(numbers).toHaveTextContent("avbrott42lät eller vibrerade");
    expect(numbers).toHaveTextContent("aviseringar51kom, med eller utan ljud");
    expect(screen.getByText(/Utöver det 19 från samtal, larm/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Idag" }));
    expect(numbers).toHaveTextContent("avbrott6");
    expect(numbers).toHaveTextContent("aviseringar8");
  });

  it("ranks the apps by interruptions and opens the worst that could be silenced", async () => {
    const user = userEvent.setup();
    const attention = show();

    const rows = await screen.findAllByRole("listitem");
    const toggles = rows.map(
      (row) => within(row).getAllByRole("button")[0]!.textContent,
    );
    expect(toggles).toEqual([
      "Example Chat 25 avbrott Låt vara: konversationer",
      "Example Shop 17 avbrott Kan tystas: Offers",
    ]);
    expect(within(rows[0]!).getAllByRole("button")[0]).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      within(rows[1]!).getByText("17 avbrott · 21 aviseringar · 1 öppnad"),
    ).toBeVisible();

    await user.click(
      within(rows[1]!).getByRole("button", {
        name: "Ändra i Android: Example Shop, Offers",
      }),
    );
    expect(attention.openSourceSettings).toHaveBeenCalledWith({ id: "a1" });
    expect(await screen.findByText(/Ändrade du något/)).toBeVisible();
  });

  it("gathers an app's channels under it, and lists the quiet apps only when asked", async () => {
    const user = userEvent.setup();
    show({
      sources: [
        SHOP,
        { ...SHOP, id: "a2", channel: "Reminders", week: totals(12, 11) },
        CHAT,
        {
          ...CHAT,
          id: "c3",
          app: "Example Photos",
          conversation: false,
          week: totals(4, 0),
          advice: "rare",
        },
      ],
    });

    const rows = await screen.findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(
      "Example Shop 28 avbrott Kan tystas: 2 kanaler",
    );
    expect(
      within(rows[0]!)
        .getAllByRole("heading", { level: 5 })
        .map((channel) => channel.textContent),
    ).toEqual(["Offers", "Reminders"]);

    await user.click(screen.getByRole("button", { name: "Visa alla 3 appar" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Example Photos")).toBeVisible();
  });

  it("counts an app's conversations on one row beside its channels, and opens the app's settings from it", async () => {
    const user = userEvent.setup();
    const attention = show({
      sources: [
        { ...SHOP, id: "d1", app: "Example Chat", channel: "Tips" },
        CHAT,
      ],
    });

    const row = (await screen.findAllByRole("listitem"))[0]!;
    expect(row).toHaveTextContent("Example Chat 42 avbrott Kan tystas: Tips");
    expect(
      within(row)
        .getAllByRole("heading", { level: 5 })
        .map((name) => name.textContent),
    ).toEqual(["Konversationer och övrigt", "Tips"]);
    expect(within(row).getByText(/Räknas ihop för hela appen/)).toBeVisible();

    await user.click(
      within(row).getByRole("button", {
        name: "Ändra i Android: Example Chat",
      }),
    );
    expect(attention.openSourceSettings).toHaveBeenCalledWith({ id: "b2" });
  });

  it("names what an app sent outside its channels, also when it could be silenced", async () => {
    show({
      sources: [
        { ...SHOP, id: "e1", channel: undefined },
        { ...SHOP, id: "e2", advice: "rare", week: totals(0, 1), opened: 0 },
      ],
    });

    expect(
      await screen.findByText("Kan tystas: Övriga aviseringar"),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 5, name: "Övriga aviseringar" }),
    ).toBeVisible();
    expect(screen.queryByText(/Räknas ihop för hela appen/)).toBeNull();
    // A sound without a notification of its own says only that.
    expect(screen.getByText("1 avbrott")).toBeVisible();
  });

  it("shows an app whose name the phone cannot read", async () => {
    show({ sources: [{ ...SHOP, app: "Okänd app", channel: undefined }] });

    expect(
      await screen.findByRole("button", {
        name: "Okänd app 17 avbrott Kan tystas",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Ändra i Android: Okänd app" }),
    ).toBeVisible();
  });

  it("does not promise all apps when the phone's list is at its bound", async () => {
    show({
      sources: Array.from({ length: 40 }, (_, n) => ({
        ...SHOP,
        id: `m${n}`,
        app: `App ${n}`,
      })),
    });

    expect(
      await screen.findByRole("button", { name: "Visa 40 appar" }),
    ).toBeVisible();
    expect(
      screen.getByText(/rymmer 40 appar och kanaler.*räknar alla/),
    ).toBeVisible();
  });

  it("says so when Android's settings cannot be opened", async () => {
    const user = userEvent.setup();
    show({ sources: [{ ...SHOP, id: "gone" }] });

    await user.click(
      await screen.findByRole("button", { name: /^Ändra i Android/ }),
    );
    expect(
      await screen.findByText("Inställningen kunde inte öppnas."),
    ).toBeVisible();
  });

  it("shows access taken back, keeps the counts and offers to give it again", async () => {
    const user = userEvent.setup();
    const attention = show({
      status: "access_revoked",
      gaps: [{ from: Date.UTC(2027, 0, 9, 12), reason: "access_off" }],
    });

    expect(
      await screen.findByText(
        /inte längre åtkomst till aviseringar\. Inget har räknats sedan/,
      ),
    ).toBeVisible();
    expect(screen.getByTestId("attention-totals")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ge åtkomst igen" }));
    expect(attention.openAccessSettings).toHaveBeenCalledOnce();
  });

  it("starts counting again after a stop", async () => {
    const user = userEvent.setup();
    const attention = show({ status: "paused" });

    await user.click(
      await screen.findByRole("button", { name: "Börja räkna igen" }),
    );
    expect(attention.start).toHaveBeenCalledOnce();
    await waitFor(() => expect(attention.overview).toHaveBeenCalledTimes(2));
    expect(attention.deleteAll).not.toHaveBeenCalled();
  });

  it("reads again shortly when Android has not bound the listener yet", async () => {
    const attention = show({ ...EMPTY, status: "connecting" });

    await waitFor(() => expect(attention.overview).toHaveBeenCalledTimes(2), {
      timeout: 4000,
    });
  });

  it("stops counting", async () => {
    const user = userEvent.setup();
    const attention = show();
    const stop = await screen.findByRole("button", {
      name: "Stoppa räkningen",
    });
    attention.overview.mockResolvedValueOnce({
      ...COLLECTING,
      status: "paused",
    });

    await user.click(stop);
    expect(attention.stop).toHaveBeenCalledOnce();
    // The button is gone once it is stopped, so the focus is on the state line, which says so.
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent(
        /Räkningen är stoppad.*Börja räkna igen/,
      ),
    );
  });

  it("shows gaps with their reason", async () => {
    const user = userEvent.setup();
    show({
      gaps: [
        {
          from: Date.UTC(2027, 0, 8, 10),
          to: Date.UTC(2027, 0, 8, 11),
          reason: "restart",
        },
      ],
    });

    await user.click(await screen.findByText("1 lucka senaste 7 dagarna"));
    expect(
      screen.getByText(/Sidekick eller telefonen startades om/),
    ).toBeVisible();
  });

  it("never shows counts that cannot be read as zero, nor as Android's delay", async () => {
    const user = userEvent.setup();
    const attention = show({
      ...EMPTY,
      status: "connecting",
      since: undefined,
      storeProblem: true,
    });

    expect(
      await screen.findByText(
        "Siffrorna kan inte läsas just nu, så inget räknas.",
      ),
    ).toBeVisible();
    expect(screen.queryByTestId("attention-totals")).toBeNull();
    expect(screen.queryByText(/Inget har räknats/)).toBeNull();
    expect(screen.queryByText(/Väntar på att Android/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(attention.overview).toHaveBeenCalledTimes(2);
  });

  it("keeps showing the counts when the latest could not be saved", async () => {
    show({ storeProblem: true });

    expect(await screen.findByText(/kan inte sparas just nu/)).toBeVisible();
    expect(screen.getByTestId("attention-totals")).toBeVisible();
  });

  it("can delete counts that cannot be read after the access was taken back", async () => {
    const user = userEvent.setup();
    const attention = show({
      ...EMPTY,
      status: "access_missing",
      since: undefined,
      storeProblem: true,
    });

    expect(await screen.findByText(/kan inte läsas just nu/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Radera alla siffror" }),
    );
    attention.overview.mockResolvedValueOnce({
      ...COLLECTING,
      ...EMPTY,
      status: "access_missing",
      since: undefined,
    });
    await user.click(screen.getByRole("button", { name: "Ja, radera" }));
    expect(await screen.findByText("Alla siffror är raderade.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Radera alla siffror" }),
    ).toBeNull();
  });

  it("says what to expect before anything is counted", async () => {
    show(EMPTY);

    expect(await screen.findByText(/Inget har räknats än/)).toBeVisible();
  });

  it("says that a full store does not count everything", async () => {
    show({ full: true });

    expect(
      await screen.findByText(/Lagret är fullt, så en del räknas inte/),
    ).toBeVisible();
  });

  it("deletes everything only after a confirming tap", async () => {
    const user = userEvent.setup();
    const attention = show();

    await user.click(
      await screen.findByRole("button", { name: "Radera alla siffror" }),
    );
    expect(attention.deleteAll).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Ja, radera" });
    expect(confirm).toHaveFocus();
    expect(confirm).toHaveAccessibleDescription(
      /Det går inte att ångra\. Räkningen fortsätter sedan från noll\./,
    );
    attention.overview.mockResolvedValueOnce({ ...COLLECTING, ...EMPTY });
    await user.click(confirm);
    expect(attention.deleteAll).toHaveBeenCalledOnce();
    expect(attention.stop).not.toHaveBeenCalled();
    expect(await screen.findByText("Alla siffror är raderade.")).toBeVisible();
  });

  it("says so when not everything could be deleted", async () => {
    const user = userEvent.setup();
    const attention = show();
    attention.deleteAll.mockResolvedValueOnce({ deleted: false });

    await user.click(
      await screen.findByRole("button", { name: "Radera alla siffror" }),
    );
    await user.click(screen.getByRole("button", { name: "Ja, radera" }));
    expect(
      await screen.findByText("Allt kunde inte raderas. Försök igen."),
    ).toBeVisible();
    expect(screen.queryByText("Alla siffror är raderade.")).toBeNull();
  });

  it("sends a test notification and says when Sidekick may not", async () => {
    const user = userEvent.setup();
    const attention = show();
    attention.sendTestNotification.mockResolvedValueOnce({ sent: false });

    const test = await screen.findByRole("button", {
      name: "Skicka en testavisering",
    });
    await user.click(test);
    expect(
      await screen.findByText(/Sidekicks aviseringar är inte tillåtna/),
    ).toBeVisible();
    await user.click(test);
    expect(
      await screen.findByText("Skickad. Kom den fram till klockan?"),
    ).toBeVisible();
  });

  it("says that an old phone cannot do it", async () => {
    show({ ...EMPTY, supported: false, since: undefined });

    expect(await screen.findByText(/Android 10 eller nyare/)).toBeVisible();
  });

  it("speaks English", async () => {
    show({}, "en");

    expect(await screen.findByText("Example Shop")).toBeVisible();
    expect(screen.getByTestId("attention-totals")).toHaveTextContent(
      "interruptions42",
    );
    expect(screen.getByText("Could be silenced: Offers")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop counting" })).toBeVisible();
  });
});

function platformFor(): MobilePlatform & { pressBack: () => boolean } {
  let back: (() => boolean) | undefined;
  return {
    onBack: (handler) => {
      back = handler;
      return () => {
        if (back === handler) back = undefined;
      };
    },
    launchSearch: () => "",
    onLaunchSearch: () => () => undefined,
    onResume: () => () => undefined,
    safeAreaInsets: () => undefined,
    pressBack: () => back?.() ?? false,
  };
}

describe("the interruptions row in the settings", () => {
  it("opens the screen, and Back returns to the settings", async () => {
    const user = userEvent.setup();
    const native = fakeNative(() =>
      ok({ items: [], filters: {}, next_cursor: null }),
    );
    const platform = platformFor();
    render(
      <PairingGate native={native} platform={platform} locale="sv">
        <MobileApp
          transport={new CompanionRoomTransport(native)}
          platform={platform}
          locale="sv"
          native={native}
          attention={fakeAttention()}
        />
      </PairingGate>,
    );

    await user.click(await screen.findByRole("button", { name: "Fler val" }));
    await user.click(screen.getByRole("button", { name: "Inställningar" }));
    await user.click(await screen.findByRole("button", { name: "Avbrott" }));
    expect(await screen.findByText("Example Shop")).toBeVisible();
    expect(native.requests.some((r) => r.path.includes("attention"))).toBe(
      false,
    );

    platform.pressBack();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avbrott" })).toHaveFocus(),
    );
    expect(screen.queryByText("Example Shop")).toBeNull();
  });
});
