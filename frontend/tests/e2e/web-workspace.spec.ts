import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Page } from "@playwright/test";

import { FakeWebServer } from "./fake-web-server";
import { bigAgenda, FIXTURE_NOW, iso } from "./one-screen-fixtures";

// The built browser workspace in a real browser, over a MADE-UP server that keeps the real one's rules for a request
// and sends its headers. It shows that the page signs in, is worked through by keys, and stands a session that ends and a
// connection that drops. It is not the real server.

const BUILD = path.resolve(
  import.meta.dirname,
  "../..",
  process.env.WEB_DIR ?? "../backend/src/sidekick/web/static",
);
/** As in triage-mcp-app.spec.ts: how long a row, and a row to check, stands before a press decides it. */
const ROW_MS = 370;
const CHECK_MS = 620;
const CODE = "BCDF-GHJK-LMNP";

const test = base.extend<{ server: FakeWebServer; errors: string[] }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright asks for a destructured first argument.
  server: async ({}, provide) => {
    const server = new FakeWebServer(BUILD);
    await server.start();
    await provide(server);
    await server.stop();
    expect(server.faults).toEqual([]);
  },
  // What the page's policy stopped, and what the page itself threw.
  errors: [
    async ({ page }, provide) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (/Content Security Policy/i.test(message.text()))
          errors.push(message.text());
      });
      await provide(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

const review = (page: Page) => page.locator(".triage");
const row = (page: Page) => page.locator("[data-triage-row][data-current]");
const room = (page: Page, name: string) =>
  page.locator(".sk-rooms__tab", { hasText: name });
const decided = (server: FakeWebServer) =>
  server.triage.rows.filter((one) => one.state !== "proposed").length;

const codeField = (page: Page) =>
  page.getByLabel(/^(Engångskod|One-time code)$/);

async function signIn(page: Page, server: FakeWebServer) {
  await signedInAt(page, server);
  await expect(row(page)).toBeVisible();
}

/** Signs in where the review shows no rows. */
async function signedInAt(page: Page, server: FakeWebServer) {
  await page.goto(server.origin);
  await expect(codeField(page)).toBeFocused();
  await page.keyboard.type(CODE);
  await page.keyboard.press("Enter");
  await expect(review(page)).toBeVisible();
}

/** Stands on the first row of the list, by keys alone. */
async function toRows(page: Page) {
  for (let step = 0; step < 25; step += 1) {
    if (await page.locator("[data-triage-toggle]:focus").count()) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the rows");
}

/** Decides the row it stands on as its kind asks for: read first, or answered with a choice of one's own. */
async function decide(page: Page, server: FakeWebServer) {
  const id = await row(page).getAttribute("data-triage-row");
  const at = server.triage.row(id);
  if (at.chapter === "check_yourself") {
    if ((await row(page).getAttribute("data-open")) === null)
      await page.keyboard.press("Space");
    await expect(row(page)).toContainText("Claudes bedömningar");
    await page.waitForTimeout(CHECK_MS);
  } else await page.waitForTimeout(ROW_MS);
  await page.keyboard.press(at.blocked === "question" ? "5" : "a");
}

/** The server has a decision before the page has moved on from its row: to the next one, or the end of the chapter. */
const movedOn = (page: Page, server: FakeWebServer) =>
  expect
    .poll(async () => {
      if (await page.locator(".triage-foot button:focus").count()) return true;
      const id = await row(page).getAttribute("data-triage-row");
      return server.triage.row(id).state === "proposed";
    })
    .toBe(true);

async function look(page: Page, name: string) {
  await page.waitForTimeout(250);
  if (process.env.WEB_SHOTS)
    await page.screenshot({
      path: path.join(process.env.WEB_SHOTS, `${name}.png`),
    });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  const found = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"])
    // The shell's pane and the room in it have the room's name both, as in Claude.
    .disableRules(["landmark-unique"])
    .analyze();
  expect(
    found.violations.map((one) => [
      one.id,
      one.nodes.map((node) => node.html.slice(0, 160)),
    ]),
  ).toEqual([]);
}

test("the owner signs in and decides twenty rows with the keyboard alone", async ({
  page,
  server,
}) => {
  await page.goto(server.origin);
  await expect(page).toHaveTitle("Logga in · Sidekick");
  await expect(codeField(page)).toBeFocused();
  // A wrong code says so, and the right one is typed over it.
  await page.keyboard.type("BCDF-GHJK-LMNQ");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Koden fungerar inte");
  await page.keyboard.type(CODE);
  await page.keyboard.press("Enter");
  await expect(row(page)).toBeVisible();
  await expect(page).toHaveTitle("Granskning · Sidekick");

  await toRows(page);
  for (let made = 0; made < 20; made += 1) {
    if (await page.locator(".triage-foot button:focus").count()) {
      await page.keyboard.press("Enter");
      await expect(page.locator("[data-triage-toggle]:focus")).toBeVisible();
    }
    await decide(page, server);
    await expect.poll(() => decided(server)).toBe(made + 1);
    await movedOn(page, server);
    await expect(
      page.locator("[data-triage-toggle]:focus, .triage-foot button:focus"),
    ).toBeVisible();
  }
  const decisions = server.tools.filter(
    (one) => one.name === "decide_triage_item",
  );
  expect(decisions).toHaveLength(20);
  expect(new Set(decisions.map((one) => one.key)).size).toBe(20);
  await page.keyboard.press("u");
  await expect.poll(() => decided(server)).toBe(19);
});

test("a link from the terminal signs in, and the code leaves the address", async ({
  page,
  server,
}) => {
  await page.goto(`${server.origin}/#code=${CODE}`);
  await expect(row(page)).toBeVisible();
  expect(page.url()).toBe(`${server.origin}/`);
  // The browser stays signed in, with no code.
  await page.reload();
  await expect(row(page)).toBeVisible();
});

test("a session that ends in the middle of a decision saves nothing, and the owner goes on from the same row", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await toRows(page);
  await decide(page, server);
  await expect.poll(() => decided(server)).toBe(1);
  await movedOn(page, server);
  const standing = await row(page).getAttribute("data-triage-row");

  server.endAtNextDecision = true;
  await decide(page, server);
  const again = page.getByRole("dialog", { name: "Logga in igen" });
  await expect(again).toBeVisible();
  await expect(again.getByLabel("Engångskod")).toBeFocused();
  expect(decided(server)).toBe(1);
  await look(page, "expired-1280");
  // It cannot be dismissed, and no key reaches the rows under it.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(again).toBeVisible();
  const asked = server.tools.length;
  await page.waitForTimeout(3_500);
  expect(server.tools.length).toBe(asked);

  server.code = "ZZZZZZZZZZZZ";
  await page.keyboard.type("zzzz zzzz zzzz");
  await page.keyboard.press("Enter");
  await expect(again).toBeHidden();
  await expect(row(page)).toHaveAttribute("data-triage-row", standing!);
  // The review says that the decision was not saved, where the focus is, and its keys work on.
  await expect(page.locator(".triage :focus")).toContainText(
    "Det gick inte att spara",
  );
  await decide(page, server);
  await expect.poll(() => decided(server)).toBe(2);
});

test("a dropped connection closes the review for decisions, and it opens again by itself", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await toRows(page);
  // The decision was made, but its answer never came: the page finds out, and does not decide twice.
  server.loseNextDecision = true;
  await decide(page, server);
  await expect(page.locator(".triage-row__outcome")).toHaveCount(1, {
    timeout: 15_000,
  });
  await expect(page.locator(".triage-lost")).toBeHidden({ timeout: 15_000 });
  expect(decided(server)).toBe(1);
  // The browser may send it once more by itself; it is then the same decision, by its key.
  const sent = server.tools.filter((one) => one.name === "decide_triage_item");
  expect(new Set(sent.map((one) => one.key)).size).toBe(1);
  await movedOn(page, server);

  server.unreachable = true;
  await expect(page.locator(".triage-lost")).toBeVisible({ timeout: 10_000 });
  // The notice comes by itself, and the row under way stays whole under it, with its ring.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const notice = document.querySelector(".triage-lost")!;
        const toggle = document.querySelector("[data-triage-toggle]:focus")!;
        return (
          toggle.getBoundingClientRect().top -
          notice.getBoundingClientRect().bottom
        );
      }),
    )
    .toBeGreaterThanOrEqual(4);
  await look(page, "lost-1280");
  server.unreachable = false;
  await expect(page.locator(".triage-lost")).toBeHidden({ timeout: 20_000 });
  await toRows(page);
  await decide(page, server);
  await expect.poll(() => decided(server)).toBe(2);
});

test("a dropped connection is told of over Work too", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await room(page, "Arbete").click();
  await expect(page).toHaveTitle("Arbete · Sidekick");
  server.unreachable = true;
  const status = page.locator(".web-bar__status");
  await expect(status).toHaveText(/Ingen kontakt/, { timeout: 10_000 });
  server.unreachable = false;
  await expect(status).toBeEmpty({ timeout: 20_000 });
});

test("what Claude changes shows within seconds, and the focus stays", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await toRows(page);
  const other = server.triage.chapters[0]!.rows[2]!;
  other.digest = "e".repeat(64);
  other.proposal!.short = "Seen at once";
  server.triage.touch(other.item_id);
  const focused = await row(page).getAttribute("data-triage-row");
  await expect(
    page.locator(`[data-triage-row="${other.item_id}"]`),
  ).toContainText("Seen at once", { timeout: 8_000 });
  await expect(row(page)).toHaveAttribute("data-triage-row", focused!);
  await expect(page.locator("[data-triage-toggle]:focus")).toBeVisible();

  // Work reads again for a change it did not make, with the focus where it was.
  await room(page, "Arbete").click();
  const task = page
    .locator('[data-room="work"] .work-agenda-body > button')
    .first();
  await task.focus();
  await page.waitForTimeout(3_500);
  const reads = () =>
    server.tools.filter((one) => one.name === "get_work_agenda").length;
  const before = reads();
  server.triage.touch("019f0000-0000-7000-8000-00000000beef");
  await expect.poll(reads, { timeout: 8_000 }).toBeGreaterThan(before);
  await expect(task).toBeFocused();
});

test("a review that Claude begins after one that has ended shows by itself, and a revoked browser signs in there", async ({
  page,
  server,
}) => {
  server.triage.run!.state = "closed";
  await signedInAt(page, server);
  await expect(review(page)).toContainText("Granskningen är avslutad");
  await page.waitForTimeout(3_500);
  server.triage.begin("ready");
  await expect(row(page)).toBeVisible({ timeout: 15_000 });

  server.triage.run!.state = "closed";
  server.triage.touch(server.triage.run!.id);
  await expect(review(page)).toContainText("Granskningen är avslutad", {
    timeout: 8_000,
  });
  server.endSessions();
  await expect(page.getByRole("dialog", { name: "Logga in igen" })).toBeVisible(
    { timeout: 15_000 },
  );
});

test("a sign-in link pasted in a tab that is open signs in, and the code leaves the address", async ({
  page,
  server,
}) => {
  const paste = (code: string) =>
    page.evaluate((hash) => void (window.location.hash = hash), `code=${code}`);
  await page.goto(server.origin);
  await expect(codeField(page)).toBeFocused();
  await paste("BCDFGHJKLMNN");
  await expect(page.getByRole("alert")).toContainText("Koden fungerar inte");
  expect(page.url()).toBe(`${server.origin}/`);
  await paste(CODE);
  await expect(row(page)).toBeVisible();
  expect(page.url()).toBe(`${server.origin}/`);

  // While the owner is signed in the code is only taken away: no one went back, and nothing was asked.
  await room(page, "Arbete").click();
  await paste("ZZZZZZZZZZZZ");
  await expect.poll(() => page.url()).toBe(`${server.origin}/`);
  await expect(page.locator('[data-room="work"] .work-agenda')).toBeVisible();

  // Over the rooms, once the session has ended.
  server.endSessions();
  await expect(page.getByRole("dialog", { name: "Logga in igen" })).toBeVisible(
    { timeout: 15_000 },
  );
  server.code = "ZZZZZZZZZZZZ";
  await paste("ZZZZZZZZZZZZ");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator('[data-room="work"] .work-agenda')).toBeVisible();
});

test("what is typed and not saved is asked about before a sign-out and a reload", async ({
  page,
  server,
}) => {
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await signIn(page, server);
  await room(page, "Arbete").click();
  await page
    .locator('[data-room="work"] .work-agenda-body > button')
    .first()
    .click();
  await page.locator(".work-detail-action[aria-label='Fler val']").click();
  await page.getByRole("button", { name: "Redigera" }).click();
  const title = page.getByLabel("Titel", { exact: true });
  /** Whether the page would have the browser ask now. */
  const holds = () =>
    page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  await expect(title).toBeVisible();
  expect(await holds()).toBe(false);
  await title.fill("Något annat");
  await expect.poll(holds).toBe(true);
  const more = page.getByRole("button", { name: "Språk och utloggning" });
  const signOut = page.getByRole("button", { name: "Logga ut" });

  await page.evaluate(() => window.location.reload());
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expect(title).toHaveValue("Något annat");

  await more.click();
  await signOut.click();
  const ask = page.getByRole("dialog", { name: "Logga ut utan att spara?" });
  await expect(
    ask.getByRole("button", { name: "Fortsätt redigera" }),
  ).toBeFocused();
  await look(page, "leave-1280");
  await page.keyboard.press("Enter");
  await expect(ask).toBeHidden();
  await expect(title).toHaveValue("Något annat");

  await more.click();
  await signOut.click();
  await ask.getByRole("button", { name: "Logga ut" }).click();
  await expect(codeField(page)).toBeVisible();
  // The owner has answered: the browser does not ask once more.
  expect(asked).toEqual(["beforeunload"]);
});

test("many rows are approved at once on a computer", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  expect(
    server.tools.find((one) => one.name === "get_triage_chapter")?.args.surface,
  ).toBe("desktop");
});

test("the browser's Back goes back in the rooms", async ({ page, server }) => {
  await signIn(page, server);
  await room(page, "Arbete").click();
  const task = page
    .locator('[data-room="work"] .work-agenda-body > button')
    .first();
  await task.click();
  const layers = page.locator('[data-room="work"] .sk-rooms__layer');
  await expect(layers).toHaveCount(2);
  await page.goBack();
  await expect(layers).toHaveCount(1);
  expect(page.url()).toBe(`${server.origin}/`);
});

test("signing out leaves nothing of the rooms", async ({ page, server }) => {
  await signIn(page, server);
  await page.getByRole("button", { name: "Språk och utloggning" }).click();
  await page.getByRole("button", { name: "Logga ut" }).click();
  await expect(page.getByLabel("Engångskod")).toBeFocused();
  await expect(review(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Engångskod")).toBeVisible();
});

test("the page says what is open, until the owner switches it off", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  const said = () => expect.poll(() => server.openView);
  await said().toMatchObject({
    room: "review",
    view: "review",
    object: { kind: "task" },
  });

  await room(page, "Arbete").click();
  await said().toEqual({ room: "work", view: "agenda" });
  await page
    .locator('[data-room="work"] .work-agenda-body > button')
    .first()
    .click();
  await said().toMatchObject({
    room: "work",
    view: "task",
    object: { kind: "task" },
  });
  await room(page, "Kontakter").click();
  await said().toEqual({ room: "contacts", view: "contacts" });

  const shares = page.getByRole("switch", {
    name: "Claude kan se vad du har öppet",
  });
  await expect(shares).toBeChecked();
  await shares.focus();
  await page.keyboard.press("Space");
  await expect(shares).not.toBeChecked();
  await said().toBeUndefined();
});

test("the owner marks tasks with the mouse and the keys, and Claude's changes leave the marks", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await room(page, "Arbete").click();
  const rows = page.locator('[data-room="work"] .work-agenda-row');
  const box = (n: number) => rows.nth(n).getByRole("checkbox");
  const bar = page.getByRole("region", { name: "Markerade uppgifter" });
  const layers = page.locator('[data-room="work"] .sk-rooms__layer');
  await expect(rows.first()).toBeVisible();
  const order = await page
    .locator('[data-room="work"] [data-web-mark]')
    .evaluateAll((boxes) =>
      boxes.map((one) => (one as HTMLElement).dataset.webMark!),
    );
  const ids = (...at: number[]) => at.map((n) => order[n]);
  const said = () =>
    expect.poll(() => server.openView?.marked_task_ids ?? "none");
  const calls = () => server.tools.filter(({ key }) => key !== undefined);
  const before = calls().length;

  // A mouse finds the box on the row it is over.
  const drawn = rows.nth(0).locator(".web-mark");
  await expect(drawn).toHaveCSS("opacity", "0");
  await rows.nth(0).hover();
  await expect(drawn).toHaveCSS("opacity", "1");
  await box(0).click();
  await expect(box(0)).toBeChecked();
  await expect(bar).toContainText("1 markerad");
  await said().toEqual(ids(0));

  // A press with a key held down marks wherever it lands, the done ring too, and opens nothing.
  await rows.nth(2).click({ modifiers: ["Shift"] });
  await rows
    .nth(4)
    .locator(".work-agenda-glyph")
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(bar).toContainText("4 markerade");
  // The keys go on from there.
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(layers).toHaveCount(1);
  // K steps to a row and opens it beside the list as ever; M takes its mark away.
  await page.keyboard.press("k");
  await expect(layers).toHaveCount(2);
  await page.keyboard.press("m");
  await said().toEqual(ids(0, 1, 2, 5));
  expect(calls()).toHaveLength(before);
  await look(page, "marked-1280");

  await bar.getByRole("button", { name: "Be Claude" }).click();
  const ask = page.getByRole("dialog", { name: "Be Claude" });
  await expect(ask).toContainText(
    "Flytta uppgifterna som jag har markerat i Sidekick till fredag",
  );
  await look(page, "marked-ask-1280");
  await page.keyboard.press("Escape");
  await expect(bar).toContainText("4 markerade");

  // Claude moves one of them, and another is gone: the page shows it, and the marks follow.
  const items = bigAgenda.items
    .filter(({ id }) => id !== order[1])
    .map((item) =>
      item.id === order[0]
        ? { ...item, agenda_group: "upcoming", due_at: iso(20), version: 2 }
        : item,
    );
  server.work.get_work_agenda = {
    structuredContent: { ...bigAgenda, items },
  };
  server.triage.touch(...order.slice(0, 2));
  await expect(bar).toContainText("3 markerade", { timeout: 8_000 });
  await said().toEqual(ids(0, 2, 5));

  await page
    .getByRole("switch", { name: "Claude kan se vad du har öppet" })
    .click();
  await expect(bar).toContainText("Claude kan inte se");
  await expect.poll(() => server.openView).toBeUndefined();
  await bar.getByRole("button", { name: "Låt Claude se" }).click();
  await said().toEqual(ids(0, 2, 5));

  // The first Esc is for the marks; the record stays open.
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(layers).toHaveCount(2);
  await said().toBe("none");
});

test("an open task shows none of the browser's own checkboxes", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await room(page, "Arbete").click();
  await page
    .locator(".work-agenda-row .work-agenda-body > button")
    .first()
    .click();
  // The steps are ticked by real checkboxes, with the app's own square drawn over each.
  const steps = page.locator('[data-room="work"] input[type="checkbox"]');
  await expect(steps.first()).toBeEnabled();
  expect(
    await steps.evaluateAll((boxes) =>
      boxes
        .filter((box) => {
          const { appearance, opacity } = getComputedStyle(box);
          return appearance !== "none" && opacity !== "0";
        })
        .map((box) => box.closest("li")?.textContent),
    ),
  ).toEqual([]);
});

test("the keyboard help and the way to Claude open from the page's row", async ({
  page,
  server,
}) => {
  await signIn(page, server);
  await page.getByRole("button", { name: "Kortkommandon" }).click();
  await expect(page.getByRole("dialog")).toContainText("Kortkommandon");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Be Claude" }).click();
  const ask = page.getByRole("dialog", { name: "Be Claude" });
  await expect(ask).toContainText("Gå igenom mina öppna uppgifter");
  await look(page, "ask-1280");
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Be Claude" })).toBeFocused();
});

const LOOKS = [
  { width: 1280, height: 800, scheme: "light", english: false },
  { width: 1920, height: 1080, scheme: "light", english: false },
  { width: 1280, height: 800, scheme: "dark", english: true },
  { width: 1920, height: 1080, scheme: "dark", english: false },
  { width: 390, height: 844, scheme: "light", english: false },
  { width: 320, height: 700, scheme: "dark", english: true },
] as const;

for (const { width, height, scheme, english } of LOOKS)
  test(`it is whole and passes axe at ${width} px, ${scheme}, ${english ? "English" : "Swedish"}`, async ({
    page,
    server,
  }) => {
    const name = `${width}-${scheme}-${english ? "en" : "sv"}`;
    await page.clock.install({ time: FIXTURE_NOW });
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(server.origin);
    if (english) await page.getByRole("button", { name: "English" }).click();
    await expect(page.getByRole("textbox")).toBeVisible();
    await look(page, `sign-in-${name}`);
    await page.getByRole("textbox").fill(CODE);
    await page.keyboard.press("Enter");
    await expect(row(page)).toBeVisible();
    await look(page, `review-${name}`);
    await page.locator("[data-triage-toggle]").nth(1).click();
    await expect(page.locator("[data-triage-row][data-open]")).toBeVisible();
    await look(page, `review-open-${name}`);
    if (width >= 1024) {
      await room(page, english ? "Work" : "Arbete").click();
      await expect(
        page.locator('[data-room="work"] .work-agenda-body').first(),
      ).toBeVisible();
      await look(page, `work-${name}`);
      await room(page, english ? "Contacts" : "Kontakter").click();
      await look(page, `contacts-${name}`);
    }
  });
