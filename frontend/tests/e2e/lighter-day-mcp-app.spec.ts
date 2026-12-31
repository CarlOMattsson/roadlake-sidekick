import {
  expect,
  test,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  deliverToolResult,
  effectiveTargetSizes,
  openSimulatedApp,
  readBuiltApp,
  settled,
  simulatedHostState,
  waitForAppInitialized,
  type AppLocale,
} from "./mcp-host-fixture";
import { automationReplies } from "./automations-fixtures";
import {
  archive,
  calmerDay,
  movedReply,
  receipts,
} from "./lighter-day-fixtures";
import { domainReplies, opening } from "./sidekick-domain-fixtures";
import { homeReplies } from "./start-home-fixtures";
import { suggestionReplies } from "./suggestions-fixtures";

// The lighter day on Start, on the SIMULATED host (mcp-host-fixture.ts): every tool answer is a fixture, no backend, no
// database, no network. This is not a run in a real Claude or Android host. With LIGHTER_DAY_SHOTS=<dir> each test also
// writes its screenshots there.

const ok = (structuredContent: unknown) => ({ structuredContent });
const afterMove = ok(
  calmerDay([archive], {
    task_count: 3,
    planned_minutes: 45,
    unestimated_count: 1,
  }),
);

type Open = {
  width: number;
  height?: number;
  theme?: "light" | "dark";
  locale?: AppLocale;
  replies?: Record<string, unknown>;
};

async function open(page: Page, options: Open) {
  const { width, height = 844, theme = "light", locale = "sv" } = options;
  await page.clock.setFixedTime(new Date("2026-11-23T08:00:00Z"));
  await page.emulateMedia({ colorScheme: theme });
  const opened = await openSimulatedApp(page, {
    resource: readBuiltApp("sidekick", locale),
    width,
    height,
    hostContext: {
      locale,
      theme,
      displayMode: "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { id: 1, tool: { name: "get_work_board" } },
      platform: width >= 1024 ? "desktop" : "mobile",
    },
    hostCapabilities: { serverTools: {}, message: {} },
    replies: {
      ...domainReplies(),
      ...suggestionReplies,
      ...automationReplies,
      ...homeReplies,
      get_start: ok(calmerDay([receipts, archive])),
      ...options.replies,
    },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, opening.workBoard);
  await settled(opened.app);
  const strip = opened.app.getByRole("navigation", {
    name: locale === "sv" ? "Rum" : "Rooms",
  });
  await strip
    .getByRole("button", { name: locale === "sv" ? "Start" : "Home" })
    .first()
    .click();
  await expect(
    opened.app.getByRole("heading", {
      name: locale === "sv" ? "Nästa steg" : "Next step",
    }),
  ).toBeVisible();
  await settled(opened.app);
  return opened;
}

const block = (app: FrameLocator) => app.locator(".start-lighter");

async function shot(page: Page, name: string) {
  const out = process.env.LIGHTER_DAY_SHOTS;
  if (out) await page.screenshot({ path: `${out}/${name}.png` });
}

async function moves(page: Page) {
  return (await simulatedHostState(page)).calls.filter(
    (call) => call.name === "reschedule_tasks",
  );
}

/** The whole card is on the first screen, every control is a 48 target, and nothing reaches past the frame. */
async function expectFits(scope: Locator) {
  const sizes = await effectiveTargetSizes(scope.locator("button:visible"));
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) {
    expect(size.height).toBeGreaterThanOrEqual(48);
    expect(size.width).toBeGreaterThanOrEqual(48);
  }
  const box = await scope.evaluate((element) => {
    const root = element.ownerDocument.documentElement;
    const all = [element, ...element.querySelectorAll("*")].map((child) =>
      child.getBoundingClientRect(),
    );
    return {
      overflow: root.scrollWidth - root.clientWidth,
      right: Math.max(...all.map((rect) => rect.right)) - root.clientWidth,
      bottom: Math.max(...all.map((rect) => rect.bottom)),
      height: root.ownerDocument.defaultView!.innerHeight,
      scrolled: root.scrollTop,
    };
  });
  expect(box.overflow).toBeLessThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(0);
  expect(box.scrolled).toBe(0);
  expect(box.bottom).toBeLessThanOrEqual(box.height);
}

for (const [width, theme, locale] of [
  [320, "light", "sv"],
  [320, "dark", "en"],
  [375, "light", "sv"],
  [375, "dark", "sv"],
  [412, "light", "en"],
  [820, "light", "sv"],
  [1440, "light", "sv"],
  [1440, "dark", "en"],
] as const)
  test(`the day's load and one proposal fit the first screen (${width}, ${theme}, ${locale})`, async ({
    page,
  }) => {
    const { app, failures, networkRequests } = await open(page, {
      width,
      height: width >= 1024 ? 900 : 780,
      theme,
      locale,
    });
    const day = block(app);
    await expect(day.locator("h4")).toHaveCount(1);
    await expect(day).toContainText(
      locale === "sv"
        ? "4 uppgifter · cirka 1 h 30 min · 1 utan tidsuppskattning"
        : "4 tasks · about 1 h 30 min · 1 without a time estimate",
    );
    await expect(day).toContainText(
      locale === "sv"
        ? "Förslag: från idag till ons 25 nov"
        : "Suggestion: from today to Wed 25 Nov",
    );
    // The page's one filled button stays with the next step.
    await expect(day.locator(".sk-btn--primary")).toHaveCount(0);
    await expectFits(day);
    await shot(page, `forslag-${width}-${theme}-${locale}`);
    expect(await moves(page)).toEqual([]);
    expect(failures).toEqual([]);
    expect(networkRequests()).toBe(0);
  });

test("without a calmer pace nothing new is on Start", async ({ page }) => {
  const { app } = await open(page, {
    width: 375,
    replies: {
      get_start: ok({ ...calmerDay([receipts]), pace: "usual" }),
    },
  });
  await expect(block(app)).toHaveCount(0);
  await expect(app.getByText("Dagens arbetsmängd")).toHaveCount(0);
  await shot(page, "som-vanligt-375-light-sv");
});

test("a move by keyboard: the receipt, the next proposal without a second move, and Ångra", async ({
  page,
}) => {
  const { app, failures } = await open(page, {
    width: 375,
    replies: {
      get_start: {
        __sequence: [ok(calmerDay([receipts, archive])), afterMove],
      },
      reschedule_tasks: {
        __sequence: [ok(movedReply(receipts, 5)), ok(movedReply(receipts, 6))],
      },
    },
  });
  const day = block(app);
  await day
    .getByRole("button", { name: "Flytta Sortera kvitton till ons 25 nov" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    app.getByText("Flyttad till ons 25 nov: Sortera kvitton"),
  ).toBeVisible();
  await expect(day.locator("h4")).toContainText("Gå igenom föreningens");
  await expect(day).toContainText("3 uppgifter · cirka 45 min");
  // The focus is on the heading, so another Enter moves nothing.
  await expect(
    day.getByRole("heading", { name: "Dagens arbetsmängd" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await moves(page)).toHaveLength(1);
  await shot(page, "flyttad-375-light-sv");

  await app.getByRole("button", { name: "Ångra" }).click();
  await expect(
    app.getByText("Tillbaka till idag: Sortera kvitton"),
  ).toBeVisible();
  const [move, back] = await moves(page);
  expect(move!.arguments).toMatchObject({
    items: [
      { task_id: receipts.task_id, expected_version: 4, when: "2026-11-25" },
    ],
  });
  expect(back!.arguments).toMatchObject({
    items: [
      { task_id: receipts.task_id, expected_version: 5, when: "2026-11-23" },
    ],
  });
  expect(failures).toEqual([]);
});

test("a Task is left where it is with one tap, and the next proposal waits to be asked for", async ({
  page,
}) => {
  const { app } = await open(page, { width: 375, theme: "dark" });
  const day = block(app);
  await day.getByRole("button", { name: /^Låt ligga kvar/ }).click();
  await expect(day.locator(".sk-card")).toHaveCount(0);
  await expect(app.getByText("Ligger kvar, inget är ändrat")).toBeVisible();
  await expectFits(day);
  await shot(page, "ligger-kvar-375-dark-sv");
  await day.getByRole("button", { name: "Visa en annan uppgift" }).click();
  await expect(day.locator("h4")).toContainText("Gå igenom föreningens");
  await expectFits(day);
  await shot(page, "nasta-forslag-375-dark-sv");
  expect(await moves(page)).toEqual([]);
});

test("a proposal that is out of date moves nothing and shows what applies now", async ({
  page,
}) => {
  const { app } = await open(page, {
    width: 320,
    replies: {
      get_start: {
        __sequence: [ok(calmerDay([receipts])), ok(calmerDay([archive]))],
      },
      reschedule_tasks: {
        isError: true,
        structuredContent: { code: "conflict", reason: "stale_version" },
      },
    },
  });
  const day = block(app);
  await day.getByRole("button", { name: /^Flytta/ }).click();
  await expect(
    app.getByText("Uppgiften har ändrats sedan dess och flyttades inte"),
  ).toBeVisible();
  await expect(day.locator("h4")).toContainText("Gå igenom föreningens");
  await shot(page, "inaktuellt-320-light-sv");
});

for (const [width, theme, locale] of [
  [320, "light", "sv"],
  [375, "dark", "en"],
] as const)
  test(`whether a Task can be moved is a field of its form (${width}, ${theme}, ${locale})`, async ({
    page,
  }) => {
    const sv = locale === "sv";
    const { app } = await open(page, { width, theme, locale });
    await app
      .getByRole("button", { name: sv ? "Öppna uppgiften" : "Open the task" })
      .click();
    await app
      .getByRole("button", { name: sv ? "Fler val" : "More options" })
      .filter({ visible: true })
      .first()
      .click();
    await app
      .getByRole("button", { name: sv ? "Redigera" : "Edit", exact: true })
      .click();
    const field = app.getByLabel(sv ? "Kan flyttas" : "Can be moved");
    await expect(field).toHaveValue("unknown");
    expect(
      await field.evaluate((element) => element.getBoundingClientRect().height),
    ).toBeGreaterThanOrEqual(48);
    await field.selectOption("yes");
    await field.scrollIntoViewIfNeeded();
    await shot(page, `kan-flyttas-${width}-${theme}-${locale}`);
    await app
      .getByRole("button", { name: sv ? "Spara" : "Save", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await simulatedHostState(page)).calls
          .filter((call) => call.name === "update_task")
          .map((call) => (call.arguments as { changes: object }).changes),
      )
      .toEqual([{ flexible: true }]);
  });
