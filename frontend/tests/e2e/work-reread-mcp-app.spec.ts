import { expect, test } from "@playwright/test";
import { bigAgenda, FIXTURE_NOW, workReplies } from "./one-screen-fixtures";
import {
  deliverToolResult,
  openSimulatedApp,
  readBuiltApp,
  settled,
  waitForAppInitialized,
} from "./mcp-host-fixture";

// The agenda reads again by itself when the server refuses a change because the Task was changed elsewhere, on the
// simulated host (mcp-host-fixture.ts) with made-up answers: not a real Claude host, and no real phone. The control the
// owner stands on keeps the focus the whole time, so the keys and a screen reader go on from the same row.

for (const width of [375, 1280])
  test(`the focus stays on its row while the agenda reads again, ${width} px`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(FIXTURE_NOW);
    let release: (() => void) | undefined;
    const replies: Record<string, unknown> = workReplies;
    const { app, failures } = await openSimulatedApp(page, {
      resource: readBuiltApp("sidekick", "sv"),
      width,
      height: 812,
      hostContext: {
        locale: "sv",
        theme: "light",
        displayMode: "fullscreen",
        availableDisplayModes: ["inline", "fullscreen"],
      },
      replies: {},
      forwardToolCall: async (name) => {
        if (name === "update_task")
          return { isError: true, structuredContent: { code: "conflict" } };
        if (name === "get_work_agenda") {
          await new Promise<void>((resolve) => (release = resolve));
          return { structuredContent: bigAgenda };
        }
        return replies[name] ?? { isError: true };
      },
    });
    await waitForAppInitialized(page);
    await deliverToolResult(page, bigAgenda);
    await settled(app);

    const ring = app.locator("button.work-agenda-glyph").nth(2);
    await ring.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => release !== undefined).toBe(true);
    await expect(app.locator(".work-agenda-loading")).toBeVisible();
    await expect(ring).toBeFocused();
    await expect(ring).toHaveAttribute("aria-disabled", "true");
    release!();
    await expect(ring).not.toHaveAttribute("aria-disabled");
    await expect(ring).toBeFocused();
    expect(failures).toEqual([]);
  });
