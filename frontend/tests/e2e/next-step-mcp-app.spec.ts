import {
  expect,
  test,
  type FrameLocator,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  deliverToolResult,
  effectiveTargetSize,
  openSimulatedApp,
  readBuiltApp,
  settled,
  simulatedHostState,
  waitForAppInitialized,
  type AppLocale,
} from "./mcp-host-fixture";
import { automationReplies } from "./automations-fixtures";
import { communicationsApp, itemRead, queue } from "./communications-fixtures";
import { pausedMemoryStatus } from "./one-screen-fixtures";
import {
  domainReplies,
  entry,
  journalDay,
  opening,
  task,
} from "./sidekick-domain-fixtures";
import { homeReplies } from "./start-home-fixtures";
import {
  matterRead,
  matterStale,
  matterWithDraft,
  nextDraftBodyEn,
  nextIds,
  nextStep,
  quietWithNext,
  roundOfThree,
  roundOfThreeEn,
  startWithNext,
  taskOverdue,
  tasksOnly,
} from "./next-step-fixtures";
import { suggestionReplies } from "./suggestions-fixtures";

// "Nästa steg" on Start, on the SIMULATED host (mcp-host-fixture.ts): every tool answer is a fixture, no backend, no
// database, no network. This is not a run in a real Claude or Android host. The app opens on a Work result and the
// person goes to Start from the room strip. With NEXT_STEP_SHOTS=<dir> each test also writes its screenshots there.

type Open = {
  width: number;
  height?: number;
  theme?: "light" | "dark";
  locale?: AppLocale;
  /** False: the instance without the Communications room, as the phone has it. */
  communications?: boolean;
  replies?: Record<string, unknown>;
};

const ok = (structuredContent: unknown) => ({ structuredContent });

async function open(page: Page, options: Open) {
  const theme = options.theme ?? "light";
  const locale = options.locale ?? "sv";
  await page.clock.setFixedTime(new Date("2026-11-23T08:00:00Z"));
  await page.emulateMedia({ colorScheme: theme });
  const opened = await openSimulatedApp(page, {
    resource:
      options.communications === false
        ? readBuiltApp("sidekick", locale)
        : communicationsApp(locale),
    width: options.width,
    height: options.height ?? 844,
    hostContext: {
      locale,
      theme,
      displayMode: "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { id: 1, tool: { name: "get_work_board" } },
      platform: options.width >= 1024 ? "desktop" : "mobile",
    },
    hostCapabilities: { serverTools: {}, message: {} },
    replies: {
      ...domainReplies(),
      ...suggestionReplies,
      ...automationReplies,
      ...homeReplies,
      get_start: ok(startWithNext(nextStep(roundOfThree))),
      get_communication_item: ok(matterRead()),
      get_communications: ok(queue),
      ...options.replies,
    },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, opening.workBoard);
  await settled(opened.app);
  await goStart(opened.app, locale);
  return opened;
}

async function goStart(app: FrameLocator, locale: AppLocale) {
  const strip = app.getByRole("navigation", {
    name: locale === "sv" ? "Rum" : "Rooms",
  });
  await expect(strip).toBeVisible();
  const room = locale === "sv" ? "Start" : "Home";
  if ((await strip.locator(".sk-rooms__tabs[data-narrow]").count()) > 0) {
    await strip.locator(".sk-pick").click();
    await app.getByRole("menuitemradio", { name: room, exact: true }).click();
  } else await strip.getByRole("button", { name: room }).first().click();
  await expect(app.locator(".start-home .start-inbox-title")).toBeVisible();
  await settled(app);
}

async function shot(page: Page, name: string) {
  const out = process.env.NEXT_STEP_SHOTS;
  if (!out) return;
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
}

const block = (app: FrameLocator) => app.locator(".start-next");
/** Where the card stands in the round, as it is drawn beside the heading. */
const progress = (next: Locator) => next.locator(".start-next__progress");

/** Every control of the block is a 44 target, and nothing reaches past the frame. */
async function expectFits(scope: Locator) {
  const controls = scope.locator("button:visible");
  const count = await controls.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const size = await effectiveTargetSize(controls.nth(index));
    expect(size?.height ?? 0, `control ${index}`).toBeGreaterThanOrEqual(44);
  }
  const measures = await scope.evaluate((element) => {
    const root = element.ownerDocument.documentElement;
    const widest = Math.max(
      ...[...element.querySelectorAll("*")].map(
        (child) => child.getBoundingClientRect().right,
      ),
    );
    return {
      overflow: root.scrollWidth - root.clientWidth,
      widest,
      frame: root.clientWidth,
    };
  });
  expect(measures.overflow).toBeLessThanOrEqual(0);
  expect(measures.widest).toBeLessThanOrEqual(measures.frame);
}

/** The tools the app called that are not reads. */
async function writes(page: Page): Promise<string[]> {
  const reads = /^(get_|list_|poll_|search$)/;
  return (await simulatedHostState(page)).calls
    .map((call) => call.name)
    .filter((name) => !reads.test(name));
}

for (const [width, theme] of [
  [375, "light"],
  [375, "dark"],
  [320, "light"],
  [412, "light"],
] as const)
  test(`the first card: headline, why now, one main action (${width}, ${theme})`, async ({
    page,
  }) => {
    const { app, failures, networkRequests } = await open(page, {
      width,
      theme,
    });
    const next = block(app);
    await expect(
      next.getByRole("heading", { level: 3, name: "Nästa steg" }),
    ).toBeVisible();
    await expect(
      next.getByRole("heading", {
        level: 4,
        name: "Svara Lena om överlämningen",
      }),
    ).toBeVisible();
    await expect(progress(next)).toHaveText("1 av 3");
    await expect(
      next.getByText("Varför nu: ett utkast väntar på dig"),
    ).toBeVisible();
    await expect(
      next.getByRole("button", { name: "Läs förslaget" }),
    ).toBeVisible();
    await expect(
      next.getByRole("button", { name: "Visa nästa förslag" }),
    ).toBeVisible();
    // One card, never a list of them.
    await expect(next.locator("h4")).toHaveCount(1);
    // The rest of Start is still there under it.
    await expect(
      app.getByRole("heading", { level: 3, name: "Idag och försenat (4)" }),
    ).toBeVisible();
    await expectFits(next);
    await shot(page, `forsta-kort-${width}-${theme}-sv`);
    expect(await writes(page)).toEqual([]);
    expect(failures).toEqual([]);
    expect(networkRequests()).toBe(0);
  });

test("the first card in English (375, dark)", async ({ page }) => {
  const { app } = await open(page, {
    width: 375,
    theme: "dark",
    locale: "en",
    replies: { get_start: ok(startWithNext(nextStep(roundOfThreeEn))) },
  });
  const next = block(app);
  await expect(
    next.getByRole("heading", { level: 3, name: "Next step" }),
  ).toBeVisible();
  await expect(progress(next)).toHaveText("1 of 3");
  await expect(
    next.getByText("Why now: a draft is waiting for you"),
  ).toBeVisible();
  await expect(
    next.getByRole("button", { name: "Read the draft" }),
  ).toBeVisible();
  await expect(
    next.getByRole("button", { name: "Show the next suggestion" }),
  ).toBeVisible();
  await expectFits(next);
  await shot(page, "forsta-kort-375-dark-en");
});

for (const theme of ["light", "dark"] as const)
  test(`the card in a wide frame, beside the inbox (1440, ${theme})`, async ({
    page,
  }) => {
    const { app, failures } = await open(page, {
      width: 1440,
      height: 900,
      theme,
    });
    const next = block(app);
    await expect(
      next.getByRole("button", { name: "Läs förslaget" }),
    ).toBeVisible();
    await expectFits(next);
    await shot(page, `forsta-kort-1440-${theme}-sv`);
    await next.getByRole("button", { name: "Läs förslaget" }).click();
    await expect(next.getByText(/Jag tar över kontakten/)).toBeVisible();
    await expectFits(next);
    await shot(page, `oppnat-utkast-1440-${theme}-sv`);
    expect(failures).toEqual([]);
  });

for (const [width, theme, locale] of [
  [375, "light", "sv"],
  [375, "dark", "sv"],
  [320, "light", "sv"],
  [375, "light", "en"],
] as const)
  test(`a draft is read in place and the card stays while Start reads again (${width}, ${theme}, ${locale})`, async ({
    page,
  }) => {
    const sv = locale === "sv";
    const round = sv ? roundOfThree : roundOfThreeEn;
    const { app, failures } = await open(page, {
      width,
      theme,
      locale,
      replies: {
        get_start: {
          __sequence: [
            ok(startWithNext(nextStep(round))),
            // The next answer no longer has the matter: its card would leave, were the draft not open.
            ok(startWithNext(nextStep(round.slice(1)))),
          ],
        },
        get_communication_item: ok(
          matterRead(sv ? {} : { body: nextDraftBodyEn, subject: "Handover" }),
        ),
      },
    });
    const next = block(app);
    await next
      .getByRole("button", { name: sv ? "Läs förslaget" : "Read the draft" })
      .click();
    const draft = next.getByRole("group", {
      name: sv ? "Utkast, inte skickat" : "Draft, not sent",
    });
    await expect(draft).toBeFocused();
    await expect(
      draft.getByText(sv ? /Jag tar över kontakten/ : /take over the supplier/),
    ).toBeVisible();
    await expect(
      draft.getByText(sv ? "Till Lena Holm, e-post" : "To Lena Holm, e-post"),
    ).toBeVisible();
    await expect(
      next.getByRole("button", {
        name: sv ? "Öppna i Kommunikation" : "Open in Communications",
      }),
    ).toBeVisible();
    // No way to send, approve or skip from the open draft.
    await expect(
      next.getByRole("button", {
        name: /Visa nästa|Show the next|Hoppa över|Skip|Godkänn|Approve|Skicka|Send/,
      }),
    ).toHaveCount(0);
    await expectFits(next);
    await shot(page, `oppnat-utkast-${width}-${theme}-${locale}`);

    // Start reads again while the draft is open: the card is the same, and the change is said, not acted on.
    await app
      .getByRole("button", {
        name: sv ? "Fler val för Start" : "More actions for Home",
      })
      .click();
    await app
      .getByRole("button", { name: sv ? "Uppdatera" : "Refresh" })
      .click();
    await expect
      .poll(
        async () =>
          (await simulatedHostState(page)).calls.filter(
            (call) => call.name === "get_start",
          ).length,
      )
      .toBe(2);
    await settled(app);
    await expect(
      next.getByRole("heading", {
        level: 4,
        name: sv
          ? "Svara Lena om överlämningen"
          : "Answer Lena about the handover",
      }),
    ).toBeVisible();
    await expect(
      draft.getByText(sv ? /Jag tar över kontakten/ : /take over the supplier/),
    ).toBeVisible();
    await expect(
      draft.getByText(
        sv
          ? /Utkastet har ändrats sedan sidan lästes/
          : /The draft has changed/,
      ),
    ).toBeVisible();
    await shot(page, `oppnat-utkast-andrat-${width}-${theme}-${locale}`);

    // Closed, the round goes on with the card that is next.
    await next
      .getByRole("button", { name: sv ? "Stäng förslaget" : "Close the draft" })
      .click();
    await expect(
      next.getByRole("heading", {
        level: 4,
        name: sv ? "Boka tid hos tandläkaren" : "Book a dentist appointment",
      }),
    ).toBeVisible();
    expect(await writes(page)).toEqual([]);
    expect(failures).toEqual([]);
  });

test("skipping goes to the next card, Ångra brings it back, and the round ends without new cards", async ({
  page,
}) => {
  const { app, failures } = await open(page, { width: 375 });
  const next = block(app);
  // "Visa nästa" while another card follows, "Hoppa över" on the last card: the same button.
  const skip = next.getByRole("button", {
    name: /^(Visa nästa förslag|Hoppa över i den här omgången)$/,
  });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(
    next.getByRole("heading", { level: 4, name: "Boka tid hos tandläkaren" }),
  ).toBeVisible();
  await expect(progress(next)).toHaveText("2 av 3");
  await expect(next.getByText("Varför nu: 8 dagar försenad")).toBeVisible();
  // The focus stays on the same button of the card that came.
  await expect(skip).toBeFocused();
  await expect(
    app.getByText("Överhoppad i den här omgången, inget är ändrat"),
  ).toBeVisible();
  await shot(page, "andra-kort-kvittens-375-light-sv");
  await app.getByRole("button", { name: "Ångra" }).click();
  await expect(
    next.getByRole("heading", {
      level: 4,
      name: "Svara Lena om överlämningen",
    }),
  ).toBeVisible();

  await skip.click();
  await skip.click();
  await expect(
    next.getByRole("heading", {
      level: 4,
      name: "Välj vilken bilaga som ska med",
    }),
  ).toBeVisible();
  await expect(progress(next)).toHaveText("3 av 3");
  await expect(
    next.getByText("Varför nu: ska vara klar idag 16:00"),
  ).toBeVisible();
  await expectFits(next);
  await shot(page, "tredje-kort-375-light-sv");
  await skip.click();
  await expect(
    next.getByText("Du har gått igenom den här omgången."),
  ).toBeVisible();
  await expect(next.locator("h4")).toHaveCount(0);
  await expect(
    next.getByRole("heading", { level: 3, name: "Nästa steg" }),
  ).toBeFocused();
  await expectFits(next);
  await shot(page, "omgang-klar-375-light-sv");
  await next.getByRole("button", { name: "Ny omgång" }).click();
  await expect(
    next.getByRole("heading", {
      level: 4,
      name: "Svara Lena om överlämningen",
    }),
  ).toBeVisible();
  // The button left with the press: the focus is on the heading, not on nothing.
  await expect(
    next.getByRole("heading", { level: 3, name: "Nästa steg" }),
  ).toBeFocused();
  expect(await writes(page)).toEqual([]);
  expect(failures).toEqual([]);
});

for (const theme of ["light", "dark"] as const)
  test(`a day where nothing needs the owner says so once (375, ${theme})`, async ({
    page,
  }) => {
    const { app } = await open(page, {
      width: 375,
      theme,
      replies: { get_start: ok(quietWithNext) },
    });
    const next = block(app);
    await expect(next.getByText("Inget behöver dig just nu.")).toBeVisible();
    await expect(app.getByText("Inget som väntar på dig just nu.")).toHaveCount(
      0,
    );
    await expect(
      next.getByRole("button", { name: "Öppna Agenda" }),
    ).toBeVisible();
    await expectFits(next);
    await shot(page, `tomt-375-${theme}-sv`);
  });

test("an English quiet day (375, light)", async ({ page }) => {
  const { app } = await open(page, {
    width: 375,
    locale: "en",
    replies: { get_start: ok(quietWithNext) },
  });
  await expect(
    block(app).getByText("Nothing needs you right now."),
  ).toBeVisible();
  await shot(page, "tomt-375-light-en");
});

test("a source that could not be read is said beside the cards, and a stale draft is not offered as a reply", async ({
  page,
}) => {
  const { app } = await open(page, {
    width: 375,
    replies: {
      get_start: ok(
        startWithNext(
          nextStep([matterStale, taskOverdue], {
            status: "partial",
            skipped_sources: ["tasks"],
          }),
        ),
      ),
    },
  });
  const next = block(app);
  await expect(
    next.getByText(
      "Kunde inte läsa alla uppgifter. Förslagen kan vara ofullständiga.",
    ),
  ).toBeVisible();
  await expect(
    next.getByText(
      "Utkastet är inaktuellt: källan kan ha ändrats sedan det skrevs.",
    ),
  ).toBeVisible();
  await expect(
    next.getByText("Varför nu: uppföljningen var planerad till 20 nov"),
  ).toBeVisible();
  await expect(next.getByRole("button", { name: "Läs förslaget" })).toHaveCount(
    0,
  );
  await expect(
    next.getByRole("button", { name: "Öppna ärendet" }),
  ).toBeVisible();
  await expectFits(next);
  await shot(page, "delvis-inaktuellt-375-light-sv");
});

test("nothing could be read: the state is not the quiet one", async ({
  page,
}) => {
  const { app } = await open(page, {
    width: 375,
    replies: {
      get_start: ok(
        startWithNext(
          nextStep([], {
            status: "partial",
            skipped_sources: ["tasks", "communications"],
          }),
        ),
      ),
    },
  });
  const next = block(app);
  await expect(
    next.getByText(
      "Kunde inte läsa uppgifter och Kommunikation. Något kan vänta ändå.",
    ),
  ).toBeVisible();
  await expect(next.getByText("Inget behöver dig just nu.")).toHaveCount(0);
  await shot(page, "olast-375-light-sv");
});

test("with Tasks only, as on the phone, the card opens the Task in Work", async ({
  page,
}) => {
  const { app, failures } = await open(page, {
    width: 375,
    communications: false,
    replies: { get_start: ok(tasksOnly) },
  });
  const next = block(app);
  await expect(
    next.getByRole("heading", { level: 4, name: "Boka tid hos tandläkaren" }),
  ).toBeVisible();
  // The kind is not shown as an eyebrow : the main button names it.
  await expect(
    next.getByRole("button", { name: "Öppna uppgiften" }),
  ).toBeVisible();
  await expectFits(next);
  await shot(page, "bara-uppgifter-375-light-sv");
  await next.getByRole("button", { name: "Öppna uppgiften" }).click();
  await expect
    .poll(async () =>
      (await simulatedHostState(page)).calls.some(
        (call) => call.name === "get_task",
      ),
    )
    .toBe(true);
  expect(await writes(page)).toEqual([]);
  expect(failures).toEqual([]);
});

test("the matter of a card opens in Communications", async ({ page }) => {
  const { app } = await open(page, {
    width: 375,
    replies: {
      get_start: ok(startWithNext(nextStep([matterWithDraft]))),
    },
  });
  const next = block(app);
  // A round of one card shows no count.
  await expect(next.locator(".start-next__progress")).toHaveCount(0);
  await next.getByRole("button", { name: "Läs förslaget" }).click();
  await next.getByRole("button", { name: "Öppna i Kommunikation" }).click();
  await expect(app.locator(".sidekick-communications")).toBeVisible();
  expect(await writes(page)).toEqual([]);
});

test("in a card wide enough the actions stand in one row (820, light)", async ({
  page,
}) => {
  const { app } = await open(page, { width: 820, height: 900 });
  const next = block(app);
  const [read, skip] = await Promise.all([
    next.getByRole("button", { name: "Läs förslaget" }).boundingBox(),
    next.getByRole("button", { name: "Visa nästa förslag" }).boundingBox(),
  ]);
  if (!read || !skip) throw new Error("the card's actions are not drawn");
  expect(read.x + read.width).toBeLessThanOrEqual(skip.x);
  expect(
    Math.abs(read.y + read.height / 2 - (skip.y + skip.height / 2)),
  ).toBeLessThanOrEqual(1);
  await expectFits(next);
  await shot(page, "forsta-kort-820-light-sv");
  await next.getByRole("button", { name: "Läs förslaget" }).click();
  await expect(next.getByText(/Jag tar över kontakten/)).toBeVisible();
  await shot(page, "oppnat-utkast-820-light-sv");
});

test("a Task opened from the card leads on to its matter, and Back returns through both to the card where it was", async ({
  page,
}) => {
  // The late Task's card also carries the matter where the reply about it waits.
  const card = {
    ...taskOverdue,
    open_in: {
      work: taskOverdue.open_in.work,
      communications: {
        matter_id: nextIds.matterDraft,
        draft_id: nextIds.draft,
      },
    },
  };
  const { app, failures } = await open(page, {
    width: 375,
    replies: { get_start: ok(startWithNext(nextStep([card]))) },
  });
  const next = block(app);
  const place = () =>
    next.evaluate((element) => [
      Math.round(element.ownerDocument.scrollingElement!.scrollTop),
      Math.round(element.getBoundingClientRect().top),
    ]);
  await app
    .locator("html")
    .evaluate(() => document.scrollingElement!.scrollTo(0, 120));
  const left = await place();
  expect(left[0]).toBeGreaterThan(0);

  await next.getByRole("button", { name: "Öppna uppgiften" }).click();
  // The Task says where it came from; its deadline is its own date line's to say.
  const origin = app.locator(".sk-origin").filter({ visible: true });
  await expect(origin).toHaveText(/^Från Start\s*Öppna ärendet$/);
  await origin.getByRole("button", { name: "Öppna ärendet" }).click();
  await expect(app.locator(".sidekick-communications")).toBeVisible();

  const back = app.getByRole("button", { name: /^Tillbaka till / });
  await back.first().click();
  await expect(origin).toBeVisible();
  await back.first().click();
  await expect(next).toBeVisible();
  await expect.poll(place).toEqual(left);
  expect(await writes(page)).toEqual([]);
  expect(failures).toEqual([]);
});

test("a second matter reached through the first one's Task is the one that opens, and Back leads through them all", async ({
  page,
}) => {
  const [first, second] = ["Bekräfta tiden med Lena", "Svara om offerten"];
  const matter = (id: string, title: string, more: object = {}) =>
    ok(itemRead({ id, title, ...more }, null));
  const { app, failures } = await open(page, {
    width: 375,
    replies: {
      get_start: ok(startWithNext(nextStep([matterStale]))),
      get_communication_item: {
        __byArgument: {
          key: "item_id",
          answers: {
            [nextIds.matterFollowUp]: matter(nextIds.matterFollowUp, first, {
              task_id: task.id,
              task_title: task.title,
            }),
            [nextIds.matterDraft]: matter(nextIds.matterDraft, second),
          },
        },
      },
      get_task: ok({ task }),
      get_memory_status: ok(pausedMemoryStatus),
      get_journal_day: ok({
        ...journalDay,
        communications: {
          matters: [
            {
              id: nextIds.matterDraft,
              title: second,
              state: "open",
              deferred_on: null,
              touched_at: "2026-10-24T09:12:00Z",
              contact_name: null,
              project_title: null,
              task_title: null,
            },
          ],
          counts: { ongoing: 1, resolved: 0 },
          truncated: false,
        },
      }),
    },
  });
  const heading = (name: string) =>
    app.getByRole("heading", { name, exact: true }).filter({ visible: true });
  const press = (name: string | RegExp) =>
    app.getByRole("button", { name }).filter({ visible: true }).first().click();
  const back = () => press(/^Tillbaka till /);

  await press("Öppna ärendet");
  await expect(heading(first)).toBeVisible();
  await press(new RegExp(task.title));
  await expect(heading(task.title)).toBeVisible();
  // From the Task to a day of the Journal that names the other matter: its contact, the entry about her, the entry's
  // memory settings and, while memory is paused, the way to the Journal.
  await press(/Anna Andersson/);
  await expect(heading("Anna Andersson")).toBeVisible();
  await press(new RegExp(entry.title));
  await app.locator(".sk-back-header .sk-iconbtn:visible").last().click();
  await press("Minnesinställningar");
  await press("Öppna Dagbok");
  await press(/^Kommunikation.*öppe?n/);
  await press(new RegExp(second));

  await expect(heading(second)).toBeVisible();
  await expect(heading(first)).toHaveCount(0);
  await back();
  await expect(app.locator(".journal-matters")).toBeVisible();
  await back();
  await expect(heading("Minne och kontroll")).toBeVisible();
  await back();
  await back();
  await expect(heading("Anna Andersson")).toBeVisible();
  await back();
  await expect(heading(task.title)).toBeVisible();
  await back();
  await expect(heading(first)).toBeVisible();
  await back();
  await expect(block(app)).toBeVisible();
  expect(failures).toEqual([]);
});

// Today's pace: one row of three under the heading, at phone and desktop widths, in both languages and themes.
for (const [width, theme, locale] of [
  [320, "light", "sv"],
  [320, "dark", "en"],
  [375, "light", "sv"],
  [375, "dark", "sv"],
  [375, "light", "en"],
  [800, "light", "en"],
  [800, "dark", "sv"],
] as const)
  test(`today's pace is one row and one tap (${width}, ${theme}, ${locale})`, async ({
    page,
  }) => {
    const cards = locale === "sv" ? roundOfThree : roundOfThreeEn;
    const { app, failures } = await open(page, {
      width,
      height: 667,
      theme,
      locale,
      replies: {
        get_start: ok({
          ...startWithNext(nextStep(cards)),
          pace: "calmer",
        }),
        set_day_pace: ok({ day: "2026-11-23", pace: "extra" }),
      },
    });
    const next = block(app);
    const group = next.getByRole("group", {
      name: locale === "sv" ? "Tempo idag" : "Pace today",
    });
    await expect(group.getByRole("button")).toHaveCount(3);
    await expect(group.locator('[aria-pressed="true"]')).toHaveText(
      locale === "sv" ? "Lugnare" : "Calmer",
    );
    // One row: the three choices stand side by side.
    const tops = await group
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      );
    expect(new Set(tops).size).toBe(1);
    await expectFits(next);
    // The card's actions are still on the first screen of a phone.
    if (width === 375) {
      const skip = next.locator(".start-next__actions button").last();
      const box = await skip.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(667);
    }
    await shot(page, `tempo-${width}-${theme}-${locale}`);
    await group
      .getByRole("button", {
        name: locale === "sv" ? "Extra energi" : "Extra energy",
      })
      .click();
    await expect.poll(() => writes(page)).toEqual(["set_day_pace"]);
    expect(failures).toEqual([]);
  });
