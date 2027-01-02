import {
  expect,
  test,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";

import { TriageServer } from "../fixtures/triage-server";
import {
  deliverToolResult,
  openSimulatedApp,
  readBuiltApp,
  settled,
  simulatedHostState,
  waitForAppInitialized,
} from "./mcp-host-fixture";
import {
  fitsAndPasses,
  openReview,
  outside,
  type Look,
} from "./triage-review-fixture";

// The review of a triage run in the SIMULATED host, over a made-up server that remembers what is decided. It shows
// that the built app can be worked through by keys alone and by pointer alone, and how it is drawn at the widths of a
// phone, a side panel and a large window. It is not a real Claude host, and no real phone.

type Row = ReturnType<TriageServer["row"]>;

const toggles = (app: FrameLocator) => app.locator("[data-triage-toggle]");
/** Where the review stands, read in one round trip: the long walks ask for it on every row. */
const standing = (app: FrameLocator) =>
  app.locator(".triage").evaluate((root) => {
    const current = root.querySelector<HTMLElement>(
      "[data-triage-row][data-current]",
    );
    const at = document.activeElement;
    const foot = root.querySelector(".triage-foot button");
    return {
      id: current?.dataset.triageRow,
      open: current?.hasAttribute("data-open") ?? false,
      onRow: at?.hasAttribute("data-triage-toggle") ?? false,
      foot: foot !== null,
      atFoot: foot !== null && foot === at,
      /** How many rows of the section are drawn as decided. */
      told: root.querySelectorAll(".triage-row__outcome").length,
    };
  });
type Standing = Awaited<ReturnType<typeof standing>>;

/** Looks until the review stands as wanted, and returns that look. It looks often: a press is answered at once. */
async function standsWhen(
  app: FrameLocator,
  wanted: (now: Standing) => boolean,
): Promise<Standing> {
  let now!: Standing;
  await expect
    .poll(async () => wanted((now = await standing(app))), {
      intervals: [20, 40, 80],
    })
    .toBe(true);
  return now;
}

/**
 * How long the owner has to have a row in front of them before a press decides it: a double press is over by then. The
 * same times as in the view (triage-actions.ts, use-settled.ts), with a little to spare for the clock.
 */
const ROW_MS = 370;
const CHECK_MS = 620;
/** Lets the row stand as long as the view asks for; a row to check from when its text has come. */
async function stands(app: FrameLocator, page: Page, row: Row) {
  if (row.chapter !== "check_yourself") return page.waitForTimeout(ROW_MS);
  await expect(app.locator("[data-triage-row][data-open]")).toContainText(
    /Claudes bedömningar|Claude’s assessments/,
  );
  await page.waitForTimeout(CHECK_MS);
}

/** The rows of the same section that the server holds as decided. */
const decidedOn = (server: TriageServer, { chapter, part }: Row) =>
  server.rows.filter(
    (row) =>
      row.chapter === chapter && row.part === part && row.state !== "proposed",
  ).length;
const decided = (server: TriageServer) =>
  server.rows.filter((row) => row.state !== "proposed").length;
const decisions = (server: TriageServer) =>
  server.calls.filter((call) => call.name === "decide_triage_item");

/** The row drawn as the one the review stands on. */
const currentTitle = (app: FrameLocator) =>
  app.locator("[data-triage-row][data-current] .triage-row__title");

/** The limit of the walks through all 120 rows, each with the pause that a row asks for. */
const LONG_WALK_MS = 300_000;

test("120 rows are decided with the keyboard alone", async ({ page }) => {
  test.setTimeout(LONG_WALK_MS);
  const server = new TriageServer("ready");
  const { app, failures } = await openReview(page, server, { width: 1280 });
  // Tab goes through the page as everywhere, until it stands in the list of rows.
  for (
    let step = 0;
    step < 20 &&
    (await app.locator("[data-triage-toggle]:focus").count()) === 0;
    step += 1
  )
    await page.keyboard.press("Tab");
  await expect(toggles(app).first()).toBeFocused();

  const total = server.rows.length;
  expect(total).toBe(120);
  let at = await standing(app);
  const began = Date.now();
  for (let made = 0; made < total; made += 1) {
    if (at.atFoot) {
      await page.keyboard.press("Enter");
      at = await standsWhen(app, (now) => now.onRow);
    }
    const row = server.row(at.id);
    // A row to check is opened and read first; a question is answered with a choice of the owner's own.
    if (row.chapter === "check_yourself" && !at.open)
      await page.keyboard.press("Space");
    await stands(app, page, row);
    await page.keyboard.press(row.blocked === "question" ? "5" : "a");
    at = await standsWhen(
      app,
      (now) =>
        decided(server) === made + 1 &&
        now.told === decidedOn(server, row) &&
        // The focus has gone on: to the next row, or to the foot of a finished chapter.
        (now.atFoot || (now.onRow && now.id !== row.item_id)),
    );
  }
  const perRow = Math.round((Date.now() - began) / total);
  test
    .info()
    .annotations.push({ type: "ms per row", description: `${perRow}` });
  await expect(app.getByText("Allt är avgjort")).toBeVisible();
  // One press, one decision, and nothing on a row more than once.
  expect(decisions(server)).toHaveLength(total);
  const last = server.row(at.id);
  await page.keyboard.press("u");
  // The row's time counts from when the view draws it as undecided again; the server holds that sooner.
  await standsWhen(
    app,
    (now) =>
      now.onRow &&
      !now.foot &&
      now.id === last.item_id &&
      now.told === decidedOn(server, last),
  );
  expect(decided(server)).toBe(total - 1);
  await page.waitForTimeout(ROW_MS);
  await page.keyboard.press("a");
  await expect.poll(() => decided(server)).toBe(total);
  // The end of the chapter leads to the end of the review.
  await expect(app.locator(".triage-foot button:focus")).toBeVisible();
  await page.waitForTimeout(ROW_MS);
  await page.keyboard.press("Enter");
  await expect(app.getByText("Granskningen är avslutad")).toBeVisible();
  expect(server.run!.state).toBe("closed");
  expect(failures).toEqual([]);
});

/**
 * Clicks the middle of a control with the mouse, where it stands in the window: whatever lies over it takes the click.
 * Quicker than `click()`, which first watches a control for several frames; the row has already stood still.
 */
async function clickAt(page: Page, control: Locator) {
  const frame = (await page.locator("iframe").boundingBox())!;
  const { x, y } = await control.evaluate((element) => {
    element.scrollIntoView({ block: "nearest" });
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await page.mouse.click(frame.x + x, frame.y + y);
}

test("120 rows are decided with the pointer alone", async ({ page }) => {
  // About a minute and a half; the rest is for a machine that is shared.
  test.setTimeout(LONG_WALK_MS);
  const server = new TriageServer("ready");
  const { app, failures } = await openReview(page, server, { width: 390 });
  const total = server.rows.length;
  let at = await standing(app);
  for (let made = 0; made < total; made += 1) {
    if (at.foot) {
      await app.locator(".triage-foot button").click();
      at = await standsWhen(app, (now) => now.onRow && !now.foot);
    }
    if (!at.open) {
      await clickAt(
        page,
        app
          .locator('[data-triage-row][data-state="proposed"]')
          .first()
          .locator("[data-triage-toggle]"),
      );
      at = await standsWhen(app, (now) => now.open);
    }
    const row = server.row(at.id);
    const open = app.locator("[data-triage-row][data-open]");
    await stands(app, page, row);
    await clickAt(
      page,
      row.blocked === "question"
        ? open.locator(".triage-choice", { hasText: "Behåll" })
        : open.locator(".triage-decide__row button").first(),
    );
    at = await standsWhen(
      app,
      (now) =>
        decided(server) === made + 1 && now.told === decidedOn(server, row),
    );
  }
  await expect(app.getByText("Allt är avgjort")).toBeVisible();
  expect(decisions(server)).toHaveLength(total);
  expect(failures).toEqual([]);
});

/**
 * Makes the second half of a double press ready: it comes in the page, in the moment the review has moved to the next
 * row, so that it is as fast on a slow machine. The function answered resolves when it has been made.
 */
async function secondPress(app: FrameLocator, how: "key" | "pointer") {
  const list = await app
    .locator(".triage-list")
    .evaluateHandle((element, by) => {
      const open = () =>
        element.querySelector<HTMLElement>("[data-triage-row][data-open]");
      const from = open();
      const made = new Promise<void>((done) => {
        const watch = new MutationObserver(() => {
          const row = open();
          if (!row || row === from) return;
          watch.disconnect();
          if (by === "key")
            row.dispatchEvent(
              new KeyboardEvent("keydown", { key: "a", bubbles: true }),
            );
          else
            row
              .querySelector<HTMLElement>(".triage-decide__row button")!
              .click();
          done();
        });
        watch.observe(element, {
          attributes: true,
          subtree: true,
          childList: true,
        });
      });
      return { made };
    }, how);
  return () => list.evaluate(({ made }) => made);
}

test("a double press decides one row, by key and by pointer", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app } = await openReview(page, server, { width: 1280 });
  await toggles(app).first().focus();
  await page.keyboard.press("]");
  await standsWhen(
    app,
    (now) => now.onRow && server.row(now.id).chapter !== "check_yourself",
  );
  await page.keyboard.press("Space");
  const outcomes = app.locator(".triage-row__outcome");
  for (const [made, how] of (["key", "pointer"] as const).entries()) {
    await page.waitForTimeout(ROW_MS);
    const second = await secondPress(app, how);
    if (how === "key") await page.keyboard.press("a");
    else
      await app
        .locator("[data-triage-row][data-open]")
        .getByRole("button", { name: /^Godkänn/ })
        .click();
    await second();
    await page.waitForTimeout(CHECK_MS);
    expect(decisions(server)).toHaveLength(made + 1);
    await expect(outcomes).toHaveCount(made + 1);
  }
});

test("a key that means something in the Agenda decides nothing here", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app } = await openReview(page, server, { width: 1280 });
  await toggles(app).first().focus();
  await page.keyboard.press("]");
  await standsWhen(
    app,
    (now) => now.onRow && server.row(now.id).chapter !== "check_yourself",
  );
  const before = await app.locator(".triage").textContent();
  for (const key of ["x", "1", "2", "3", "4"]) await page.keyboard.press(key);
  await page.keyboard.press("e");
  await expect(app.locator(".triage-choices")).toBeVisible();
  // The choices are out: x still means nothing.
  await page.keyboard.press("x");
  await page.keyboard.press("e");
  await expect(app.locator(".triage-choices")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(app.locator("[data-triage-row][data-open]")).toHaveCount(0);
  expect(await app.locator(".triage").textContent()).toBe(before);
  expect(decisions(server)).toEqual([]);
});

test("a lost contact is told, refuses decisions and is settled on return", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app } = await openReview(page, server, { width: 1280 });
  await toggles(app).first().click();
  await stands(app, page, server.rows[0]!);
  server.loseNextAnswer = true;
  await page.keyboard.press("a");
  const banner = app.getByRole("alert").filter({ hasText: "Ingen kontakt" });
  await expect(banner).toBeVisible();
  await expect(app.locator(".triage-row__outcome")).toHaveCount(0);
  await page.keyboard.press("r");
  expect(decisions(server)).toHaveLength(1);
  // It stays while the owner reads on.
  await toggles(app).nth(8).scrollIntoViewIfNeeded();
  await expect(banner).toBeInViewport();
  server.offline = false;
  await banner.getByRole("button", { name: "Försök igen" }).click();
  await expect(banner).toHaveCount(0);
  await expect(app.locator(".triage-row__outcome")).toHaveCount(1);
  expect(decisions(server)).toHaveLength(1);
});

/** How far the ring of the row the review stands on is drawn outside it. */
const RING = 4;
/** What of the row the owner reads, ring and all, lies above the free page: under the strip or the notice (0 is none). */
const covered = (app: FrameLocator) =>
  app.locator(".triage").evaluate((root, ring) => {
    const row = root
      .querySelector("[data-triage-row][data-current] [data-triage-toggle]")!
      .getBoundingClientRect();
    const notice = root.querySelector(".triage-lost")!.getBoundingClientRect();
    return Math.max(0, Math.round(notice.bottom - (row.top - ring)));
  }, RING);

for (const width of [1280, 360])
  test(`the notice of a lost contact never covers the row that is read, ${width} px`, async ({
    page,
  }) => {
    const server = new TriageServer("ready");
    const { app } = await openReview(page, server, { width, height: 700 });
    await toggles(app).nth(8).focus();
    await page.keyboard.press("ArrowDown");
    // The owner has scrolled so that the row stands at the very top of the free page.
    await currentTitle(app).evaluate((title) => {
      const strip = parseFloat(
        getComputedStyle(title.closest("[data-triage-row]")!).scrollMarginTop,
      );
      const row = title.closest("[data-triage-toggle]")!;
      window.scrollBy({
        top: row.getBoundingClientRect().top - strip + 8,
        behavior: "instant",
      });
    });
    const id = await app
      .locator("[data-triage-row][data-current]")
      .getAttribute("data-triage-row");
    server.offline = true;
    await expect(app.locator(".triage-lost")).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => covered(app)).toBe(0);
    await expect(
      app.locator(`[data-triage-row="${id}"] [data-triage-toggle]`),
    ).toBeFocused();
    // The chapters beside the rows stop under it too.
    if (width > 600)
      expect(
        await app.locator(".triage-rail").evaluate((rail) => {
          const notice = document.querySelector(".triage-lost")!;
          return (
            rail.getBoundingClientRect().top -
            notice.getBoundingClientRect().bottom
          );
        }),
      ).toBeGreaterThanOrEqual(0);
    // Nor does any row the keys go to while it stands.
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press("ArrowUp");
      await expect.poll(() => covered(app)).toBe(0);
    }
  });

test("a lost contact does not move an owner who reads far down in a long row", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app } = await openReview(page, server, { width: 360, height: 420 });
  await toggles(app).nth(1).click();
  const text = app.locator(".triage-claude");
  await expect(text).toBeVisible();
  await page.waitForTimeout(ROW_MS);
  await toggles(app)
    .nth(1)
    .evaluate((toggle) =>
      window.scrollBy({
        top: toggle.getBoundingClientRect().bottom + 20,
        behavior: "instant",
      }),
    );
  const top = () => text.evaluate((one) => one.getBoundingClientRect().top);
  const before = await top();
  server.offline = true;
  await expect(app.locator(".triage-lost")).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(200);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
});

test("news read while the owner reads moves nothing by itself", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app } = await openReview(page, server, { width: 1280 });
  await toggles(app).nth(1).click();
  await expect(app.locator(".triage-claude")).toBeVisible();
  const title = await currentTitle(app).textContent();
  const row = server.rows[1]!;
  const other = server.rows[2]!;
  row.digest = "f".repeat(64);
  row.proposal!.short = "Another reason";
  other.digest = "e".repeat(64);
  other.proposal!.short = "Seen at once";
  server.touch(row.item_id, other.item_id);
  // The poll asks every three seconds while the view is seen.
  await expect(app.getByText("Seen at once")).toBeVisible({ timeout: 10_000 });
  await expect(app.getByText("Another reason")).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Visa det nya" })).toBeVisible();
  await expect(toggles(app).nth(1)).toBeFocused();
  await expect(currentTitle(app)).toHaveText(title!);
  await app.getByRole("button", { name: "Visa det nya" }).click();
  await expect(app.getByText("Another reason").first()).toBeVisible();
});

test("a run that Claude begins after one that has ended shows by itself, or is offered beside an open row", async ({
  page,
}) => {
  // An ended run is asked about every ten seconds.
  test.slow();
  const server = new TriageServer("ready");
  Object.assign(server.run!, { state: "closed", approved: 1 });
  const { app } = await openReview(page, server, { width: 390 });
  await expect(app.locator(".triage")).toContainText(
    "Granskningen är avslutad",
  );
  // The first poll sets where the news begins.
  await page.waitForTimeout(500);
  server.begin("ready");
  await expect(toggles(app).first()).toBeVisible({ timeout: 20_000 });

  Object.assign(server.run!, { state: "closed", approved: 1 });
  server.touch(server.run!.id);
  await app
    .getByRole("button", { name: "Se besluten" })
    .click({ timeout: 10_000 });
  await toggles(app).first().click();
  const open = app.locator("[data-triage-row][data-open]");
  const id = await open.getAttribute("data-triage-row");
  server.begin("ready");
  const offer = app.getByRole("button", { name: "Öppna den" });
  await expect(offer).toBeVisible({ timeout: 20_000 });
  await expect(open).toHaveAttribute("data-triage-row", id!);
  await offer.click();
  await expect(open).toHaveCount(0);
  await expect(toggles(app).first()).toBeVisible();
});

test("a source opens through the host, and only with its key or its link", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app, networkRequests } = await openReview(page, server, {
    width: 1280,
  });
  await toggles(app).first().click();
  await expect(app.locator(".triage-source")).toContainText("mail.example.com");
  expect((await simulatedHostState(page)).openLinks).toEqual([]);
  // The first row is one to check: its time counts from when its text has come.
  await stands(app, page, server.rows[0]!);
  await page.keyboard.press("o");
  await expect
    .poll(async () => (await simulatedHostState(page)).openLinks)
    .toHaveLength(1);
  expect(networkRequests()).toBe(0);
});

test("Work leads to the review, and Back leads home again", async ({
  page,
}) => {
  const server = new TriageServer("ready");
  const { app } = await openSimulatedApp(page, {
    resource: readBuiltApp("sidekick"),
    width: 390,
    height: 800,
    hostCapabilities: { serverTools: {}, message: {} },
    hostContext: {
      displayMode: "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { tool: { name: "get_work_agenda" } },
    },
    replies: {},
    forwardToolCall: (name, args) => Promise.resolve(server.handle(name, args)),
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, { items: [], filters: {}, next_cursor: null });
  const row = app.getByRole("button", {
    name: "Granska Claudes förslag (120)",
  });
  await row.click();
  await expect(toggles(app).first()).toBeVisible();
  await app
    .getByRole("button", { name: /Agenda/ })
    .first()
    .click();
  await expect(row).toBeVisible();
});

const LOOKS: readonly Look[] = [
  { width: 320, locale: "en", theme: "dark" },
  { width: 390, locale: "sv", theme: "light" },
  { width: 720, locale: "en", theme: "light" },
  { width: 1280, locale: "sv", theme: "dark" },
];

for (const look of LOOKS)
  test(`it fits and passes axe at ${look.width}, ${look.locale}, ${look.theme}`, async ({
    page,
  }) => {
    // Four axe runs of a whole page: well under the limit alone, near it on a shared machine.
    test.slow();
    const server = new TriageServer("mixed");
    const { app } = await openReview(page, server, look);
    const review = app.locator(".triage");
    await expect(review).toHaveAttribute(
      "data-layout",
      look.width >= 700 ? "wide" : "narrow",
    );
    const check = () => fitsAndPasses(page, app, review, look.width);
    await check();
    // A row to approve, a question with its choices, and one that cannot be decided.
    await toggles(app).nth(0).click();
    await stands(app, page, server.rows[0]!);
    await page.keyboard.press("e");
    await page.keyboard.press("4");
    await check();
    await toggles(app).nth(1).click();
    await check();
    await toggles(app).nth(2).click();
    await check();
  });

test("text at 200 % breaks over lines and hides nothing", async ({ page }) => {
  const { app } = await openReview(page, new TriageServer("ready"), {
    width: 390,
  });
  await app.locator("html").evaluate((html) => {
    html.style.fontSize = "200%";
  });
  await toggles(app).first().click();
  await settled(app);
  expect(await outside(app.locator(".triage"))).toEqual([]);
  await expect(app.getByRole("button", { name: /^Godkänn/ })).toBeVisible();
});

test("nothing moves when the owner has asked for less motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { app } = await openReview(page, new TriageServer("ready"), {
    width: 390,
  });
  await toggles(app).first().click();
  await settled(app);
  expect(
    await app.locator(".triage").evaluate(
      (root) =>
        root.getAnimations({ subtree: true }).filter((one) => {
          const time = one.effect?.getComputedTiming().activeDuration;
          return Number(time) > 1;
        }).length,
    ),
  ).toBe(0);
});

test("the card in the conversation shows where the review stands", async ({
  page,
}) => {
  const { app } = await openReview(page, new TriageServer("mixed"), {
    width: 412,
    height: 500,
    mode: "inline",
  });
  await expect(app.getByText("4 av 11 avgjorda")).toBeVisible();
  await expect(toggles(app)).toHaveCount(0);
  await app.getByRole("button", { name: "Öppna granskningen" }).click();
  await expect
    .poll(async () => (await simulatedHostState(page)).displayModeRequests)
    .toEqual(["fullscreen"]);
});
