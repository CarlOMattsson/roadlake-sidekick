import { expect, test, type FrameLocator } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { ids, openCommunications, queue } from "./communications-fixtures";
import { setHostContext, settled } from "./mcp-host-fixture";

// Where Back leads from a matter and a reply opened by a card in the conversation, on the SIMULATED host. The way in from
// another room is in next-step-mcp-app.spec.ts, and the phone's system Back in communications-entry.test.tsx. This is
// not a run in a real Claude host or on Android. COMM_SHOTS=<dir> writes the screenshots of the visual check.

const SHOTS = process.env.COMM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const MATTER = "Svara om offerten till föreningen";
const REPLY = "Bekräfta tid för styrelsemötet";

/** The one Back row there is, and the place it names. */
async function backTo(app: FrameLocator, place: string) {
  const rows = app.locator(".sk-back-header").filter({ visible: true });
  await expect(rows).toHaveCount(1);
  const back = rows.getByRole("button", { name: `Tillbaka till ${place}` });
  await expect(back).toBeVisible();
  // The view's own ⋯ stands in the same row.
  await expect(rows.locator(".sk-iconbtn")).toHaveCount(1);
  return back;
}

for (const [name, id, title] of [
  ["a matter", ids.a, MATTER],
  ["a reply", ids.b, REPLY],
] as const)
  test(`Back from ${name} opened by the card leads one step at a time to it and then out`, async ({
    page,
  }) => {
    const { app, failures } = await openCommunications(page, {
      width: 375,
      displayMode: "inline",
      result: queue,
    });
    const shot = async (step: string) => {
      await settled(app);
      if (SHOTS)
        await page.screenshot({
          path: `${SHOTS}/entry-${id === ids.a ? "matter" : "reply"}-${step}.png`,
        });
    };
    await app
      .locator(".comm-card")
      .getByRole("button", { name: new RegExp(title) })
      .click();
    await setHostContext(page, { displayMode: "fullscreen" });
    const matter = app.getByRole("heading", { level: 2, name: title });
    const reply = app.locator(".comm-pane--draft");
    const [first, second] = id === ids.a ? [matter, reply] : [reply, matter];
    await expect(first).toBeVisible();
    await backTo(app, "Kommunikation");
    await shot("entry");
    if (id === ids.a)
      await app.getByRole("button", { name: /^Svarsutkast:/ }).click();
    else await app.locator(".comm-context__matter").click();
    await expect(second).toBeVisible();
    const step = await backTo(app, id === ids.a ? "Ärendet" : "Svarsutkast");
    await shot("inside");
    await step.click();
    await expect(first).toBeVisible();
    await expect(second).toHaveCount(0);
    await (await backTo(app, "Kommunikation")).click();
    // The queue under the card's layer, once: nothing stands above it any more.
    await expect(app.locator('[data-pane="queue"]')).toBeVisible();
    await expect(
      app.locator(".sk-back-header").filter({ visible: true }),
    ).toHaveCount(0);
    expect(failures).toEqual([]);
  });
