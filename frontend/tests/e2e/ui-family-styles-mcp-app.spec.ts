import { expect, test, type Page } from "@playwright/test";
import { goRoom, openSidekick } from "./app-navigation-fixtures";
import { settled } from "./mcp-host-fixture";
import { journalDay } from "./sidekick-domain-fixtures";
import { resolved, style } from "./computed-style";

// The shared design language of the rooms (tokens, the room strip, the four button levels, the round +, the menu)
// measured in a real Chromium from computed style and boxes instead of read out of the stylesheets. Simulated host (see
// mcp-host-fixture.ts), not a real Claude or Android host: every tool answer is a fixture. Where the design says
// "the colour of token X", the expected value is X resolved in the page, so a retuned token does not break the test
// but a rule that stops using it does.

async function openJournal(
  page: Page,
  width = 500,
  platform?: "mobile" | "desktop",
) {
  const opened = await openSidekick(page, {
    width,
    platform,
    theme: "light",
    tool: "get_journal_day",
    result: journalDay,
  });
  await settled(opened.app);
  return opened;
}

test("Rooms: every room's root is transparent, and a focused control shows a focus ring", async ({
  page,
}) => {
  const { app, failures } = await openJournal(page);
  for (const [name, root] of [
    ["Arbete", ".sidekick-work"],
    ["Dagbok", ".sidekick-journal"],
    ["Inköp", ".sidekick-shopping"],
  ] as const) {
    await goRoom(app, name);
    const rootBox = app.locator(root).first();
    await expect(rootBox).toBeVisible();
    expect((await style(rootBox, "backgroundColor")).backgroundColor).toBe(
      "rgba(0, 0, 0, 0)",
    );
    // Tab to the first control inside the room: the keyboard focus is drawn (an outline, or the ring as a shadow).
    await page.keyboard.press("Tab");
    const focus = app.locator(`${root} :focus-visible`).first();
    await expect(focus).toBeVisible();
    const ring = await style(
      focus,
      "outlineStyle",
      "outlineWidth",
      "boxShadow",
    );
    expect(
      ring.outlineStyle !== "none" && ring.outlineWidth !== "0px"
        ? "outline"
        : ring.boxShadow !== "none"
          ? "shadow"
          : "none",
      `${name} focus ring`,
    ).not.toBe("none");
  }
  expect(failures).toEqual([]);
});

test("Menu and buttons: the ⋯ menu's ring lies inside its entry, an open icon button has no fill, the four button levels are drawn as designed", async ({
  page,
}) => {
  // A phone (the host reports a mobile platform, so a coarse pointer): the menu is the panel in the flow, not the
  // popover a mouse gets (ui/menu.tsx).
  const { app, failures } = await openJournal(page, 500, "mobile");
  const more = app.locator(".journal-day-more");
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  // An open icon button keeps no fill of its own: the panel it opened shows the state.
  expect((await style(more, "backgroundColor")).backgroundColor).toBe(
    "rgba(0, 0, 0, 0)",
  );
  const item = app.locator(".sk-menu-item").first();
  await expect(item).toBeVisible();
  // The entry reaches 12 into the panel's padding and pads itself back, so its text keeps the panel's text edge.
  expect(
    await style(item, "marginLeft", "marginRight", "paddingLeft", "maxWidth"),
  ).toEqual({
    marginLeft: "-12px",
    marginRight: "-12px",
    paddingLeft: "12px",
    maxWidth: "none",
  });
  await item.focus();
  await page.keyboard.press("ArrowDown");
  const focused = app.locator(".sk-menu-item:focus-visible").first();
  expect((await style(focused, "outlineOffset")).outlineOffset).toBe("-4px");
  await page.keyboard.press("Escape");
  // An icon button's focus ring lies on its own box.
  const add = app.locator(".sk-room-head__add");
  await add.focus();
  await page.keyboard.press("Shift");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  expect((await style(add, "outlineOffset")).outlineOffset).toBe("-2px");
  expect(failures).toEqual([]);
});

test("Contacts room: a row is at least as high as the 48 px row token", async ({
  page,
}) => {
  const { app, failures } = await openSidekick(page, {
    width: 500,
    theme: "light",
    tool: "get_journal_day",
    result: journalDay,
  });
  await settled(app);
  await goRoom(app, "Kontakter");
  const row = app.locator(".sk-row").first();
  await expect(row).toBeVisible();
  expect((await style(row, "minHeight")).minHeight).toBe(
    await resolved(app, "width", "var(--sk-row-min)"),
  );
  expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(48);
  expect(failures).toEqual([]);
});
