import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import {
  deliverToolResult,
  openSimulatedApp,
  readBuiltApp,
  settled,
  waitForAppInitialized,
} from "./mcp-host-fixture";
import { entry, journalDay, ok } from "./sidekick-domain-fixtures";

// A saved entry with a long text, edited while the on-screen keyboard is up: where the line with the caret stands.
// Simulated host in Chromium (see mcp-host-fixture.ts), not a real Claude or Android host. The keyboard is simulated as
// what it does to the page in the phone's app: the window gets lower.

const LINES = 60;
/** One short line each, so the caret's line is the count of the line breaks before it. */
const longText = Array.from(
  { length: LINES },
  (_, index) => `Rad ${index + 1}`,
).join("\n");
const longEntry = { ...entry, summary: longText };

/** Width, height of the frame and what the keyboard leaves of it. */
const PHONES = [
  [320, 568, 318],
  [375, 812, 500],
  [412, 915, 590],
] as const;

async function openEdit(
  page: Page,
  width: number,
  height: number,
  context: Record<string, unknown> = { platform: "mobile" },
) {
  await page.clock.setFixedTime(new Date("2026-10-24T12:00:00Z"));
  const { app, failures } = await openSimulatedApp(page, {
    resource: readBuiltApp("journal", "sv"),
    width,
    height,
    hostContext: {
      locale: "sv",
      theme: "light",
      displayMode: "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      ...context,
    },
    hostCapabilities: { serverTools: {}, message: {} },
    replies: {
      get_journal_entry: ok({ entry: longEntry }),
      get_journal_day: ok(journalDay),
    },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, { entry: longEntry });
  await settled(app);
  await app.getByRole("button", { name: "Ändra anteckningen" }).click();
  return { app, failures, text: app.locator(".journal-focus-text") };
}

/** The window as the keyboard leaves it. */
async function resizeWindow(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate((next) => {
    document.querySelector("iframe")!.style.height = `${next}px`;
  }, height);
}

/** Pixels from the caret's line to what lies over the page: the bands above it, and the bar or the window's end below. */
function caretRoom(app: FrameLocator) {
  return app.locator(".journal-focus-text").evaluate((node) => {
    const field = node as HTMLTextAreaElement;
    const line = parseFloat(getComputedStyle(field).lineHeight);
    const before = field.value.slice(0, field.selectionEnd).split("\n").length;
    const end =
      field.getBoundingClientRect().top + before * line - field.scrollTop;
    const bar = document
      .querySelector(".journal-focus-bar")!
      .getBoundingClientRect();
    const strip = document
      .querySelector(".sk-rooms__bar")!
      .getBoundingClientRect();
    return {
      above: end - line - strip.bottom,
      below: Math.min(bar.top, window.innerHeight) - end,
    };
  });
}

async function expectCaretClear(app: FrameLocator) {
  await expect
    .poll(async () => {
      const room = await caretRoom(app);
      return Math.min(room.above, room.below);
    })
    .toBeGreaterThanOrEqual(0);
}

for (const [width, height, withKeyboard] of PHONES) {
  test(`Journal edit at ${width} px with the keyboard up: the line being written stands between the strip and Save, first, last and on the way`, async ({
    page,
  }) => {
    const { app, failures, text } = await openEdit(page, width, height);
    await text.focus();
    await resizeWindow(page, width, withKeyboard);
    await text.press("Control+End");
    await text.pressSequentially(" slut");
    await expectCaretClear(app);
    await text.press("Enter");
    await text.pressSequentially("ny rad");
    await expectCaretClear(app);
    await text.press("Control+Home");
    await expectCaretClear(app);
    for (let step = 0; step < 30; step += 1) await text.press("ArrowDown");
    await expectCaretClear(app);
    expect(failures).toEqual([]);
  });

  test(`Journal edit at ${width} px: a line low on the screen stays in view when the keyboard opens`, async ({
    page,
  }) => {
    const { app, text } = await openEdit(page, width, height);
    await text.focus();
    await text.press("Control+Home");
    const down = Math.floor((height - 330) / 24);
    for (let step = 0; step < down; step += 1) await text.press("ArrowDown");
    await resizeWindow(page, width, withKeyboard);
    await expectCaretClear(app);
  });
}

for (const [frame, context] of [
  ["the page scrolls", {}],
  [
    "the detail scrolls by itself",
    { containerDimensions: { width: 1280, height: 800 } },
  ],
] as const) {
  test(`Journal edit in a wide window where ${frame}: the line being written stands above Save`, async ({
    page,
  }) => {
    const { app, text } = await openEdit(page, 1280, 800, {
      platform: "web",
      ...context,
    });
    await text.press("Control+End");
    await text.pressSequentially(" slut");
    await expectCaretClear(app);
    await text.press("Control+Home");
    await expectCaretClear(app);
  });
}

/** Where the text field and the page stand: its height, the room between the strip and the bar, and both scrolls. */
function textRoom(app: FrameLocator) {
  return app.locator(".journal-focus-text").evaluate((node) => {
    const bar = document
      .querySelector(".journal-focus-bar")!
      .getBoundingClientRect();
    const strip = document
      .querySelector(".sk-rooms__bar")!
      .getBoundingClientRect();
    return {
      height: node.clientHeight,
      room: Math.min(bar.top, window.innerHeight) - strip.bottom,
      page: Math.round(window.scrollY),
      inside: Math.round(node.scrollTop),
      whole: node.scrollHeight <= node.clientHeight,
    };
  });
}

for (const [width, height, withKeyboard] of PHONES) {
  test(`Journal edit at ${width} px: a long text is no higher than what shows of it, and the page stands still while it scrolls`, async ({
    page,
  }) => {
    const { app, text } = await openEdit(page, width, height);
    await text.focus();
    await resizeWindow(page, width, withKeyboard);
    await text.press("Control+Home");
    await expectCaretClear(app);
    const start = await textRoom(app);
    expect(start.height).toBeLessThanOrEqual(start.room);
    // The browser stops at the caret's own top, a few pixels into the first line's leading.
    expect(start.inside).toBeLessThan(12);
    // The caret walks through the text: only the text scrolls.
    for (let step = 0; step < 30; step += 1) await text.press("ArrowDown");
    await expect
      .poll(async () => (await textRoom(app)).inside)
      .toBeGreaterThan(0);
    expect((await textRoom(app)).page).toBe(start.page);
    // So it does under the wheel, until its end.
    const before = (await textRoom(app)).inside;
    await text.hover({ position: { x: 40, y: 40 } });
    await page.mouse.wheel(0, 120);
    await expect
      .poll(async () => (await textRoom(app)).inside)
      .toBeGreaterThan(before);
    expect((await textRoom(app)).page).toBe(start.page);
  });
}

test("Journal edit in a wide window: the text grows with what is written and the page scrolls", async ({
  page,
}) => {
  const { app } = await openEdit(page, 1024, 768);
  const text = await textRoom(app);
  expect(text.whole).toBe(true);
  expect(text.height).toBeGreaterThan(768);
});
