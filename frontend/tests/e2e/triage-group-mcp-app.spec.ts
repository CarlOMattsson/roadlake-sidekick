import { expect, test, type FrameLocator, type Page } from "@playwright/test";

import { TriageServer } from "../fixtures/triage-server";
import { settled } from "./mcp-host-fixture";
import {
  fitsAndPasses,
  openReview,
  outside,
  type Look,
} from "./triage-review-fixture";

// Approving many rows at once in the SIMULATED host: by keys alone, by pointer alone, and what a held key or a double
// click does. It is not a real Claude host.

/** As long as a question has to have stood before a press answers it (use-settled.ts), with a little to spare. */
const STOOD_MS = 650;
const ANSWERED = /^(Redan besvarade|Already answered)/;

const approvals = (server: TriageServer) =>
  server.calls.filter((call) => call.name === "approve_triage_group");
const into = (app: FrameLocator) => app.locator("[data-triage-group]");
const question = (app: FrameLocator) =>
  app.getByRole("heading", {
    name: /^(Godkänna \d+ uppgifter|Approve \d+ tasks)\?$/,
  });

/** A chapter with all that can be in a group and beside it: merges, drops, an unsure row and one that has changed. */
function mixedChapter(): TriageServer {
  const server = new TriageServer();
  const { rows } = server.chapters[1]!;
  for (const at of [1, 6, 12]) rows[at]!.proposal!.verdict = "drop";
  for (const at of [3, 8]) rows[at]!.proposal!.verdict = "merge";
  rows[4]!.score = 4;
  rows[4]!.signals = [{ flag: "says_still_open", points: 3 }];
  rows[7]!.stale = true;
  rows[7]!.blocked = "stale";
  for (const at of [10, 11]) rows[at]!.state = "rejected";
  return server;
}

async function openChapter(page: Page, server: TriageServer, look: Look) {
  const opened = await openReview(page, server, look);
  const { app } = opened;
  if (await app.locator(".triage-rail").count())
    await app
      .locator(".triage-rail__item", { hasText: ANSWERED })
      .first()
      .click();
  else {
    await app.locator(".triage-picker").click();
    await app.getByRole("menuitemradio", { name: ANSWERED }).first().click();
  }
  await expect(
    app.locator(".triage-chapter").getByRole("heading", { name: ANSWERED }),
  ).toBeAttached();
  await expect(app.locator("[data-triage-toggle]").first()).toBeVisible();
  await page.waitForTimeout(STOOD_MS);
  return opened;
}

test("a group is looked at, approved and taken back with the keyboard alone", async ({
  page,
}) => {
  const server = mixedChapter();
  const { app, failures } = await openChapter(page, server, { width: 1280 });
  const at = () =>
    app.locator("html").evaluate(() => document.activeElement?.textContent);
  /** Tabs on to a button, and says how many stops it took. */
  const tabTo = async (name: RegExp, key = "Tab") => {
    for (let stops = 1; stops < 40; stops += 1) {
      await page.keyboard.press(key);
      if (name.test((await at()) ?? "")) return stops;
    }
    throw new Error(`no way to ${String(name)}`);
  };
  await app.locator("[data-triage-toggle]").first().focus();
  await tabTo(/^Godkänn de 21$/, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(
    app.getByRole("heading", { name: "Godkänn 21 tillsammans" }),
  ).toBeFocused();
  // The list is one stop, so the way to the end is short though all of it can be read.
  expect(await tabTo(/^Gå vidare$/)).toBeLessThan(15);
  // The way on counts its time from when the examples' texts have come.
  await expect(
    app.getByRole("button", { name: "Gå vidare" }),
  ).not.toHaveAttribute("aria-disabled");
  await page.waitForTimeout(STOOD_MS);
  await page.keyboard.press("Enter");
  await expect(question(app)).toBeFocused();
  // Enter where the question came up answers nothing, however often.
  await page.waitForTimeout(STOOD_MS);
  await page.keyboard.press("Enter");
  await page.keyboard.press("a");
  expect(approvals(server)).toHaveLength(0);
  await tabTo(/^Ja, godkänn 21$/);
  await page.keyboard.press("Enter");
  await expect(app.getByText("21 godkända tillsammans")).toBeVisible();
  expect(approvals(server)).toHaveLength(1);
  // On to the row that was left out, and back up to where all of it is taken back.
  await expect(
    app.locator("[data-triage-row][data-current] [data-triage-toggle]"),
  ).toBeFocused();
  await page.waitForTimeout(STOOD_MS);
  await tabTo(/^Ångra alla 21$/, "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(into(app)).toHaveText("Godkänn de 21");
  expect(server.rows.filter((row) => row.state === "approved")).toEqual([]);
  expect(failures).toEqual([]);
});

test("a key held down and a double click pass one step at most", async ({
  page,
}) => {
  const server = mixedChapter();
  const { app } = await openChapter(page, server, { width: 1280 });
  const on = app.getByRole("button", { name: "Gå vidare" });
  const yes = app.getByRole("button", { name: "Ja, godkänn 21" });
  /** Enter held on a control for longer than a question has to stand. */
  const hold = async () => {
    for (let times = 0; times < 30; times += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(40);
    }
    await page.keyboard.up("Enter");
  };
  await into(app).focus();
  await hold();
  await expect(
    app.getByRole("heading", { name: "Godkänn 21 tillsammans" }),
  ).toBeVisible();
  await expect(on).not.toHaveAttribute("aria-disabled");
  // Only the first press of a held key counts: the way on must have stood when it comes.
  await page.waitForTimeout(STOOD_MS);
  await on.focus();
  await hold();
  await expect(question(app)).toBeVisible();
  // The focus is moved by hand while the key is down: the repeats still answer nothing.
  await page.keyboard.down("Enter");
  await yes.focus();
  await hold();
  expect(approvals(server)).toHaveLength(0);

  await page.keyboard.press("Escape");
  await expect(on).toBeVisible();
  await page.waitForTimeout(STOOD_MS);
  await on.dblclick();
  await expect(question(app)).toBeVisible();
  // The second press comes in the same moment as the question, where its yes stands.
  await yes.evaluate((button: HTMLElement) => button.click());
  expect(approvals(server)).toHaveLength(0);
  await page.waitForTimeout(STOOD_MS);
  await yes.dblclick();
  await expect(app.getByText("21 godkända tillsammans")).toBeVisible();
  expect(approvals(server)).toHaveLength(1);
});

for (const [who, look] of [
  ["a phone", { width: 390 }],
  [
    "a phone browser that claims a wide screen",
    {
      width: 1280,
      context: { platform: "web", deviceCapabilities: { touch: true } },
    },
  ],
  [
    "a host that says nothing of itself",
    {
      width: 1280,
      context: { platform: undefined, deviceCapabilities: undefined },
    },
  ],
] satisfies [string, Look][])
  test(`${who} is offered no group and decides row by row`, async ({
    page,
  }) => {
    const server = mixedChapter();
    const { app } = await openChapter(page, server, look);
    await expect(into(app)).toHaveCount(0);
    const asked = server.calls.filter(
      (call) => call.name === "get_triage_chapter",
    );
    expect(asked.map((call) => call.args.surface)).not.toContain("desktop");
    await app.locator("[data-triage-toggle]").first().click();
    await expect(
      app.getByRole("button", { name: /^Godkänn: / }).first(),
    ).toBeVisible();
  });

const LOOKS: readonly Look[] = [
  { width: 720, locale: "en", theme: "dark" },
  { width: 720, locale: "sv", theme: "light" },
  { width: 1280, locale: "sv", theme: "dark" },
  { width: 1280, locale: "en", theme: "light" },
];

for (const look of LOOKS)
  test(`every step fits and passes axe at ${look.width}, ${look.locale}, ${look.theme}`, async ({
    page,
  }) => {
    test.slow();
    const server = mixedChapter();
    const { rows } = server.chapters[1]!;
    const { app } = await openChapter(page, server, look);
    const review = app.locator(".triage");
    const check = () => fitsAndPasses(page, app, review, look.width);
    const go = async () => {
      await into(app).click();
      const on = app.locator(".triage-group__foot .sk-btn").first();
      await expect(on).not.toHaveAttribute("aria-disabled");
      await check();
      await page.waitForTimeout(STOOD_MS);
      await on.click();
      await expect(question(app)).toBeInViewport();
      await check();
      await page.waitForTimeout(STOOD_MS);
      await app.locator(".triage-group__actions .sk-btn").first().click();
    };
    await check();
    server.stops.set(rows[0]!.item_id, "ai_run_active");
    await go();
    await expect(app.locator(".triage-stopped li")).toHaveCount(1);
    await check();
    server.stops.clear();
    await page.keyboard.press("Escape");
    await expect(into(app)).toBeFocused();
    await page.waitForTimeout(STOOD_MS);
    await go();
    const undo = app.locator(".triage-together .sk-btn");
    await expect(undo).toHaveText(/21$/);
    await check();
    server.changedSince.add(rows[0]!.item_id);
    await page.waitForTimeout(STOOD_MS);
    await undo.click();
    await expect(app.locator(".triage-met")).toContainText(
      rows[0]!.task.title!,
    );
    await check();
  });

test("text at 200 % breaks over lines and hides nothing in any step", async ({
  page,
}) => {
  const { app } = await openChapter(page, mixedChapter(), { width: 720 });
  await app.locator("html").evaluate((html) => {
    html.style.fontSize = "200%";
  });
  const review = app.locator(".triage");
  await settled(app);
  expect(await outside(review)).toEqual([]);
  await page.waitForTimeout(STOOD_MS);
  await into(app).click();
  const on = app.getByRole("button", { name: "Gå vidare" });
  await expect(on).not.toHaveAttribute("aria-disabled");
  expect(await outside(review)).toEqual([]);
  await page.waitForTimeout(STOOD_MS);
  await on.click();
  await expect(question(app)).toBeInViewport();
  expect(await outside(review)).toEqual([]);
  await expect(app.getByRole("button", { name: /^Ja, godkänn/ })).toBeVisible();
});
