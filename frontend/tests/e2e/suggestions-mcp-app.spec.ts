import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import {
  deliverToolResult,
  openSimulatedApp,
  readBuiltApp,
  settled,
  simulatedHostState,
  waitForAppInitialized,
  type AppLocale,
} from "./mcp-host-fixture";
import { cutBesideApprove } from "./cut-text";
import {
  details,
  emptyPage,
  groupDecided,
  inboxPage,
  longGroupPage,
  LONG_NAME,
  reviewItems,
  sid,
  suggestionReplies,
} from "./suggestions-fixtures";
import { quietStart } from "./start-home-fixtures";

// The Start room's suggestion inbox on the SIMULATED host (mcp-host-fixture.ts): every tool answer is a fixture, no
// backend, no database, no network. This is not a run in a real Claude or Android host. With SUGGESTION_SHOTS=<dir>
// each test also writes its screenshots there.

type Open = {
  width: number;
  height?: number;
  theme?: "light" | "dark";
  locale?: AppLocale;
  displayMode?: "inline" | "fullscreen";
  tool?: string;
  result?: unknown;
  replies?: Record<string, unknown>;
  refuseFullscreen?: boolean;
};

async function open(page: Page, options: Open) {
  const theme = options.theme ?? "light";
  const locale = options.locale ?? "sv";
  await page.clock.setFixedTime(new Date("2026-11-23T08:00:00Z"));
  await page.emulateMedia({ colorScheme: theme });
  const opened = await openSimulatedApp(page, {
    resource: readBuiltApp("sidekick", locale),
    width: options.width,
    height: options.height ?? 844,
    hostContext: {
      locale,
      theme,
      displayMode: options.displayMode ?? "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { id: 1, tool: { name: options.tool ?? "list_suggestions" } },
      platform: options.width >= 1024 ? "desktop" : "mobile",
    },
    hostCapabilities: { serverTools: {}, message: {} },
    replies: { ...suggestionReplies, ...options.replies },
    refuseFullscreen: options.refuseFullscreen,
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, options.result ?? inboxPage);
  await settled(opened.app);
  return opened;
}

async function shot(page: Page, name: string) {
  const out = process.env.SUGGESTION_SHOTS;
  if (!out) return;
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
}

const card = (app: FrameLocator, title: string) =>
  app.locator("article.sk-decision", {
    has: app.getByRole("heading", { name: title }),
  });

test("the inbox groups the safe ones, three per confirmation, and approves them with Ångra", async ({
  page,
}) => {
  const { app, failures, networkRequests } = await open(page, {
    width: 390,
    replies: { decide_suggestions: groupDecided },
  });
  await expect(
    app.getByRole("heading", { level: 2, name: "Förslag" }),
  ).toBeVisible();
  await expect(app.getByText("Från Morgonmejl", { exact: true })).toBeVisible();
  await expect(app.getByText("Säkra förslag (4)")).toBeVisible();
  // Only the first three form the batch; the fourth waits for the next confirmation.
  await expect(
    app.getByRole("button", { name: /Skapa uppgift: Ring Karin/ }),
  ).toBeVisible();
  await expect(app.getByText("Beställ kakel till badrummet")).toHaveCount(0);
  await expect(app.getByText("Visar 3 av 4, högst 3 åt gången")).toBeVisible();
  await expect(app.getByText("Att granska (3)")).toBeVisible();
  await shot(page, "inbox-390-light-sv");

  await app.getByRole("button", { name: "Godkänn 3 valda" }).click();
  await expect(
    app.getByRole("status").filter({ hasText: "Godkända: 3 förslag" }),
  ).toBeVisible();
  await expect(app.getByRole("button", { name: "Ångra" })).toBeVisible();
  const { calls } = await simulatedHostState(page);
  // A part of the server's group (the first three of four) is decided card by card, never with the group's digest.
  const decide = calls.find((call) => call.name === "decide_suggestions");
  expect(decide?.arguments.items).toEqual(
    [1, 2, 3].map((n) => ({
      suggestion_id: sid(n),
      expected_version: 1,
      decision: "approve",
    })),
  );
  expect(calls.some((call) => call.name === "approve_suggestion_group")).toBe(
    false,
  );
  await shot(page, "inbox-390-group-approved");

  await app.getByRole("button", { name: "Ångra" }).click();
  await expect
    .poll(
      async () =>
        (await simulatedHostState(page)).calls.filter(
          (call) => call.name === "undo_suggestion",
        ).length,
    )
    .toBe(3);
  expect(failures).toEqual([]);
  expect(networkRequests()).toBe(0);
});

test("a suspicious card has no Godkänn; Granska opens its detail with the quote and Godkänn ändå asks first", async ({
  page,
}) => {
  const { app } = await open(page, { width: 390 });
  const suspicious = card(app, "Skapa uppgift: Betala ny faktura");
  await expect(suspicious.getByText("Misstänkt förslag")).toBeVisible();
  await expect(
    suspicious.getByRole("button", { name: "Godkänn", exact: true }),
  ).toHaveCount(0);
  await suspicious.getByRole("button", { name: "Granska" }).click();
  await expect(
    app.getByText("Ur mejlet, inte skrivet av Sidekick"),
  ).toBeVisible();
  // A web address in the quote is its domain name in plain text, never a link.
  await expect(app.locator("blockquote")).toContainText("pay.example.net");
  await expect(app.locator("blockquote a")).toHaveCount(0);
  await expect(app.getByText(/Inte bland de säkra:/)).toBeVisible();
  await shot(page, "detail-390-suspicious");
  await app.getByRole("button", { name: "Godkänn ändå" }).click();
  await expect(app.getByText("Godkänna ett misstänkt förslag?")).toBeVisible();
  await expect(app.getByRole("button", { name: "Avbryt" })).toBeFocused();
});

test("one card approves with Ångra in the bar and holds its place as its receipt", async ({
  page,
}) => {
  const { app } = await open(page, { width: 390 });
  const erik = card(app, "Skapa uppgift: Svara Erik om hyresgästen");
  const before = await erik.boundingBox();
  await erik.getByRole("button", { name: "Godkänn", exact: true }).click();
  await expect(
    app.getByText("Tillagd: Svara Erik om hyresgästen"),
  ).toBeVisible();
  const held = app.locator("article.sk-decision--decided");
  const after = await held.boundingBox();
  expect(Math.round(after?.height ?? 0)).toBe(Math.round(before?.height ?? -1));
  const decide = (await simulatedHostState(page)).calls.find(
    (call) => call.name === "decide_suggestions",
  );
  expect(decide?.arguments.items).toEqual([
    { suggestion_id: sid(7), expected_version: 1, decision: "approve" },
  ]);
  await shot(page, "inbox-390-card-approved");
  await app.getByRole("button", { name: "Ångra" }).click();
  await expect
    .poll(
      async () =>
        (await simulatedHostState(page)).calls.find(
          (call) => call.name === "undo_suggestion",
        )?.arguments,
    )
    .toMatchObject({ suggestion_id: sid(7), expected_version: 2 });
});

for (const theme of ["light", "dark"] as const)
  test(`a wide frame opens a card beside the inbox (${theme})`, async ({
    page,
  }) => {
    const { app } = await open(page, { width: 1440, height: 900, theme });
    await shot(page, `inbox-1440-${theme}`);
    await app.getByRole("button", { name: "Skapa kontakt: Lena Holm" }).click();
    await expect(
      app.locator("[data-pane='detail']").getByText("Kontrollen var osäker"),
    ).toBeVisible();
    await expect(
      app
        .locator("[data-pane='detail']")
        .getByText("Ur mejlet, inte skrivet av Sidekick"),
    ).toBeVisible();
    await expect(
      app.locator(`[data-sk-record="start:suggestion:${sid(5)}"]`),
    ).toHaveAttribute("aria-current", "true");
    await shot(page, `detail-1440-${theme}`);
  });

for (const width of [740, 390, 360] as const)
  test(`the inline card holds the group within a phone's card height at ${width}`, async ({
    page,
  }) => {
    const { app } = await open(page, { width, displayMode: "inline" });
    const inline = app.locator(".start-inline .sk-card").first();
    await expect(inline.getByText("4 säkra förslag")).toBeVisible();
    await expect(
      app.getByRole("button", { name: "Öppna alla 7 förslag" }),
    ).toBeVisible();
    const box = await inline.boundingBox();
    expect(box?.height ?? 999).toBeLessThanOrEqual(450);
    await shot(page, `inline-${width}-light`);
  });

test("one suggestion that fits its card shows all that approving sets, over Godkänn", async ({
  page,
}) => {
  const { app } = await open(page, {
    width: 320,
    displayMode: "inline",
    tool: "get_suggestion",
    result: { suggestion: details[sid(5)] },
  });
  for (const value of ["Projektledare", "Holm Bygg", "lena.holm@example.org"])
    await expect(app.getByText(value)).toBeVisible();
  await expect(app.getByRole("button", { name: "Godkänn" })).toBeVisible();
  expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
});

test("a title on two lines stands whole over Godkänn in the inbox", async ({
  page,
}) => {
  const { app } = await open(page, { width: 320 });
  const title = app.getByRole("button", {
    name: "Skapa uppgift: Svara Erik om hyresgästen",
  });
  await expect(title).toBeVisible();
  expect((await title.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
});

test("one suggestion too long for its card is approved only where all of it can be read", async ({
  page,
}) => {
  const description = "Erik väntar på besked om hyran. ".repeat(16).trim();
  const long = {
    ...details[sid(7)]!,
    payload: { ...details[sid(7)]!.payload, description },
  };
  const { app } = await open(page, {
    width: 320,
    displayMode: "inline",
    tool: "get_suggestion",
    result: { suggestion: long },
    replies: {
      ...suggestionReplies,
      get_suggestion: { structuredContent: { suggestion: long } },
    },
  });
  await expect(app.getByText("Allt ryms inte här.")).toBeVisible();
  await expect(app.getByRole("button", { name: /^Godkänn/ })).toHaveCount(0);
  await shot(page, "single-long-320-light");
  await app.getByRole("button", { name: "Granska" }).click();
  await expect(app.getByRole("button", { name: "Godkänn" })).toBeVisible();
  await expect(app.getByText(description)).toBeVisible();
  expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
});

for (const width of [320, 375] as const)
  for (const effect of ["create_task", "create_contact"] as const)
    test(`a name of 180 characters is read whole before Godkänn (${effect}, ${width})`, async ({
      page,
    }) => {
      const name =
        "Betala fakturan till Holm Bygg för köket på Storgatan, men bara om den stämmer med offerten från i våras och de tre tilläggen som Anna redan har godkänt, till det nya kontot som slutar 9999";
      expect(name.length).toBeGreaterThanOrEqual(180);
      const task = effect === "create_task";
      const suggestion = {
        ...details[sid(7)]!,
        effect,
        summary: `${task ? "Create task" : "Create contact"}: ${name.slice(0, 119)}\u2026`,
        payload: task ? { title: name } : { display_name: name },
      };
      const { app } = await open(page, {
        width,
        displayMode: "inline",
        tool: "get_suggestion",
        result: { suggestion },
        refuseFullscreen: true,
        replies: { get_suggestion: { structuredContent: { suggestion } } },
      });
      const title = app.getByRole("button", { name: /slutar 9999$/ });
      await expect(title).toBeVisible();
      await expect(app.getByRole("button", { name: "Godkänn" })).toBeVisible();
      expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
      const box = await app.locator("article.sk-decision").boundingBox();
      expect(box!.height).toBeLessThanOrEqual(480);
      await shot(page, `single-name-${effect}-${width}-light`);
      // The host refuses the full view it offered: it opens in place, with the same whole name.
      await title.click();
      await expect(
        app.getByRole("heading", { level: 2, name: /slutar 9999$/ }),
      ).toBeVisible();
      await expect(app.getByRole("button", { name: "Godkänn" })).toBeVisible();
      expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
    });

test("a lone suggestion of the inbox shows all it sets over Godkänn, and Granska where the list lacks it", async ({
  page,
}) => {
  const lone = (item: (typeof reviewItems)[number]) => ({
    ...inboxPage,
    groups: [],
    items: [item],
  });
  const readable = await open(page, {
    width: 320,
    displayMode: "inline",
    result: lone(reviewItems[2]!),
  });
  await expect(readable.app.getByText("Förfaller:")).toBeVisible();
  await expect(
    readable.app.getByRole("button", { name: "Godkänn" }),
  ).toBeVisible();
  const { app } = await open(page, {
    width: 320,
    displayMode: "inline",
    result: lone({ ...reviewItems[2]!, payload: {} }),
  });
  await expect(app.getByRole("button", { name: "Granska" })).toBeVisible();
  await expect(app.getByRole("button", { name: /^Godkänn/ })).toHaveCount(0);
});

/** The pressable parts of the group, each at least 44 to tap, and no scroller inside the card. */
async function tappable(app: FrameLocator) {
  const small = await app.locator(".sk-approve").evaluate((group) =>
    [...group.querySelectorAll("button")]
      .map((button) => {
        const { height } = button.getBoundingClientRect();
        const { top, bottom } = getComputedStyle(button, "::after");
        const reach = (parseFloat(top) || 0) + (parseFloat(bottom) || 0);
        return {
          text: button.textContent,
          height: height - Math.min(0, reach),
        };
      })
      .filter(({ height }) => height < 43.5),
  );
  expect(small).toEqual([]);
  const scrollers = await app
    .locator(".sk-approve")
    .evaluate(
      (group) =>
        [...group.querySelectorAll("*")].filter((el) =>
          /auto|scroll/.test(getComputedStyle(el).overflowY),
        ).length,
    );
  expect(scrollers).toBe(0);
}

const cardHeight = async (app: FrameLocator) =>
  (await app.locator(".start-inline").boundingBox())!.height;

for (const width of [320, 375, 412] as const)
  for (const locale of ["sv", "en"] as const)
    test(`the group's card says what each row sets, all of it over Godkänn (${width}, ${locale})`, async ({
      page,
    }) => {
      const theme = locale === "en" ? "dark" : "light";
      const { app } = await open(page, {
        width,
        locale,
        theme,
        displayMode: "inline",
      });
      for (const text of [
        "maja.berg@example.org",
        "+46 70 000 00 01",
        "Köket på Storgatan",
      ])
        await expect(app.getByText(text)).toBeVisible();
      await expect(app.getByText(/^(Förfaller|Due): .*27/)).toBeVisible();
      await expect(
        app.getByRole("button", { name: /^(Godkänn 3 valda|Approve 3)/ }),
      ).toBeVisible();
      await expect(app.getByText(/^(Läs allt|Read all)/)).toHaveCount(0);
      expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
      await tappable(app);
      await shot(page, `group-${width}-${theme}-${locale}`);
      expect(await cardHeight(app)).toBeLessThanOrEqual(560);
    });

for (const width of [320, 375, 412] as const)
  for (const theme of ["light", "dark"] as const)
    test(`a group too long for its card takes in a row only once it is read (${width}, ${theme})`, async ({
      page,
    }) => {
      const { app } = await open(page, {
        width,
        theme,
        displayMode: "inline",
        result: longGroupPage,
        replies: { decide_suggestions: groupDecided },
      });
      const row = (name: RegExp) => app.getByRole("button", { name }).first();
      const maja = row(/^Skapa kontakt: Maja Berg/);
      await expect(maja).toHaveAttribute("aria-pressed", "false");
      await expect(row(/^Godkänn/)).toHaveAttribute("aria-disabled", "true");
      expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
      await tappable(app);
      expect(await cardHeight(app)).toBeLessThanOrEqual(560);
      await shot(page, `group-long-${width}-${theme}`);

      await row(/^Läs allt för att ta med: Skapa kontakt: Maja/).click();
      await expect(app.getByText(/före klockan tio\.$/)).toBeVisible();
      await expect(maja).toHaveAttribute("aria-pressed", "true");
      expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
      await tappable(app);
      expect(await cardHeight(app)).toBeLessThanOrEqual(560);
      await shot(page, `group-long-${width}-${theme}-open`);
      await row(/^Godkänn 1 vald/).click();
      const { calls } = await simulatedHostState(page);
      expect(
        calls.find((call) => call.name === "decide_suggestions")?.arguments
          .items,
      ).toEqual([
        { suggestion_id: sid(2), expected_version: 1, decision: "approve" },
      ]);
    });

for (const [name, result] of [
  ["short", inboxPage],
  ["long", longGroupPage],
] as const)
  for (const width of [320, 412] as const)
    test(`the ${name} group's card at 150 % text cuts nothing beside Godkänn (${width})`, async ({
      page,
    }) => {
      const { app } = await open(page, {
        width,
        height: 1200,
        displayMode: "inline",
        result,
      });
      await app
        .locator("html")
        .evaluate((root) => (root.style.fontSize = "24px"));
      await settled(app);
      expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
      await tappable(app);
      const wide = await app
        .locator("html")
        .evaluate((root) => root.scrollWidth - root.clientWidth);
      expect(wide).toBeLessThanOrEqual(1);
      // Rows that stand whole at the normal size stand whole here too: all three are approved from the card.
      if (name === "short")
        await expect(
          app.getByRole("button", { name: "Godkänn 3 valda" }),
        ).toBeVisible();
      await shot(page, `group-${name}-${width}-150`);
      test.info().annotations.push({
        type: "height",
        description: `${name} ${width}: ${Math.round(await cardHeight(app))}`,
      });
    });

test("a row too long to open in the card leads to the suggestion", async ({
  page,
}) => {
  const { app } = await open(page, {
    width: 320,
    displayMode: "inline",
    result: longGroupPage,
  });
  await app
    .getByRole("button", { name: /^Granska: Skapa uppgift: Boka/ })
    .click();
  await expect
    .poll(async () =>
      (await simulatedHostState(page)).calls.map(
        (call) => call.arguments.suggestion_id,
      ),
    )
    .toContain(sid(3));
});

for (const [width, scale] of [
  [320, 1],
  [412, 1],
  [375, 1.5],
  [320, 2],
] as const)
  test(`the inbox opens a group's long rows in place (${width}, text ${scale * 100} %)`, async ({
    page,
  }) => {
    const { app } = await open(page, { width, result: longGroupPage });
    if (scale !== 1) {
      await app
        .locator("html")
        .evaluate(
          (root, size) => (root.style.fontSize = size),
          `${scale * 16}px`,
        );
      await settled(app);
    }
    await shot(page, `inbox-long-${width}-${scale * 100}`);
    for (const name of [/: Skapa uppgift: Betala/, /: Skapa uppgift: Boka/])
      await app
        .getByRole("button", { name })
        .and(app.getByRole("button", { name: /^Läs allt/ }))
        .click();
    await expect(app.getByText(LONG_NAME)).toBeVisible();
    await expect(app.getByRole("button", { name: /^Visa mindre/ })).toHaveCount(
      2,
    );
    expect(await app.locator("html").evaluate(cutBesideApprove)).toEqual([]);
    await tappable(app);
    const wide = await app
      .locator("html")
      .evaluate((root) => root.scrollWidth - root.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    await shot(page, `inbox-long-${width}-${scale * 100}-open`);
  });

test("an empty inbox says so, in English too", async ({ page }) => {
  const { app } = await open(page, {
    width: 390,
    locale: "en",
    theme: "dark",
    result: emptyPage,
    replies: { list_suggestions: { structuredContent: emptyPage } },
  });
  await expect(
    app.getByRole("heading", { level: 2, name: "Suggestions" }),
  ).toBeVisible();
  await expect(app.getByText("No suggestions right now.")).toBeVisible();
  await shot(page, "empty-390-dark-en");
});

test("the English inbox uses the app's words for the effect", async ({
  page,
}) => {
  const { app } = await open(page, { width: 360, locale: "en" });
  await expect(app.getByText("Safe suggestions (4)")).toBeVisible();
  await expect(
    app.getByRole("button", {
      name: /Create task: Call|Create task: Ring Karin/,
    }),
  ).toBeVisible();
  await expect(
    app.getByRole("button", { name: "Approve 3 selected" }),
  ).toBeVisible();
  await shot(page, "inbox-360-light-en");
});

test("a failed read offers Försök igen and reads again", async ({ page }) => {
  const { app } = await open(page, {
    width: 390,
    tool: "get_work_agenda",
    result: { items: [], filters: {} },
    replies: {
      get_start: { structuredContent: quietStart },
      list_suggestions: {
        __sequence: [
          { isError: true, content: [{ type: "text", text: "boom" }] },
          { structuredContent: inboxPage },
        ],
      },
    },
  });
  await app
    .getByRole("navigation", { name: "Rum" })
    .getByRole("button", { name: /Start/ })
    .click();
  // Start opens on the day; its row leads to the inbox.
  await app
    .locator(".start-home")
    .getByRole("button", { name: /^Förslag/ })
    .click();
  await expect(app.getByText("Förslagen kunde inte hämtas")).toBeVisible();
  await shot(page, "error-390");
  await app.getByRole("button", { name: "Försök igen" }).click();
  await expect(app.getByText("Säkra förslag (4)")).toBeVisible();
});
