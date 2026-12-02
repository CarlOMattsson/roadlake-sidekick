import { mkdirSync } from "node:fs";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";

import {
  deliverToolResult,
  effectiveTargetSize,
  openSimulatedApp,
  readBuiltApp,
  setHostReply,
  settled,
  simulatedHostState,
  waitForAppInitialized,
  type AppLocale,
} from "./mcp-host-fixture";
import {
  fullBoard,
  linkIds,
  opened,
  partBoard,
  startPart,
  prioIds,
  written,
} from "./priorities-fixtures";
import { fullStart } from "./start-home-fixtures";

// The priorities card (issue #62, the card and Start's line) on the SIMULATED host: every tool answer is a fixture, no
// backend, no database, no network. This is not a run in a real Claude host or on Android.
// PRIO_SHOTS=<dir> writes the screenshots of the visual check (light and dark, 320, 375 and 1200 px, sv and en).

const SHOTS = process.env.PRIO_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** The inline card's ceiling on a phone, as one-screen-mcp-app.spec.ts measures it (frame included). */
const MAX_CARD_HEIGHT = 560;

const ok = (structuredContent: unknown) => ({ structuredContent });

async function shot(page: Page, app: FrameLocator, name: string) {
  await settled(app);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function openPriorities(
  page: Page,
  options: {
    width: number;
    theme?: "light" | "dark";
    locale?: AppLocale;
    displayMode?: "inline" | "fullscreen";
    tool?: string;
    result: unknown;
    /** What get_priorities answers; the result itself when it is a board. */
    board?: unknown;
    replies?: Record<string, unknown>;
  },
) {
  const theme = options.theme ?? "light";
  const locale = options.locale ?? "sv";
  await page.emulateMedia({ colorScheme: theme });
  const opened = await openSimulatedApp(page, {
    resource: readBuiltApp("sidekick", locale),
    width: options.width,
    height: 900,
    hostContext: {
      locale,
      theme,
      displayMode: options.displayMode ?? "inline",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { id: 1, tool: { name: options.tool ?? "get_priorities" } },
    },
    hostCapabilities: { serverTools: {}, message: {} },
    replies: {
      get_priorities: ok(options.board ?? options.result),
      get_start: ok({ ...fullStart, priorities: startPart(fullBoard) }),
      list_suggestions: ok({ groups: [], items: [], hidden: 0 }),
      ...options.replies,
    },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, options.result);
  return opened;
}

/** How far the document's content reaches, as the one-screen spec measures an inline card. */
async function cardHeight(app: FrameLocator) {
  return app.locator("body").evaluate(() => {
    let bottom = 0;
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (getComputedStyle(el).position === "fixed") continue;
      bottom = Math.max(bottom, r.bottom + window.scrollY);
    }
    return {
      height: Math.ceil(bottom),
      horizontal: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function smallTargets(app: FrameLocator) {
  const small: string[] = [];
  for (const control of await app
    .locator(".start-priorities :is(button, input, textarea):visible")
    .all()) {
    const target = await effectiveTargetSize(control);
    if (target && target.height < 43.5)
      small.push((await control.getAttribute("aria-label")) ?? "control");
  }
  return small;
}

const setCalls = async (page: Page) =>
  (await simulatedHostState(page)).calls.filter(
    (call) => call.name === "set_priorities",
  );

for (const theme of ["light", "dark"] as const)
  for (const width of [320, 375])
    for (const locale of ["sv", "en"] as const)
      test(`nine entries fit one phone screen inline at ${width} px (${theme}, ${locale})`, async ({
        page,
      }) => {
        // Every control is measured one by one across the frame: slow on a loaded machine, not in the app.
        test.slow();
        const { app, failures, networkRequests } = await openPriorities(page, {
          width,
          theme,
          locale,
          result: fullBoard,
        });
        await expect(
          app.getByText("Morgonlöpning tre dagar i veckan", { exact: true }),
        ).toBeVisible();
        await expect(app.locator(".prio-row")).toHaveCount(9);
        await settled(app);
        const size = await cardHeight(app);
        expect(size.height).toBeLessThanOrEqual(MAX_CARD_HEIGHT);
        expect(size.horizontal).toBe(false);
        for (const row of await app.locator(".prio-row").all())
          expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(await smallTargets(app)).toEqual([]);
        await shot(page, app, `card-${width}-${theme}-${locale}`);
        expect(failures).toEqual([]);
        expect(networkRequests()).toBe(0);
      });

test("adds, moves and removes without a new turn, one change per tap at the version shown", async ({
  page,
}) => {
  const added = written(partBoard, (board) => {
    board.not_now = [opened(1, "Nya sidoprojekt")];
  });
  const { app, failures } = await openPriorities(page, {
    width: 375,
    result: partBoard,
    replies: { set_priorities: ok(added) },
  });
  await app.getByRole("button", { name: "Lägg till i Inte nu" }).click();
  const field = app.getByLabel("Lägg till i Inte nu");
  await field.fill("Nya sidoprojekt");
  await field.press("Enter");
  await expect(
    app.getByRole("list", { name: /^Inte nu/ }).getByText("Nya sidoprojekt"),
  ).toBeVisible();
  let calls = await setCalls(page);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.arguments).toMatchObject({
    expected_version: 3,
    changes: [{ op: "add", tier: "not_now", title: "Nya sidoprojekt" }],
  });

  const moved = written(added, (board) => {
    board.top = board.top.filter((entry) => entry.id !== prioIds.dinners);
    board.important = [
      ...board.important,
      opened(2, "Familjemiddagar varje söndag"),
    ];
  });
  await setHostReply(page, "set_priorities", ok(moved));
  await app
    .getByRole("button", { name: "Fler val för Familjemiddagar varje söndag" })
    .click();
  await app.getByRole("button", { name: "Flytta till Viktigt" }).click();
  await expect(
    app
      .getByRole("list", { name: /^Viktigt/ })
      .getByText("Familjemiddagar varje söndag"),
  ).toBeVisible();
  calls = await setCalls(page);
  expect(calls[1]!.arguments).toMatchObject({
    expected_version: 4,
    changes: [{ op: "move", id: prioIds.dinners, tier: "important" }],
  });
  // The host model hears the version, never a title.
  const contexts = (await simulatedHostState(page)).modelContexts;
  expect(contexts.at(-1)).toContain("version 5");
  expect(contexts.join(" ")).not.toContain("Familjemiddagar");

  await setHostReply(
    page,
    "set_priorities",
    ok(
      written(moved, (board) => {
        board.not_now = [];
      }),
    ),
  );
  await app
    .getByRole("button", { name: "Fler val för Nya sidoprojekt" })
    .click();
  await app.getByRole("button", { name: "Ta bort" }).click();
  await expect(app.getByText("Borttagen: Nya sidoprojekt")).toBeVisible();
  await expect(app.getByRole("button", { name: "Ångra" })).toBeVisible();
  await shot(page, app, "receipt-375-light-sv");
  expect(failures).toEqual([]);
});

for (const theme of ["light", "dark"] as const)
  test(`an entry's chip opens its reading and links, and Stämmer confirms the assumed one (375 px, ${theme})`, async ({
    page,
  }) => {
    test.slow();
    const confirmed = written(fullBoard, (board) => {
      board.top = board.top.map((entry) =>
        entry.id === prioIds.thesis
          ? {
              ...entry,
              links: entry.links.map((link) => ({
                ...link,
                status: "verified" as const,
              })),
            }
          : entry,
      );
    });
    const { app, failures, networkRequests } = await openPriorities(page, {
      width: 375,
      theme,
      result: fullBoard,
      replies: { set_priorities: ok(confirmed) },
    });
    const chip = app.getByRole("button", {
      name: /^Vad Avsluta uppsatsen syftar på/,
    });
    await expect(chip).toHaveText("Antagande");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    await expect(
      app.getByRole("button", { name: "Stämmer: Kontakt: Handledaren" }),
    ).toBeVisible();
    await settled(app);
    expect(await smallTargets(app)).toEqual([]);
    expect((await cardHeight(app)).horizontal).toBe(false);
    await shot(page, app, `detail-375-${theme}-sv`);
    await app
      .getByRole("button", { name: "Stämmer: Kontakt: Handledaren" })
      .click();
    await expect(chip).toHaveText("Projekt +1");
    const [call] = await setCalls(page);
    expect(call!.arguments).toMatchObject({
      expected_version: fullBoard.version,
      changes: [
        {
          op: "verify_link",
          id: prioIds.thesis,
          link: { kind: "contact", id: linkIds.contact },
        },
      ],
    });
    expect(failures).toEqual([]);
    expect(networkRequests()).toBe(0);
  });

test("a stale version shows the board as it is now (the conflict view)", async ({
  page,
}) => {
  const now = written(fullBoard, () => undefined);
  const { app } = await openPriorities(page, {
    width: 375,
    result: partBoard,
    replies: {
      set_priorities: {
        isError: true,
        structuredContent: {
          code: "conflict",
          reason: "stale_version",
          current_version: now.version,
        },
      },
      get_priorities: ok(now),
    },
  });
  await app
    .getByRole("button", { name: "Fler val för Avsluta uppsatsen" })
    .click();
  await app.getByRole("button", { name: "Flytta ned" }).click();
  await expect(
    app.getByText("Prioriteringarna ändrades någon annanstans"),
  ).toBeVisible();
  await expect(app.getByText("Byta bil", { exact: true })).toBeVisible();
  await shot(page, app, "conflict-375-light-sv");
});

for (const theme of ["light", "dark"] as const)
  test(`Start's line opens the full board (1200 px, ${theme})`, async ({
    page,
  }) => {
    const { app, failures } = await openPriorities(page, {
      width: 1200,
      theme,
      displayMode: "fullscreen",
      tool: "get_start",
      board: fullBoard,
      result: { ...fullStart, priorities: startPart(fullBoard) },
    });
    const line = app.getByRole("button", { name: /^Viktigast nu: Avsluta/ });
    await expect(line).toBeVisible();
    await shot(page, app, `home-1200-${theme}`);
    await line.click();
    await expect(
      app.getByText("Första utkastet klart före jul", { exact: true }),
    ).toBeVisible();
    await expect(
      app.getByRole("button", { name: "Stämmer fortfarande" }),
    ).toBeVisible();
    await shot(page, app, `full-1200-${theme}`);
    expect(failures).toEqual([]);
  });

test("Start's line on a phone, in English", async ({ page }) => {
  const { app } = await openPriorities(page, {
    width: 375,
    locale: "en",
    displayMode: "fullscreen",
    tool: "get_start",
    board: fullBoard,
    result: { ...fullStart, priorities: startPart(fullBoard) },
  });
  const line = app.getByRole("button", {
    name: /^Most important now: Avsluta/,
  });
  await expect(line).toBeVisible();
  expect((await line.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shot(page, app, "home-375-light-en");
});

/** What the host answers for the card's link search: an Area, a Project, a Contact and a Task. */
const linkReplies = {
  list_domains: ok({
    domains: [{ id: linkIds.area, name: "Uppväxten", status: "active" }],
    next_cursor: null,
  }),
  list_processes: ok({ processes: [], next_cursor: null }),
  search: ok({
    searched: ["project", "contact", "task"],
    projects: {
      hits: [
        {
          id: linkIds.project,
          title: "Uppsatsen",
          status: "active",
          version: 1,
        },
      ],
    },
    contacts: {
      hits: [{ id: linkIds.contact, display_name: "Uppdragsgivaren" }],
    },
    tasks: {
      hits: [
        { id: linkIds.task, title: "Uppringning", status: "todo", version: 1 },
      ],
    },
  }),
};

for (const theme of ["light", "dark"] as const)
  for (const locale of ["sv", "en"] as const)
    test(`adding with links: the sheet finds every kind and a pick becomes a chip (375 px, ${theme}, ${locale})`, async ({
      page,
    }) => {
      test.slow();
      const sv = locale === "sv";
      const { app, failures, networkRequests } = await openPriorities(page, {
        width: 375,
        theme,
        locale,
        result: partBoard,
        replies: linkReplies,
      });
      await app
        .getByRole("button", {
          name: sv ? "Lägg till i Viktigast" : "Add to Top",
        })
        .click();
      await app.getByRole("button", { name: sv ? "Koppla" : "Link" }).click();
      await app.getByRole("searchbox").fill("Upp");
      await expect(app.getByText("Uppdragsgivaren")).toBeVisible();
      await settled(app);
      expect(await smallTargets(app)).toEqual([]);
      expect((await cardHeight(app)).horizontal).toBe(false);
      await shot(page, app, `link-sheet-375-${theme}-${locale}`);
      await app.getByRole("button", { name: /^Uppsatsen/ }).click();
      await expect(app.locator(".prio-chip")).toHaveCount(1);
      await shot(page, app, `link-chip-375-${theme}-${locale}`);
      expect(await smallTargets(app)).toEqual([]);
      const size = await cardHeight(app);
      expect(size.height).toBeLessThanOrEqual(MAX_CARD_HEIGHT);
      expect(size.horizontal).toBe(false);
      expect(failures).toEqual([]);
      expect(networkRequests()).toBe(0);
    });

for (const theme of ["light", "dark"] as const)
  test(`editing an entry shows its links as chips, the assumed one dashed (375 px, ${theme})`, async ({
    page,
  }) => {
    test.slow();
    const { app, failures } = await openPriorities(page, {
      width: 375,
      theme,
      result: fullBoard,
      replies: linkReplies,
    });
    await app.getByRole("button", { name: "Ändra Avsluta uppsatsen" }).click();
    await expect(app.locator(".prio-chip")).toHaveCount(2);
    await expect(app.locator('.prio-chip[data-assumed="true"]')).toHaveCount(1);
    await settled(app);
    expect(await smallTargets(app)).toEqual([]);
    expect((await cardHeight(app)).horizontal).toBe(false);
    await shot(page, app, `edit-links-375-${theme}-sv`);
    expect(failures).toEqual([]);
  });

for (const theme of ["light", "dark"] as const)
  test(`"Gör till prioritering" opens the add flow with the Contact linked and Inte nu left out (375 px, ${theme})`, async ({
    page,
  }) => {
    test.slow();
    const { app, failures } = await openPriorities(page, {
      width: 375,
      theme,
      board: partBoard,
      result: {
        priority_prefill: {
          link: {
            kind: "contact",
            id: linkIds.contact,
            label: "Uppdragsgivaren",
          },
        },
      },
      replies: linkReplies,
    });
    const block = app.getByRole("region", { name: "Ny prioritering" });
    await expect(block).toBeVisible();
    await expect(block.getByRole("button", { name: "Inte nu" })).toHaveCount(0);
    await expect(block.locator(".prio-chip")).toHaveCount(1);
    await shot(page, app, `prefill-375-${theme}-sv`);
    expect(await smallTargets(app)).toEqual([]);
    const size = await cardHeight(app);
    expect(size.height).toBeLessThanOrEqual(MAX_CARD_HEIGHT);
    expect(size.horizontal).toBe(false);
    expect(failures).toEqual([]);
  });
