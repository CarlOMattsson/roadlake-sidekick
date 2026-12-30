import {
  expect,
  test,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdirSync } from "node:fs";
import { ok } from "./communications-fixtures";
import {
  draftOf,
  fitsWidth,
  matter,
  openReplyOf,
  readThrough,
  type Case,
} from "./communications-reply";
import {
  setHostContext,
  setHostReply,
  settled,
  simulatedHostState,
} from "./mcp-host-fixture";

// What counts as read before a reply can be approved, and who it goes to when Claude and the owner change that at once,
// on the SIMULATED host. The last part gives the frame its content's whole height and lets the host's own page scroll,
// as a host may. This is not a run in a real Claude host or on Android, and says nothing of what those do with the
// frame's height. Synthetic data only. COMM_SHOTS=<dir> writes the screenshots of the visual check.

const SHOTS = process.env.COMM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** One paragraph with no line break in it, taller than any phone. */
const TALL = {
  draft: {
    body: `Hej!\n\n${"Vi har gått igenom offerten punkt för punkt och har några frågor om leveransen. ".repeat(30)}\n\nHälsningar\nBo`,
  },
  decisions: ["approve"],
};
const LONG_FILE = `Underlag till beställningen ${"av möbler och belysning ".repeat(6)}2026.pdf`;

const approve = (app: FrameLocator) =>
  app.getByRole("button", { name: "Godkänn att skicka", exact: true });
const readOn = (app: FrameLocator) =>
  app.getByRole("button", { name: "Läs vidare", exact: true });

/** Tabs until `target` has the focus. */
async function tabTo(page: Page, target: Locator) {
  for (let press = 0; press < 60; press += 1) {
    if (
      (await target.count()) === 1 &&
      (await target.evaluate((one) => one === document.activeElement))
    )
      return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

/** Where a button stands in the part of the window that neither the top bar nor the host's own field covers. */
const clear = (button: Locator) =>
  button.evaluate((one) => {
    const { top, bottom } = one.getBoundingClientRect();
    const bar = document.querySelector(".sk-rooms__bar");
    const foot = one.closest(".comm-decide");
    const reserve = foot
      ? parseFloat(getComputedStyle(foot).scrollMarginBlockEnd) || 0
      : 0;
    const from = bar?.getBoundingClientRect().bottom ?? 0;
    return top >= from - 1 && bottom <= window.innerHeight - reserve + 1;
  });

// The decision keeps its place at the foot only where the letter has room over it; elsewhere it stands after the letter.
for (const [name, view, text, atFoot] of [
  ["390 px", { width: 390, height: 844 }, "100%", true],
  ["a low window", { width: 740, height: 360 }, "100%", false],
  ["1280 x 800 at 300 % zoom", { width: 427, height: 267 }, "100%", false],
  ["320 x 256", { width: 320, height: 256 }, "100%", false],
  ["320 px, 200 % text", { width: 320, height: 640 }, "200%", false],
] as const)
  test(`a paragraph taller than the screen is read and approved by the keyboard alone (${name})`, async ({
    page,
  }) => {
    test.slow();
    const app = await openReplyOf(page, TALL, view);
    await app.locator("html").evaluate((root, size) => {
      root.style.fontSize = size;
    }, text);
    await settled(app);
    const shot = async (at: string) => {
      if (SHOTS)
        await page.screenshot({
          path: `${SHOTS}/read-${view.width}x${view.height}-${at}.png`,
        });
    };
    await expect(app.locator(".comm-decide")).toHaveCSS(
      "position",
      atFoot ? "sticky" : "static",
    );
    const tall = app
      .locator("[data-draft-body] > [data-see]")
      .filter({ hasText: "punkt för punkt" });
    const at = () => tall.evaluate((one) => one.getBoundingClientRect().top);
    await tabTo(page, readOn(app));
    await shot("start");
    let last = Infinity;
    let inside = 0;
    // Every press moves the letter on, or ends the reading; none is dead.
    for (let press = 0; press < 150; press += 1) {
      if ((await readOn(app).count()) === 0) break;
      await page.keyboard.press("Enter");
      await page.waitForTimeout(80);
      const top = await at();
      if ((await readOn(app).count()) === 1)
        expect(top).toBeLessThan(last - 20);
      if (top < 0) inside += 1;
      if (inside === 3) await shot("inside");
      last = top;
    }
    expect(inside).toBeGreaterThan(1);
    await expect(approve(app)).toBeFocused();
    await settled(app);
    await shot("decide");
    expect(await clear(approve(app))).toBe(true);
    // The tap must not come as the text changes; then the key alone approves.
    await page.waitForTimeout(800);
    await page.keyboard.press("Enter");
    await expect
      .poll(async () =>
        (await simulatedHostState(page)).calls.filter(
          (call) => call.name === "decide_communication_draft",
        ),
      )
      .toHaveLength(1);
  });

test("a long file name stands whole while the owner decides", async ({
  page,
}) => {
  const app = await openReplyOf(
    page,
    {
      draft: {
        attachments: [
          {
            file_name: LONG_FILE,
            media_type: "application/pdf",
            size_bytes: 1_240_000,
            sha256: "b".repeat(64),
          },
        ],
      },
      decisions: ["approve"],
    },
    { width: 320, height: 640 },
  );
  await readThrough(app);
  const name = app.locator(".comm-file__name");
  await expect(name).toHaveText(LONG_FILE);
  await expect(name).toBeInViewport({ ratio: 1 });
  await fitsWidth(app);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/long-file-320.png` });
});

/** The host gives the frame its content's height, or more, and scrolls its own page. */
async function growFrame(page: Page, app: FrameLocator) {
  const height = await app
    .locator("html")
    .evaluate((root) => root.scrollHeight + 400);
  await page.locator("iframe").evaluate((frame, to) => {
    frame.style.height = `${to}px`;
  }, height);
  await settled(app);
  return height;
}

test("a frame grown to the whole letter is read by scrolling the host's page, never at once", async ({
  page,
}) => {
  const app = await openReplyOf(page, TALL, { width: 390, height: 700 });
  const height = await growFrame(page, app);
  expect(height).toBeGreaterThan(1800);
  // The frame's own window now holds all of the letter; the screen does not.
  expect(await app.locator("html").evaluate(() => window.innerHeight)).toBe(
    height,
  );
  await page.waitForTimeout(900);
  await expect(readOn(app)).toHaveCount(1);
  await expect(approve(app)).toHaveCount(0);
  // To the end in one jump: what lies between has not been on the screen.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(900);
  await expect(approve(app)).toHaveCount(0);
  // The button leads on from the frame through the host's page.
  await readOn(app).click();
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeLessThan(height / 2);
  for (let y = 0; y < height; y += 300) {
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await page.waitForTimeout(350);
  }
  await expect(approve(app)).toHaveCount(1);
});

const EDITING: Case = { draft: { state: "editing" }, decisions: [] };

test("Claude's recipients stand against the owner's, and neither is written over the other without a choice", async ({
  page,
}) => {
  const app = await openReplyOf(page, EDITING, {
    width: 375,
    height: 812,
    replies: {
      save_communication_draft: {
        isError: true,
        structuredContent: { code: "conflict" },
      },
    },
  });
  await app.getByRole("button", { name: "Ändra mottagare och ämne" }).click();
  const field = app.getByLabel("Till, en adress per rad");
  await field.fill("kim.berg@foreningen.example");
  const ready: Locator = app.getByRole("button", { name: "Markera som klart" });
  await expect(ready).toBeDisabled();
  await settled(app);
  if (SHOTS)
    await page.screenshot({
      path: `${SHOTS}/head-unsaved-375.png`,
      fullPage: true,
    });
  const theirs: Case = {
    draft: {
      ...EDITING.draft,
      version: 4,
      digest: "d".repeat(64),
      recipients: ["Eva Lind <eva.lind@foreningen.example>"],
      subject: "Offerten, svar",
    },
    decisions: [],
  };
  await setHostReply(page, "get_communication_item", matter(theirs, "sv"));
  await app.getByRole("button", { name: "Spara", exact: true }).click();
  await expect(app.getByText("Claude har ändrat utkastet")).toBeVisible();
  await expect(app.getByText(/eva\.lind@/)).toBeVisible();
  await expect(field).toHaveValue("kim.berg@foreningen.example");
  await fitsWidth(app);
  if (SHOTS)
    for (const theme of ["light", "dark"] as const) {
      await setHostContext(page, { theme });
      await settled(app);
      await page.screenshot({
        path: `${SHOTS}/head-conflict-375-${theme}.png`,
      });
    }
  await setHostReply(
    page,
    "save_communication_draft",
    ok({ outcome: "updated", draft: draftOf(theirs, "sv") }),
  );
  await app.getByRole("button", { name: "Behåll min" }).click();
  await expect
    .poll(async () =>
      (await simulatedHostState(page)).calls
        .filter((call) => call.name === "save_communication_draft")
        .map((call) => call.arguments?.expected_version),
    )
    .toEqual([3, 4]);
});

test("recipients that are not saved outlive the matter's title, a turned phone and a new draft", async ({
  page,
}) => {
  const app = await openReplyOf(page, EDITING, {
    width: 375,
    height: 812,
    replies: {
      save_communication_draft: {
        isError: true,
        structuredContent: { code: "conflict" },
      },
    },
  });
  const shot = async (name: string) => {
    await settled(app);
    await fitsWidth(app);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };
  const turn = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.locator("iframe").evaluate(
      (frame, to) => {
        frame.style.width = `${to.width}px`;
        frame.style.height = `${to.height}px`;
      },
      { width, height },
    );
  };
  const mine = "kim.berg@foreningen.example";
  await app.getByRole("button", { name: "Ändra mottagare och ämne" }).click();
  const field = app.getByLabel("Till, en adress per rad");
  await field.fill(mine);
  await app.locator(".comm-context__matter").click();
  await expect(field).toHaveCount(0);
  const card = app.getByText("Ändrade mottagare eller ämne är inte sparade");
  await card.scrollIntoViewIfNeeded();
  await shot("head-card-375");
  await card.click();
  await expect(field).toHaveValue(mine);
  await turn(812, 375);
  await expect(app.locator('[data-pane="item"]')).toBeVisible();
  await expect(field).toHaveValue(mine);
  await expect(
    app.getByRole("button", { name: "Markera som klart" }),
  ).toBeDisabled();
  await turn(375, 812);
  await expect(field).toHaveValue(mine);
  const next: Case = {
    draft: {
      ...EDITING.draft,
      id: "019f1000-0000-7000-8000-00000000d0ff",
      recipients: ["Eva Lind <eva.lind@foreningen.example>"],
    },
    decisions: [],
  };
  await setHostReply(page, "get_communication_item", matter(next, "sv"));
  await app.getByRole("button", { name: "Spara", exact: true }).click();
  const lost = app.locator(".sk-message", {
    hasText: "Din ändring av mottagare och ämne sparades inte",
  });
  await expect(lost).toContainText(mine);
  await expect(
    app.getByRole("button", { name: "Markera som klart" }),
  ).toBeEnabled();
  await lost.scrollIntoViewIfNeeded();
  await shot("head-lost-375");
  await setHostContext(page, { theme: "dark" });
  await shot("head-lost-375-dark");
});
