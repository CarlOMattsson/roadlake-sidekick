import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";

import type { TriageServer } from "../fixtures/triage-server";
import {
  deliverToolResult,
  effectiveTargetSizes,
  openSimulatedApp,
  readBuiltApp,
  settled,
  waitForAppInitialized,
  type AppLocale,
} from "./mcp-host-fixture";

// What the specs of the triage review share: how it is opened in the SIMULATED host, and what is asked of every look.

export type Look = {
  width: number;
  height?: number;
  locale?: AppLocale;
  theme?: "light" | "dark";
  mode?: "inline" | "fullscreen";
  /** More of what the host says, over what the width gives. */
  context?: Record<string, unknown>;
};

/** The review in full, as a get_triage_run result opens it, on a phone below 600 px and on a computer from there. */
export async function openReview(
  page: Page,
  server: TriageServer,
  { width, height = 800, locale = "sv", theme = "light", mode, context }: Look,
) {
  const touch = width < 600;
  const opened = await openSimulatedApp(page, {
    resource: readBuiltApp("sidekick", locale),
    width,
    height,
    hostCapabilities: { serverTools: {}, message: {}, openLinks: {} },
    hostContext: {
      theme,
      displayMode: mode ?? "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { tool: { name: "get_triage_run" } },
      platform: touch ? "mobile" : "desktop",
      deviceCapabilities: { touch, hover: !touch },
      ...context,
    },
    replies: {},
    forwardToolCall: (name, args) => Promise.resolve(server.handle(name, args)),
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, server.overview());
  await settled(opened.app);
  return opened;
}

/** The controls whose touch area is under 44 px, with its size. */
export async function smallTargets(scope: Locator): Promise<string[]> {
  const controls = scope.locator(
    ":is(button, a, input, [role=menuitemradio]):visible",
  );
  const sizes = await effectiveTargetSizes(controls);
  const names = await controls.evaluateAll((all) =>
    all.map((one) => `${one.className} ${one.textContent}`),
  );
  return sizes.flatMap(({ width, height }, at) =>
    Math.min(width, height) < 43.5 ? [`${names[at]} ${width}x${height}`] : [],
  );
}

/** Nothing stands outside the window, everything can be hit with a finger on a phone, and axe finds nothing. */
export async function fitsAndPasses(
  page: Page,
  app: FrameLocator,
  review: Locator,
  width: number,
) {
  await settled(app);
  expect(
    await app
      .locator("html")
      .evaluate((html) => html.scrollWidth - html.clientWidth),
  ).toBeLessThanOrEqual(0);
  if (width < 600) expect(await smallTargets(review)).toEqual([]);
  const found = await new AxeBuilder({ page })
    .include("iframe")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    found.violations.map((one) => [
      one.id,
      one.nodes.map((node) => node.html.slice(0, 160)),
    ]),
  ).toEqual([]);
}

/** The elements drawn past the edge of the window. */
export const outside = (scope: Locator) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("*")]
      .filter(
        (one) =>
          one.checkVisibility() &&
          !one.closest(".work-visually-hidden") &&
          one.getBoundingClientRect().right > window.innerWidth + 1,
      )
      .map((one) => one.className),
  );
