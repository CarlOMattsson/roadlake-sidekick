import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import type {
  AttentionCollected,
  AttentionOverview,
  AttentionPreview,
  AttentionRules,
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
  appId: "shop",
  app: "Example Shop",
  channel: "Offers",
  conversation: false,
  today: totals(3, 2),
  week: totals(21, 17),
  opened: 1,
  advice: "could_collect",
  ownChannel: true,
  appChannels: 2,
};

const CHAT: AttentionSource = {
  id: "b2",
  appId: "chat",
  app: "Example Chat",
  conversation: true,
  today: totals(5, 4),
  week: totals(30, 25),
  opened: 20,
  advice: "conversation",
  ownChannel: false,
  appChannels: 0,
};

const NO_RULES: AttentionRules = {
  problem: false,
  paused: false,
  items: [],
  changes: [],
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
  rules: NO_RULES,
  opened: [],
  openedProblem: false,
  digest: {
    state: "off",
    first: 720,
    second: 1050,
    waiting: 0,
    allowed: true,
    full: false,
    storeProblem: false,
    rulesLost: false,
  },
};

const REVIEW: AttentionCollected = {
  readable: true,
  groups: [
    {
      app: "Example Shop",
      channel: "Offers",
      items: [1, 2, 3, 4].map((n) => ({
        id: `c${n}`,
        at: Date.UTC(2027, 0, 9, 12) - n,
        title: `Offer ${n}`,
        lines: [`Half price ${n}`],
        waiting: n < 3,
        taskMade: false,
        revision: `r${n}`,
      })),
    },
  ],
};

/** What `collectedEntry` answers for an item of the review: that one alone, in its group. */
function entryOf(id: string): AttentionCollected {
  const [group] = REVIEW.groups;
  const items = group!.items.filter((item) => item.id === id);
  return { readable: true, groups: items.length ? [{ ...group!, items }] : [] };
}

const PREVIEW: AttentionPreview = {
  id: "r7",
  current: false,
  applied: { received: 21, interruptions: 17 },
  leftAlone: { received: 0, interruptions: 0 },
  unknown: { received: 0, interruptions: 0 },
  protectedApp: false,
  limits: [],
};

/** Noon on a day of January 2027 where the test runs: the screen names the local day. */
const noon = (day: number) => new Date(2027, 0, day, 12).getTime();

const DECIDED = {
  rules: {
    problem: false,
    paused: false,
    items: [
      { id: "r1", app: "Example Chat", whole: true, outcome: "protect" },
      {
        id: "r2",
        app: "Example Shop",
        channel: "Offers",
        whole: false,
        outcome: "pass",
      },
    ],
    changes: [
      {
        at: noon(9),
        app: "Example Chat",
        whole: true,
        outcome: "protect",
        before: "pass",
      },
      {
        at: noon(8),
        app: "Example News",
        channel: "Sport",
        whole: false,
        before: "pass",
      },
    ],
  },
  opened: [
    {
      id: "o4",
      app: "Example Shop",
      channel: "Offers",
      whole: false,
      at: noon(9),
    },
    { id: "o5", app: "Example News", whole: true, at: noon(8) },
  ],
} satisfies Partial<AttentionOverview>;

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
    openSourceSettings: vi.fn(
      (options: { id: string }): Promise<{ opened: boolean; entry?: string }> =>
        Promise.resolve(
          options.id === "gone"
            ? { opened: false }
            : { opened: true, entry: "o1" },
        ),
    ),
    deleteEverything: vi.fn(() => Promise.resolve({ deleted: true })),
    setHistory: vi.fn(() => Promise.resolve({ done: true })),
    deleteHistory: vi.fn(() => Promise.resolve({ done: true })),
    setDigestTimes: vi.fn(() => Promise.resolve({ done: true })),
    digest: vi.fn((): Promise<AttentionCollected> => Promise.resolve(REVIEW)),
    openCollected: vi.fn(() => Promise.resolve({ opened: true })),
    collectedEntry: vi.fn(({ id }: { id: string }) =>
      Promise.resolve(entryOf(id)),
    ),
    noteTaskMade: vi.fn(() => Promise.resolve({ done: true })),
    hideFromRecents: vi.fn(() => Promise.resolve()),
    rulesLostSeen: vi.fn(() => Promise.resolve({ done: true })),
    openAgain: vi.fn(() => Promise.resolve({ opened: true })),
    forgetOpened: vi.fn(() => Promise.resolve({ done: true })),
    previewRule: vi.fn((): ReturnType<SidekickAttentionPlugin["previewRule"]> =>
      Promise.resolve({ available: true, ...PREVIEW }),
    ),
    confirmRule: vi.fn(() => Promise.resolve({ done: true })),
    removeRule: vi.fn(() => Promise.resolve({ done: true })),
    undoRule: vi.fn(() => Promise.resolve({ done: true })),
    pauseRules: vi.fn(() => Promise.resolve({ done: true })),
    deleteRules: vi.fn(() => Promise.resolve({ done: true })),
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
      /^App, kanal, ljud och om du öppnade den\. Texten läses bara för stunden/,
      /Bara antal, krypterat i telefonen tills du raderar dem\. Text och avsändare sparas bara om du själv slår på det senare/,
      /Ingen avisering tas bort, fördröjs eller ändras\. Inget skickas/,
      /Android varnar för/,
    ]) {
      const text = screen.getByText(fact);
      expect(text).toBeVisible();
      expect(
        text.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // The whole of it is one tap away, exceptions included.
    await user.click(screen.getByText("Vad som läses och sparas"));
    for (const fact of [
      /Dessutom dina regler och vilka inställningar du öppnat i Android/,
      /Konversationer räknas bara per app/,
      /någon annan kanal efter en person kan det namnet ändå sparas/,
      /Det gör inte dina regler heller/,
      /Inget skickas till servern eller till Claude av sig självt\. Gör du en uppgift/,
    ])
      expect(screen.getByText(fact)).toBeVisible();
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
    expect(
      screen.getByText(/Utöver det 19 från samtal, larm.*det du själv skyddar/),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Idag" }));
    expect(numbers).toHaveTextContent("avbrott6");
    expect(numbers).toHaveTextContent("aviseringar8");
  });

  it("starts with the source that can be silenced and opens Android's setting for it", async () => {
    const user = userEvent.setup();
    const attention = show();

    const next = await screen.findByRole("region", { name: "Example Shop" });
    expect(next).toHaveTextContent("Offers: 17 avbrott på 7 dagar, 1 öppnad.");
    await user.click(
      within(next).getByRole("button", {
        name: "Ändra i Android: Example Shop, Offers",
      }),
    );
    expect(attention.openSourceSettings).toHaveBeenCalledWith({ id: "a1" });
    expect(
      await screen.findByText(
        "Example Shop, Offers finns nu i listan Öppnat i Android.",
      ),
    ).toBeVisible();
  });

  it("moves on to the next source once a setting was opened, until a week has passed", async () => {
    const next = { ...SHOP, id: "n1", appId: "news", app: "Example News" };
    const at = Date.now();
    show({ sources: [{ ...SHOP, openedAt: at - 60_000 }, next] });
    expect(
      await screen.findByRole("region", { name: "Example News" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Example Shop 17 avbrott Öppnad i/ }),
    ).toBeVisible();

    cleanup();
    show({ sources: [{ ...SHOP, openedAt: at - 8 * 86_400_000 }, next] });
    expect(
      await screen.findByRole("region", { name: "Example Shop" }),
    ).toBeVisible();
  });

  it("does not suggest what a rule covers, and says when nothing is left", async () => {
    show({ sources: [{ ...SHOP, rule: "pass" }, CHAT] });

    expect(
      await screen.findByText("Inget mer att tysta just nu."),
    ).toBeVisible();
    expect(screen.queryByText("Börja här")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Example Shop 17 avbrott Släpps alltid fram",
      }),
    ).toBeVisible();
  });

  it("takes the entry back when nothing was changed in Android", async () => {
    const user = userEvent.setup();
    const attention = show();

    await user.click(
      await screen.findByRole("button", { name: /^Ändra i Android/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Jag ändrade inget" }),
    );
    expect(attention.forgetOpened).toHaveBeenCalledWith({ id: "o1" });
    await waitFor(() =>
      expect(screen.queryByText(/finns nu i listan/)).toBeNull(),
    );
  });

  it("says so when the opened setting could not be written down", async () => {
    const user = userEvent.setup();
    const attention = show();
    attention.openSourceSettings.mockResolvedValueOnce({ opened: true });

    await user.click(
      await screen.findByRole("button", { name: /^Ändra i Android/ }),
    );
    expect(
      await screen.findByText(/gick inte att spara i listan/),
    ).toBeVisible();
  });

  it("ranks the apps by interruptions, each with where it stands", async () => {
    show();

    const rows = await screen.findAllByRole("listitem");
    expect(
      rows.map((row) => within(row).getAllByRole("button")[0]!.textContent),
    ).toEqual([
      "Example Chat 25 avbrott Låt vara: konversationer",
      "Example Shop 17 avbrott Kan tystas: Offers",
    ]);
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
          appId: "photos",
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
    await user.click(within(rows[0]!).getAllByRole("button")[0]!);
    expect(
      within(rows[0]!).getByRole("button", {
        name: /^Offers 17\savbrott\s· 21\saviseringar\s· 1\söppnad Kan tystas$/,
      }),
    ).toBeVisible();
    expect(
      within(rows[0]!).getByRole("button", { name: /^Reminders/ }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Visa alla 3 appar" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Example Photos")).toBeVisible();
  });

  it("keeps two apps with the same name apart", async () => {
    show({
      sources: [SHOP, { ...SHOP, id: "t1", appId: "twin", channel: "News" }],
    });

    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Example Shop 17 avbrott Kan tystas: Offers"),
      expect.stringContaining("Example Shop 17 avbrott Kan tystas: News"),
    ]);
  });

  it("names what an app sent outside its channels", async () => {
    const user = userEvent.setup();
    show({
      sources: [
        { ...SHOP, id: "e1", channel: undefined, ownChannel: false },
        {
          ...SHOP,
          id: "e2",
          channel: undefined,
          week: totals(0, 1),
          opened: 0,
        },
      ],
    });

    const row = await screen.findByRole("button", {
      name: "Example Shop 18 avbrott Kan tystas: 2 kanaler",
    });
    await user.click(row);
    expect(
      screen.getByRole("button", { name: /^Övriga aviseringar 17\savbrott/ }),
    ).toBeVisible();
    // A sound without a notification of its own says only that.
    expect(
      screen.getByRole("button", {
        name: /^Kanal utan namn 1\savbrott Kan tystas$/,
      }),
    ).toBeVisible();
  });

  it("shows an app whose name the phone cannot read", async () => {
    show({
      sources: [
        { ...SHOP, app: "Okänd app", channel: undefined, ownChannel: false },
      ],
    });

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
        appId: `m${n}`,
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

  it("says that the rules stay when the counts are deleted", async () => {
    const user = userEvent.setup();
    const attention = show(DECIDED);

    await user.click(
      await screen.findByRole("button", { name: "Radera alla siffror" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).toHaveAccessibleDescription(
      /Dina 2 regler och listan Öppnat i Android finns kvar\./,
    );
    await user.click(screen.getByRole("button", { name: "Ja, radera" }));
    expect(attention.deleteAll).toHaveBeenCalledOnce();
    expect(attention.deleteRules).not.toHaveBeenCalled();
  });

  it("deletes the rules on their own, after saying what that means", async () => {
    const user = userEvent.setup();
    const attention = show(DECIDED);

    await user.click(
      await screen.findByRole("button", { name: "Radera regler och lista" }),
    );
    const confirm = screen.getByRole("button", { name: "Ja, radera" });
    expect(confirm).toHaveAccessibleDescription(
      /^2 regler, reglernas historik och listan Öppnat i Android raderas\. Det går inte att ångra\. Det du har skyddat läses och räknas sedan.*Siffrorna finns kvar/,
    );
    await user.click(confirm);
    expect(attention.deleteRules).toHaveBeenCalledOnce();
    expect(attention.deleteAll).not.toHaveBeenCalled();
    expect(
      await screen.findByText("Reglerna och listan är raderade."),
    ).toBeVisible();
  });

  it("still offers rules and list for deletion when the access is gone", async () => {
    show({
      ...EMPTY,
      status: "access_missing",
      since: undefined,
      rules: DECIDED.rules,
    });

    expect(
      await screen.findByRole("button", { name: "Radera regler och lista" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Radera alla siffror" }),
    ).toBeNull();
  });

  it("says that an old phone cannot do it", async () => {
    show({ ...EMPTY, supported: false, since: undefined });

    expect(await screen.findByText(/Android 10 eller nyare/)).toBeVisible();
  });

  it("speaks English", async () => {
    show({}, "en");

    expect(
      await screen.findByRole("region", { name: "Example Shop" }),
    ).toBeVisible();
    expect(screen.getByTestId("attention-totals")).toHaveTextContent(
      "interruptions42",
    );
    expect(screen.getByText("Could be silenced: Offers")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop counting" })).toBeVisible();
  });
});

describe("what can be done about a source", () => {
  async function choices(overview: Partial<AttentionOverview> = {}) {
    const user = userEvent.setup();
    const attention = show(overview);
    await user.click(
      await screen.findByRole("button", { name: /^Andra val: / }),
    );
    return { user, attention };
  }

  it("offers Android's setting first and says that a rule changes no notification", async () => {
    await choices();

    const buttons = screen.getAllByRole("button").map((one) => one.textContent);
    expect(buttons.slice(0, 2)).toEqual(["Avbrott", "Ändra i Android"]);
    expect(
      screen.getByText(/^En regel ändrar ingen avisering\./),
    ).toBeVisible();
  });

  it("shows the past week and what is not known before a rule can be saved, and saves that rule", async () => {
    const { user, attention } = await choices();
    attention.previewRule.mockResolvedValueOnce({
      available: true,
      ...PREVIEW,
      leftAlone: { received: 3, interruptions: 1 },
      unknown: { received: 5, interruptions: 2 },
      limits: ["channel_not_kept", "protected_not_per_app"],
    });

    expect(screen.queryByRole("button", { name: "Spara regeln" })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: /^Släpp alltid fram/ }),
    );
    expect(attention.previewRule).toHaveBeenCalledWith({
      source: "a1",
      whole: false,
      outcome: "pass",
    });
    expect(
      await screen.findByText(
        /hade gällt 21\saviseringar och 17\savbrott\. 3\saviseringar och 1\savbrott från appen/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Om 5\saviseringar och 2\savbrott går det inte att säga.*skyddat är inte med/,
      ),
    ).toBeVisible();
    expect(attention.confirmRule).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Spara regeln" }));
    expect(attention.confirmRule).toHaveBeenCalledWith({ id: "r7" });
    expect(await screen.findByText("Regeln är sparad.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ångra" }));
    expect(attention.undoRule).toHaveBeenCalledOnce();
    expect(await screen.findByText("Ändringen är ångrad.")).toBeVisible();
  });

  it("undoes one change however fast the button is pressed", async () => {
    const { user, attention } = await choices();
    await user.click(screen.getByRole("button", { name: /^Skydda/ }));
    await user.click(
      await screen.findByRole("button", { name: "Spara regeln" }),
    );
    let answer: (value: { done: boolean }) => void = () => undefined;
    attention.undoRule.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const undo = await screen.findByRole("button", { name: "Ångra" });
    await user.dblClick(undo);
    expect(attention.undoRule).toHaveBeenCalledOnce();
    act(() => answer({ done: true }));
    expect(await screen.findByText("Ändringen är ångrad.")).toBeVisible();
  });

  it("lists the channels of a whole app, and says what later ones get", async () => {
    const { user, attention } = await choices();
    attention.previewRule.mockResolvedValueOnce({
      available: true,
      ...PREVIEW,
      replaces: "pass",
      channels: { names: ["Offers", "Orders"], count: 3 },
    });

    await user.click(screen.getByRole("button", { name: "Hela appen" }));
    await user.click(screen.getByRole("button", { name: /^Skydda/ }));
    expect(attention.previewRule).toHaveBeenCalledWith({
      source: "a1",
      whole: true,
      outcome: "protect",
    });
    expect(
      await screen.findByText(
        /^Kanaler: Offers, Orders, 1 utan namn\. Kanaler som appen får senare skyddas också\..*Den ersätter din regel: Släpps alltid fram\./,
      ),
    ).toBeVisible();
  });

  it("offers only protection for an app whose channels are all conversations", async () => {
    const user = userEvent.setup();
    show();

    await user.click(
      await screen.findByRole("button", { name: /^Example Chat/ }),
    );
    await user.click(
      screen.getByRole("button", { name: /^Konversationer och övrigt/ }),
    );
    expect(screen.getByText("Regeln gäller hela appen.")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Skydda/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Släpp alltid/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Kanalen" })).toBeNull();
  });

  it("removes a rule that is there already", async () => {
    const { user, attention } = await choices();
    attention.previewRule.mockResolvedValueOnce({
      available: true,
      ...PREVIEW,
      current: true,
      replaces: "pass",
    });

    await user.click(
      screen.getByRole("button", { name: /^Släpp alltid fram/ }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Ta bort regeln" }),
    );
    expect(attention.removeRule).toHaveBeenCalledWith({ id: "r7" });
    expect(await screen.findByText("Regeln är borttagen.")).toBeVisible();
  });

  it("does not say saved when the phone could not save", async () => {
    const { user, attention } = await choices();
    attention.confirmRule.mockResolvedValueOnce({ done: false });

    await user.click(screen.getByRole("button", { name: /^Skydda/ }));
    await user.click(
      await screen.findByRole("button", { name: "Spara regeln" }),
    );
    expect(
      await screen.findByText("Det gick inte. Försök igen."),
    ).toBeVisible();
    expect(screen.queryByText("Regeln är sparad.")).toBeNull();
  });

  it("offers to try again when the rule cannot be tried", async () => {
    const { user, attention } = await choices();
    attention.previewRule.mockResolvedValueOnce({ available: false });

    await user.click(screen.getByRole("button", { name: /^Skydda/ }));
    expect(await screen.findByText("Regeln kunde inte provas.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(
      await screen.findByRole("button", { name: "Spara regeln" }),
    ).toBeVisible();
  });
});

describe("the rules and the way back", () => {
  it("lists them, removes one and undoes the latest change", async () => {
    const user = userEvent.setup();
    const attention = show(DECIDED);

    await user.click(await screen.findByText("Dina regler (2)"));
    expect(
      screen.getByText(
        /^9 januari.*\. Skyddad av dig, förut: Släpps alltid fram$/,
      ),
    ).toBeVisible();
    expect(screen.getByText(/^8 januari.*\. Regeln togs bort$/)).toBeVisible();
    await user.click(
      screen.getByRole("button", {
        name: "Ta bort regeln: Example Chat, hela appen",
      }),
    );
    expect(attention.removeRule).toHaveBeenCalledWith({ id: "r1" });
    expect(await screen.findByText("Regeln är borttagen.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ångra den senaste" }));
    expect(attention.undoRule).toHaveBeenCalledOnce();
  });

  it("takes back one of the latest changes however fast the button is pressed", async () => {
    const user = userEvent.setup();
    const attention = show(DECIDED);
    attention.undoRule.mockImplementation(() => new Promise(() => undefined));

    await user.click(await screen.findByText("Dina regler (2)"));
    await user.dblClick(
      screen.getByRole("button", { name: "Ångra den senaste" }),
    );
    expect(attention.undoRule).toHaveBeenCalledOnce();
  });

  it("pauses every rule with one switch, and says what stays protected", async () => {
    const user = userEvent.setup();
    const attention = show(DECIDED);

    await user.click(await screen.findByText("Dina regler (2)"));
    attention.overview.mockResolvedValueOnce({
      ...COLLECTING,
      ...DECIDED,
      rules: { ...DECIDED.rules, paused: true },
    });
    const pause = screen.getByRole("switch", { name: "Pausa alla regler" });
    expect(pause).not.toBeChecked();
    await user.click(pause);
    expect(attention.pauseRules).toHaveBeenCalledWith({ paused: true });
    expect(await screen.findByText("Dina regler (2), pausade")).toBeVisible();
    expect(screen.getByText(/skyddat också under en paus/)).toBeVisible();
  });

  it("leads back to a setting that was opened", async () => {
    const user = userEvent.setup();
    const attention = show(DECIDED);

    await user.click(await screen.findByText("Öppnat i Android (2)"));
    expect(screen.getByText(/ser inte vad du ändrade i Android/)).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Ändra i Android: Example News" }),
    );
    expect(attention.openAgain).toHaveBeenCalledWith({ id: "o5" });
    await user.click(
      screen.getByRole("button", {
        name: "Ta bort ur listan: Example Shop, Offers",
      }),
    );
    expect(attention.forgetOpened).toHaveBeenCalledWith({ id: "o4" });
  });

  it("never shows rules that cannot be read as none", async () => {
    show({ rules: { ...NO_RULES, problem: true }, openedProblem: true });

    expect(
      await screen.findByText(/^Dina regler kan inte läsas just nu\./),
    ).toBeVisible();
    expect(screen.getByText(/^Listan Öppnat i Android kan inte/)).toBeVisible();
  });
});

describe("collecting for the digest", () => {
  const ON = {
    digest: {
      ...COLLECTING.digest,
      state: "on",
      waiting: 2,
      nextAt: Date.now(),
    },
    rules: {
      ...NO_RULES,
      items: [
        {
          id: "r1",
          app: "Example Shop",
          channel: "Offers",
          whole: false,
          outcome: "digest",
        },
      ],
    },
  } satisfies Partial<AttentionOverview>;

  async function review(overview: Partial<AttentionOverview> = {}) {
    const user = userEvent.setup();
    const attention = show({ ...ON, ...overview });
    await user.click(await screen.findByRole("button", { name: /^Samlat / }));
    return { user, attention };
  }

  it("says all that is stored before the owner turns it on, and stores nothing until then", async () => {
    const user = userEvent.setup();
    const attention = show();

    await user.click(
      await screen.findByRole("button", { name: /^Samla aviseringar Av\./ }),
    );
    const yes = screen.getByRole("button", { name: "Slå på och spara text" });
    for (const fact of [
      /rubrik och text i aviseringar från alla dina appar, också de du inte samlar/,
      /i den här telefonen i högst 30 dagar\. Inget skickas/,
      /det du själv skyddar\. Koder .* kan missas/,
      /sparas det den visar då\. .*rader från innan du slog på eller raderade/,
      /Ligger kvar och låter som förut/,
      /Stänger du av raderas text, rubriker och avsändare som har sparats\. Siffror per app och kanal, regler och listan Öppnat i Android finns kvar/,
    ]) {
      const text = screen.getByText(fact);
      expect(text).toBeVisible();
      expect(
        text.compareDocumentPosition(yes) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(attention.setHistory).not.toHaveBeenCalled();
    expect(attention.digest).not.toHaveBeenCalled();
    attention.overview.mockResolvedValue({ ...COLLECTING, ...ON });
    await user.click(yes);
    expect(attention.setHistory).toHaveBeenCalledWith({ on: true });
    expect(await screen.findByText("Offer 1")).toBeVisible();
  });

  it("asks for the yes before a rule that collects can be saved", async () => {
    const user = userEvent.setup();
    const attention = show();

    await user.click(
      await screen.findByRole("button", { name: /^Andra val: / }),
    );
    await user.click(screen.getByRole("button", { name: /^Samla / }));
    expect(attention.previewRule).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Spara regeln" })).toBeNull();
    attention.overview.mockResolvedValue({
      ...COLLECTING,
      digest: ON.digest,
    });
    await user.click(
      screen.getByRole("button", { name: "Slå på och spara text" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Spara regeln" }),
    );
    expect(attention.previewRule).toHaveBeenCalledWith({
      source: "a1",
      whole: false,
      outcome: "digest",
    });
    expect(attention.confirmRule).toHaveBeenCalledWith({ id: "r7" });
  });

  it("does not say that it is on when the phone could not turn it on", async () => {
    const user = userEvent.setup();
    const attention = show();
    attention.setHistory.mockResolvedValueOnce({ done: false });

    await user.click(
      await screen.findByRole("button", { name: /^Samla aviseringar/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Slå på och spara text" }),
    );
    expect(
      await screen.findByText("Det gick inte. Försök igen."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Slå på och spara text" }),
    ).toBeVisible();
  });

  it("shows what was collected by app, and opens the app", async () => {
    const { user, attention } = await review();

    expect(await screen.findByText("Offer 1")).toBeVisible();
    expect(screen.getByText("Half price 1")).toBeVisible();
    expect(screen.getByText(/^Offers · 4\ssamlade$/)).toBeVisible();
    expect(screen.queryByText("Offer 4")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Visa alla 4: Example Shop, Offers" }),
    );
    expect(screen.getByText("Offer 4")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Öppna Example Shop" }),
    );
    expect(attention.openCollected).toHaveBeenCalledWith({ id: "c1" });
  });

  it("keeps the earlier time first, and saves no two equal times", async () => {
    const { user, attention } = await review();

    const first = await screen.findByLabelText("Första");
    expect(first).toHaveValue("12:00");
    fireEvent.change(first, { target: { value: "17:30" } });
    expect(screen.getByText("Välj två olika tider.")).toBeVisible();
    expect(attention.setDigestTimes).not.toHaveBeenCalled();
    fireEvent.change(first, { target: { value: "20:15" } });
    expect(attention.setDigestTimes).toHaveBeenCalledWith({
      first: 1050,
      second: 1215,
    });
    expect(await screen.findByText("Tiderna är sparade.")).toBeVisible();

    // A second choice while the first is being saved is saved too.
    attention.setDigestTimes.mockClear();
    const second = screen.getByLabelText("Andra");
    fireEvent.change(second, { target: { value: "21:00" } });
    fireEvent.change(second, { target: { value: "22:00" } });
    expect(attention.setDigestTimes).toHaveBeenLastCalledWith({
      first: 1050,
      second: 1320,
    });
    expect(screen.getByLabelText("Första")).toHaveValue("17:30");
    expect(user).toBeDefined();
  });

  it("says that access is off while what is stored still shows and can be deleted", async () => {
    const { user, attention } = await review({ status: "access_revoked" });

    expect(
      await screen.findByText(
        /^Åtkomsten till aviseringar är av, så inget nytt samlas\. .*högst 30 dagar/,
      ),
    ).toBeVisible();
    expect(await screen.findByText("Offer 1")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Radera sparad text" }),
    );
    await user.click(screen.getByRole("button", { name: "Ja, radera" }));
    expect(attention.deleteHistory).toHaveBeenCalledOnce();
    expect(await screen.findByText("Sparad text är raderad.")).toBeVisible();
  });

  it("deletes everything stored when it is turned off", async () => {
    const { user, attention } = await review();

    await user.click(
      await screen.findByRole("button", { name: "Stäng av och radera text" }),
    );
    const confirm = screen.getByRole("button", { name: "Ja, radera" });
    expect(confirm).toHaveAccessibleDescription(
      /sparats ur aviseringar raderas\..*Reglerna samlar inget/,
    );
    await user.click(confirm);
    expect(attention.setHistory).toHaveBeenCalledWith({ on: false });
    expect(
      await screen.findByText("Samlingen är av och sparad text är raderad."),
    ).toBeVisible();
  });

  it("never shows what cannot be read as nothing collected", async () => {
    const user = userEvent.setup();
    const attention = show(ON);
    attention.digest.mockResolvedValue({ readable: false, groups: [] });

    await user.click(await screen.findByRole("button", { name: /^Samlat / }));
    expect(
      await screen.findByText("Det samlade kan inte läsas just nu."),
    ).toBeVisible();
    expect(screen.queryByText("Inget är samlat just nu.")).toBeNull();
  });

  it("still suggests silencing what is collected, since it sounds as before", async () => {
    show({ ...ON, sources: [{ ...SHOP, rule: "digest" }] });

    expect(
      await screen.findByText(/^Samlas redan, men låter tills du tystar den/),
    ).toBeVisible();
  });

  it("says that a rule collects nothing while collecting is off", async () => {
    const user = userEvent.setup();
    show({ rules: ON.rules });

    await user.click(await screen.findByText("Dina regler (1)"));
    expect(
      screen.getByText("Inget samlas, för samlingen är av."),
    ).toBeVisible();
  });

  it("says that the collected text goes with the counts, and can delete it all at once", async () => {
    const user = userEvent.setup();
    const attention = show(ON);

    await user.click(
      await screen.findByRole("button", { name: "Radera siffror och samlat" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).toHaveAccessibleDescription(
      /avsändare som har sparats ur aviseringar raderas också/,
    );
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    await user.click(screen.getByRole("button", { name: "Radera allt" }));
    await user.click(screen.getByRole("button", { name: "Ja, radera" }));
    expect(attention.deleteEverything).toHaveBeenCalledOnce();
    expect(await screen.findByText("Allt är raderat.")).toBeVisible();
  });

  it("says that deleting everything turns collecting off, and that deleting the rules does not", async () => {
    const user = userEvent.setup();
    show({ ...DECIDED, digest: ON.digest });

    await user.click(
      await screen.findByRole("button", { name: "Radera regler och lista" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).toHaveAccessibleDescription(
      /Samlingen är fortfarande på, så text, rubriker och avsändare från det du har skyddat sparas från och med då\./,
    );
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    await user.click(screen.getByRole("button", { name: "Radera allt" }));
    const confirm = screen.getByRole("button", { name: "Ja, radera" });
    expect(confirm).toHaveAccessibleDescription(
      /Samlingen stängs av, så ingen text sparas förrän du slår på den igen\./,
    );
    expect(confirm).not.toHaveAccessibleDescription(/sparas från och med då/);
  });

  it("warns of stored text also when the rules that are deleted cannot be read", async () => {
    const user = userEvent.setup();
    show({
      digest: ON.digest,
      rules: { problem: true, paused: false, items: [], changes: [] },
    });

    await user.click(
      await screen.findByRole("button", { name: "Radera regler och lista" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).toHaveAccessibleDescription(
      /Samlingen är fortfarande på, så text, rubriker och avsändare från det du har skyddat sparas från och med då\./,
    );
  });

  it("does not speak of stored text when the rules are deleted while collecting is off", async () => {
    const user = userEvent.setup();
    show(DECIDED);

    await user.click(
      await screen.findByRole("button", { name: "Radera regler och lista" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).not.toHaveAccessibleDescription(/Samlingen/);
  });

  it("says what stays when the stored text is deleted or collecting is turned off", async () => {
    const { user } = await review();
    const stays =
      /Text, rubriker och avsändare .*raderas.*Siffror per app och kanal, dina regler och listan Öppnat i Android finns kvar\./;

    await user.click(
      await screen.findByRole("button", { name: "Radera sparad text" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).toHaveAccessibleDescription(stays);
    await user.click(screen.getByRole("button", { name: "Avbryt" }));
    await user.click(
      screen.getByRole("button", { name: "Stäng av och radera text" }),
    );
    expect(
      screen.getByRole("button", { name: "Ja, radera" }),
    ).toHaveAccessibleDescription(stays);
  });

  it("says that lost rules took the protection with them, until the owner has seen it", async () => {
    const user = userEvent.setup();
    const attention = show({
      digest: { ...COLLECTING.digest, rulesLost: true },
    });

    expect(
      await screen.findByText(
        /^Dina regler gick förlorade\. Skydda på nytt.*Samlingen är av tills du slår på den/,
      ),
    ).toBeVisible();
    // The yes to keeping text is not asked for as if the protection were still there.
    await user.click(
      screen.getByRole("button", { name: /^Samla aviseringar / }),
    );
    expect(
      screen.getAllByText(/^Dina regler gick förlorade/).at(-1),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Tillbaka till Avbrott" }),
    );
    attention.overview.mockResolvedValue(COLLECTING);
    await user.click(screen.getByRole("button", { name: "Jag har sett det" }));
    expect(attention.rulesLostSeen).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.queryByText(/^Dina regler gick förlorade/)).toBeNull(),
    );
  });

  it("keeps the review out of the recent apps while it shows", async () => {
    const { user, attention } = await review();

    expect(await screen.findByText("Offer 1")).toBeVisible();
    expect(attention.hideFromRecents.mock.calls).toEqual([[{ on: true }]]);
    expect(attention.hideFromRecents.mock.invocationCallOrder[0]).toBeLessThan(
      attention.digest.mock.invocationCallOrder[0]!,
    );
    await user.click(
      screen.getByRole("button", { name: "Tillbaka till Avbrott" }),
    );
    expect(attention.hideFromRecents).toHaveBeenLastCalledWith({ on: false });
  });

  it("says that it was the app that could not be opened", async () => {
    const { user, attention } = await review();
    attention.openCollected.mockResolvedValueOnce({ opened: false });

    await user.click(
      await screen.findByRole("button", { name: "Öppna Example Shop" }),
    );
    expect(await screen.findByText("Appen kunde inte öppnas.")).toBeVisible();
  });

  it("does not claim that no text is kept while it is", async () => {
    const user = userEvent.setup();
    show(ON);

    await user.click(await screen.findByText("Vad som läses och sparas"));
    expect(
      screen.getByText(/^Sparas i högst 30 dagar, för du har slagit på det/),
    ).toBeVisible();
    expect(screen.queryByText(/läses bara för stunden/)).toBeNull();
    expect(screen.queryByText(/^Sparas inte/)).toBeNull();
  });
});

function platformFor(launch = ""): MobilePlatform & {
  pressBack: () => boolean;
  hint: (search: string) => void;
} {
  let back: (() => boolean) | undefined;
  let onHint: ((search: string) => void) | undefined;
  return {
    onBack: (handler) => {
      back = handler;
      return () => {
        if (back === handler) back = undefined;
      };
    },
    launchSearch: () => launch,
    onLaunchSearch: (handler) => {
      onHint = handler;
      return () => undefined;
    },
    onResume: () => () => undefined,
    safeAreaInsets: () => undefined,
    pressBack: () => back?.() ?? false,
    hint: (search) => act(() => onHint?.(search)),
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
    expect(
      await screen.findByRole("region", { name: "Example Shop" }),
    ).toBeVisible();
    expect(native.requests.some((r) => r.path.includes("attention"))).toBe(
      false,
    );

    // Back leaves the step in first, then the screen.
    await user.click(screen.getByRole("button", { name: /^Andra val: / }));
    expect(screen.getByText("I Sidekick")).toBeVisible();
    platform.pressBack();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Andra val: / }),
      ).toHaveFocus(),
    );
    expect(screen.queryByText("I Sidekick")).toBeNull();
    platform.pressBack();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Avbrott" })).toHaveFocus(),
    );
    expect(screen.queryByText("Börja här")).toBeNull();
  });

  it("opens what was collected from the digest's notification, cold and warm", async () => {
    const native = fakeNative(() =>
      ok({ items: [], filters: {}, next_cursor: null }),
    );
    const platform = platformFor("?view=digest");
    const attention = fakeAttention({
      digest: { ...COLLECTING.digest, state: "on" },
    });
    render(
      <PairingGate native={native} platform={platform} locale="sv">
        <MobileApp
          transport={new CompanionRoomTransport(native)}
          platform={platform}
          locale="sv"
          native={native}
          attention={attention}
        />
      </PairingGate>,
    );

    expect(await screen.findByText("Offer 1")).toBeVisible();
    platform.hint("?view=today");
    await waitFor(() => expect(screen.queryByText("Offer 1")).toBeNull());
    expect(screen.queryByRole("heading", { name: "Avbrott" })).toBeNull();
    platform.hint("?view=digest");
    expect(await screen.findByText("Offer 1")).toBeVisible();
    // Back leaves it for the interruptions, then the settings, then the rooms.
    act(() => void platform.pressBack());
    expect(screen.queryByText("Offer 1")).toBeNull();
    expect(screen.getByText("Börja här")).toBeVisible();
  });

  it("opens the settings for the hint that leads there", async () => {
    const native = fakeNative(() =>
      ok({ items: [], filters: {}, next_cursor: null }),
    );
    const platform = platformFor("?view=settings");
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
    expect(
      await screen.findByRole("button", { name: "Avbrott" }),
    ).toBeVisible();
  });

  it("leaves the room and its form as they are under a screen a hint puts on top", async () => {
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
    await user.click(await screen.findByRole("button", { name: "Inköp" }));
    const before = await screen.findByRole("button", { name: "Inköp" });
    expect(before).toHaveAttribute("aria-current", "page");

    platform.hint("?view=digest");
    await screen.findByRole("button", { name: /^Slå på och spara text/ });
    act(() => void platform.pressBack());
    act(() => void platform.pressBack());
    // The settings under it are named after the room that Back really leads to.
    expect(
      within(screen.getByRole("region", { name: "Inställningar" })).getByRole(
        "button",
        { name: "Tillbaka till Inköp" },
      ),
    ).toBeVisible();
    act(() => void platform.pressBack());
    expect(screen.getByRole("button", { name: "Inköp" })).toBe(before);
    expect(before).toHaveAttribute("aria-current", "page");
  });

  it("opens the interruptions themselves after another link has followed the digest's", async () => {
    const user = userEvent.setup();
    const native = fakeNative(() =>
      ok({ items: [], filters: {}, next_cursor: null }),
    );
    const platform = platformFor("?view=digest");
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
    await screen.findByRole("button", { name: /^Slå på och spara text/ });
    platform.hint("?view=settings");
    await user.click(await screen.findByRole("button", { name: "Avbrott" }));
    expect(await screen.findByText("Börja här")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Slå på och spara text/ }),
    ).toBeNull();
  });
});
