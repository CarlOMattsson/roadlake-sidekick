import { expect, test } from "@playwright/test";
import { openSidekick } from "./app-navigation-fixtures";
import { box, resolved, style } from "./computed-style";
import {
  deliverToolResult,
  effectiveTargetSize,
  openSimulatedApp,
  readBuiltApp,
  settled,
  waitForAppInitialized,
} from "./mcp-host-fixture";
import { bigTrash, controlReplies, sItem, sList } from "./one-screen-fixtures";

// Rows of Kontroll and Shopping measured in a real Chromium from computed style and boxes. Simulated host (see
// mcp-host-fixture.ts), not a real Claude or Android host: every tool answer is a fixture.

test("Kontroll: the title is a visible h2 in the title type under the Back row, and each row is the row template with its action across both lines", async ({
  page,
}) => {
  const { app, failures } = await openSidekick(page, {
    width: 390,
    theme: "light",
    tool: "list_trash",
    result: bigTrash,
    replies: controlReplies,
  });
  await settled(app);
  const title = app.getByRole("heading", {
    level: 2,
    name: "Minne och kontroll",
  });
  await expect(title).toBeVisible();
  const heading = await app.locator("#root").evaluate((root) => {
    const probe = document.createElement("span");
    root.appendChild(probe);
    probe.style.font = "var(--sk-type-title)";
    const computed = getComputedStyle(probe);
    const out = {
      fontSize: computed.fontSize,
      fontWeight: computed.fontWeight,
    };
    probe.remove();
    return out;
  });
  expect(
    await style(
      title,
      "fontSize",
      "fontWeight",
      "color",
      "marginTop",
      "position",
    ),
  ).toEqual({
    ...heading,
    color: await resolved(app, "color", "var(--sk-fg)"),
    marginTop: "-4px",
    position: "static",
  });

  const row = app.locator(".control-row").first();
  await expect(row).toBeVisible();
  const rowBox = await box(row);
  expect(rowBox.height).toBeGreaterThanOrEqual(48);
  const air = await resolved(app, "padding-top", "var(--sk-row-pad)");
  expect(await style(row, "display", "paddingTop", "paddingBottom")).toEqual({
    display: "grid",
    paddingTop: air,
    paddingBottom: air,
  });
  // The meta line breaks onto more lines instead of being cut (when it was deleted decides what to restore), with no
  // margin of its own under the title.
  const secondary = row.locator(".control-row-secondary");
  expect(
    await style(
      secondary,
      "marginTop",
      "whiteSpace",
      "textOverflow",
      "overflowX",
    ),
  ).toEqual({
    marginTop: "0px",
    whiteSpace: "normal",
    textOverflow: "clip",
    overflowX: "visible",
  });
  for (const line of await app.locator(".control-row-secondary").all())
    expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  // The action stands in the second column, centred on the row across both of its lines.
  const [action, primary, meta] = await Promise.all([
    box(row.locator(".control-row-action")),
    box(row.locator(".control-row-primary")),
    box(secondary),
  ]);
  expect(action.x).toBeGreaterThan(primary.x + primary.width - 1);
  expect(action.y + action.height / 2).toBeCloseTo(
    rowBox.y + rowBox.height / 2,
    0,
  );
  expect(meta.y).toBeGreaterThanOrEqual(primary.y + primary.height - 1);
  expect(failures).toEqual([]);
});

test("Shopping store view: a held row keeps its place and height, and the bar's Undo is a 44 px target inside the view", async ({
  page,
}) => {
  const milk = sItem(1, "Mjölk", { quantity: "2", unit: "l", store: "ICA" });
  const detail = {
    shopping_list: sList,
    items: [milk, sItem(2, "Bröd", { store: "ICA" })],
    next_offset: null,
    evaluated_on: "2026-11-13",
  };
  const opened = await openSimulatedApp(page, {
    resource: readBuiltApp("shopping", "en"),
    width: 375,
    height: 800,
    hostContext: {
      locale: "en",
      theme: "light",
      displayMode: "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
    },
    replies: {
      list_shopping_lists: {
        structuredContent: { lists: [sList], next_offset: null },
      },
      get_shopping_list: { structuredContent: detail },
      set_shopping_item_purchased: {
        structuredContent: {
          item: { ...milk, purchased: true, version: 2 },
          evaluated_on: "2026-11-13",
        },
      },
    },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, detail);
  await settled(opened.app);
  const rowOf = (name: string) =>
    opened.app
      .getByRole("listitem")
      .filter({ has: opened.app.getByText(name, { exact: true }) })
      .first();
  const before = await box(rowOf("Mjölk"));
  await opened.app
    .getByRole("button", { name: "Mark Mjölk as bought" })
    .click();
  const undo = opened.app
    .locator(".sk-receipt-slot")
    .getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  // The row stays where it was with the height it had; the Undo is not in it.
  const held = opened.app.locator(".shopping-held-item").first();
  await expect(held).toBeVisible();
  const after = await box(held);
  expect(after.y).toBeCloseTo(before.y, 0);
  expect(after.height).toBeCloseTo(before.height, 0);
  await expect(held.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  // The bar's Undo is a 44 px target at least, and the bar rests inside the window.
  const [undoBox, target, barBox] = await Promise.all([
    box(undo),
    effectiveTargetSize(undo),
    box(opened.app.locator(".sk-receipt")),
  ]);
  expect(target?.height ?? undoBox.height).toBeGreaterThanOrEqual(44);
  expect(barBox.y).toBeGreaterThanOrEqual(0);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(800 + 0.5);
  expect(barBox.x).toBeGreaterThanOrEqual(0);
  expect(barBox.x + barBox.width).toBeLessThanOrEqual(375 + 0.5);
  expect(opened.failures).toEqual([]);
});
