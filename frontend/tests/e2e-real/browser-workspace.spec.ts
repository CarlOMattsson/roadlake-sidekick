import { expect, test as base } from "@playwright/test";

import {
  approveGroup,
  closeReview,
  investigated,
  make,
  read,
  stands,
} from "./triage-run";
import { seed } from "./real-backend";
import { startWebProcess, type WebProcess } from "./web-process";

// The checked-in page in a real browser, given out by the real process of the web workspace: its sign-in, its cookie, its
// policy and its tool routes, with the server as the judge of every decision. No host is simulated here.

const test = base.extend<object, { web: WebProcess }>({
  web: [
    // eslint-disable-next-line no-empty-pattern -- Playwright asks for a destructured first argument.
    async ({}, provide) => {
      const web = await startWebProcess();
      await provide(web);
      await web.stop();
    },
    { scope: "worker" },
  ],
});
test.use({ viewport: { width: 1280, height: 800 } });

test("a paired browser decides a row and a group, and is signed out when it is revoked", async ({
  page,
  web,
}) => {
  test.slow();
  const stopped: string[] = [];
  page.on("pageerror", (error) => stopped.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text()))
      stopped.push(message.text());
  });

  const tasks = [
    await make("Boka färjan"),
    await make("Stäm pianot"),
    await make("Olja staketet"),
  ];
  // Left as it is, so that the review ends with a row undecided.
  await make("Behåll hängmattan");
  await investigated(
    Object.fromEntries(
      tasks.map(({ id }) => [
        id,
        {
          verdict: "done",
          reason: "already_answered",
          short: "Svaret har kommit",
          still_open: false,
          sources: [
            {
              kind: "mail",
              title: "Svar",
              url: "https://mail.example.com/reply",
            },
          ],
        },
      ]),
    ),
  );
  const done = async () => {
    const states = await Promise.all(tasks.map(({ id }) => read(id)));
    return states.filter((task) => task.status === "completed").length;
  };

  // A wrong code is refused by the server, and the code from the terminal signs in.
  const { code } = await web.terminal<{ code: string }>("pair-browser");
  await page.goto(web.origin);
  const field = page.getByLabel("Engångskod");
  await expect(field).toBeFocused();
  await page.keyboard.type("BBBB-BBBB-BBBB");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Koden fungerar inte");
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
  await page
    .locator(".triage-rail__item", { hasText: "Redan besvarade" })
    .first()
    .click();

  // One row by its key, from the row itself.
  await expect(page.locator("[data-triage-toggle]")).toHaveCount(3);
  await page.locator("[data-triage-toggle]").first().focus();
  await stands(page);
  await page.keyboard.press("a");
  await expect.poll(done).toBe(1);
  // One of the two that are left, to be changed after the group has been approved.
  const open = await Promise.all(tasks.map(({ id }) => read(id)));
  const later = open.find((task) => task.status !== "completed")!;
  await approveGroup(page, page, 2);
  await expect(page.getByText("2 godkända tillsammans")).toBeVisible();
  expect(await done()).toBe(3);

  // The server says why it takes nothing back, and which row stood in the way; the page names it.
  const { version } = await read(later.id);
  await seed("update_task", {
    task_id: later.id,
    version,
    changes: { title: `${later.title} efteråt` },
  });
  await stands(page);
  await page.getByRole("button", { name: "Ångra alla 2" }).click();
  await expect(page.locator(".triage-met")).toContainText("Inget ångrades.");
  await expect(page.locator(".triage-met")).toContainText(later.title);
  expect(await done()).toBe(3);

  // The terminal takes the browser's session: the page asks for a code by itself, and has nothing without one.
  await closeReview(page, page);
  await page.locator(".sk-rooms__tab", { hasText: "Arbete" }).click();
  const [browser] = await web.terminal<{ id: string }[]>("list-browsers");
  await web.terminal("revoke-browser", "--session-id", browser!.id);
  await expect(page.getByRole("dialog", { name: "Logga in igen" })).toBeVisible(
    { timeout: 10_000 },
  );
  await page.reload();
  await expect(page.getByRole("heading", { name: "Logga in" })).toBeVisible();
  await expect(page.locator(".sk-rooms__tab")).toHaveCount(0);
  expect(stopped).toEqual([]);
});
