import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import {
  calmPoll,
  counts,
  draftBody,
  draftSummary,
  dayFrom,
  emptyQueue,
  ids,
  itemRead,
  ok,
  openCommunications,
  queue,
  row,
} from "./communications-fixtures";
import {
  effectiveTargetSize,
  setHostReply,
  settled,
  simulatedHostState,
} from "./mcp-host-fixture";

// The Communications room (issue #61, phase 1) on the SIMULATED host: every tool answer is a fixture, no backend, no
// database, no network. This is not a run in a real Claude host or on Android.
// COMM_SHOTS=<dir> writes the screenshots of the visual check (light and dark, 320, 375, 760 and 1200 px, sv and en).

const SHOTS = process.env.COMM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, app: FrameLocator, name: string) {
  await settled(app);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function noOverflow(app: FrameLocator) {
  const size = await app.locator("body").evaluate((body) => ({
    width: body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(size.width).toBeLessThanOrEqual(size.viewport);
}

const panes = (app: FrameLocator) =>
  app.locator("section.sidekick-communications").getAttribute("data-layout");

for (const theme of ["light", "dark"] as const) {
  for (const width of [320, 375, 760, 1200]) {
    test(`the room lays out its panes at ${width} px (${theme})`, async ({
      page,
    }) => {
      const { app, failures, networkRequests } = await openCommunications(
        page,
        { width, theme, height: 900 },
      );
      await expect(
        app.getByText("Svara om offerten till föreningen", { exact: true }),
      ).toBeVisible();
      const expected = width >= 1000 ? "three" : width >= 600 ? "two" : "one";
      await expect.poll(() => panes(app)).toBe(expected);
      await shot(page, app, `queue-${width}-${theme}`);
      await app.getByRole("button", { name: /^Svara om offerten/ }).click();
      await expect(
        app.getByRole("heading", {
          level: 2,
          name: "Svara om offerten till föreningen",
        }),
      ).toBeVisible();
      if (width < 600) {
        // One column: the matter replaces the queue, with a Back to it.
        await expect(
          app.getByRole("heading", { name: /Väntar på mig/ }),
        ).toHaveCount(0);
        await expect(
          app.getByRole("button", { name: /^Svarsutkast:/ }),
        ).toBeVisible();
        await shot(page, app, `item-${width}-${theme}`);
        await app.getByRole("button", { name: /^Svarsutkast:/ }).click();
      }
      await expect(app.getByLabel("Text", { exact: true })).toHaveValue(
        draftBody,
      );
      // The draft (design 2.5): its state is a line under the heading, the owner's choice is tertiary, and the
      // matter's Resolved stays the one primary. Discarding is in ⋯, not beside the text.
      const draft = app.locator(".comm-draft");
      await expect(draft.locator(".comm-draft__meta")).toHaveText(
        /^Utkast · Claude skrev /,
      );
      await expect(
        draft.getByRole("button", { name: "Markera som klart" }),
      ).toHaveClass(/sk-btn--quiet/);
      await expect(draft.locator(".sk-btn--primary")).toHaveCount(0);
      await expect(
        draft.getByRole("button", { name: "Kasta utkastet" }),
      ).toHaveCount(0);
      await expect(
        draft.getByRole("button", { name: "Fler val för utkastet" }),
      ).toBeVisible();
      await expect(draft.getByText("Sparat", { exact: true })).toBeVisible();
      await shot(page, app, `draft-${width}-${theme}`);
      await noOverflow(app);
      // Every control of the room is at least 44 px high; a compact button is 40 drawn with a 48 target.
      for (const compact of await app
        .locator(
          ".sidekick-communications :is(.sk-btn--compact, .sk-chip):visible",
        )
        .all()) {
        const target = await effectiveTargetSize(compact);
        expect(target!.height).toBeGreaterThanOrEqual(44);
      }
      const small = await app
        .locator(
          ".sidekick-communications :is(button:not(.sk-btn--compact, .sk-chip), select, input:not([type=checkbox]), .comm-lead)",
        )
        .evaluateAll((elements) =>
          elements
            .filter((element) => (element as HTMLElement).offsetParent !== null)
            .filter((element) => element.getBoundingClientRect().height < 43.5)
            .map((element) => element.outerHTML.slice(0, 80)),
        );
      expect(small).toEqual([]);
      expect(failures).toEqual([]);
      expect(networkRequests()).toBe(0);
    });
  }
}

// Fable's inline card (design 2.7, image 12): kicker, a headline that says where things stand, the first three matters
// waiting on the owner with person and project in the meta line, one line for the rest, and the open link.
const cardQueue = {
  ...queue,
  counts: {
    ...counts,
    open_by_responsibility: { me: 4, other: 1, shared: 0, unknown: 0 },
  },
  items: [
    row({
      id: ids.d,
      changed_at: "2026-12-01T09:40:00Z",
      title: "Påminn om underlaget till budgeten",
      attention: "needs_follow_up",
      // Two days ago, so the card says «2 dagar försenad».
      follow_up_on: dayFrom(-2),
      contact_name: "Bo Berg",
      project_title: "Budget 2027",
    }),
    row({
      title: "Svara om offerten till föreningen",
      draft: draftSummary({ state: "ready_for_review" }),
      contact_name: "Anna Andersson",
      project_title: "Höstens upphandling, förstudien och genomförandet",
    }),
    row({
      id: ids.b,
      title: "Bekräfta tid för styrelsemötet",
      contact_name: "Lena Holm",
      draft: draftSummary({ id: ids.b, item_id: ids.b }),
    }),
    row({ id: ids.c, title: "Välj leverantör för hösten" }),
  ],
};

for (const theme of ["light", "dark"] as const) {
  test(`the inline card fits one phone screen and follows Fable's design (${theme})`, async ({
    page,
  }) => {
    for (const width of [320, 375]) {
      const { app } = await openCommunications(page, {
        width,
        theme,
        displayMode: "inline",
        result: cardQueue,
      });
      const card = app.locator(".comm-card");
      await expect(card).toBeVisible();
      await expect(card.locator(".sk-eyebrow")).toContainText(
        /^Kommunikation · /,
      );
      await expect(
        card.getByRole("heading", { name: "4 väntar på dig" }),
      ).toBeVisible();
      await expect(card.locator("li")).toHaveCount(3);
      await expect(card.locator("li").nth(0)).toContainText("2 dagar försenad");
      await expect(card.locator("li").nth(1)).toContainText(
        "Svar att godkänna",
      );
      await expect(card.locator("li").nth(1)).toContainText("Anna Andersson");
      await expect(card).toContainText("1 väntar på andra");
      // The coverage sentence is for the empty card only.
      await expect(card).not.toContainText("Sidekick läser ingen");
      await expect(
        card.getByRole("button", { name: /Öppna Kommunikation/ }),
      ).toContainText("1 till");
      // What each matter asks, the person and the day stand whole: on a second line where the card is narrow, never cut.
      const cut = await card
        .locator(".sk-row-parts > span:not(.sk-row-parts__more)")
        .evaluateAll((parts) =>
          parts
            .filter((part) => {
              const line = part.parentElement!.getBoundingClientRect();
              const box = part.getBoundingClientRect();
              return (
                part.scrollWidth > part.clientWidth + 1 ||
                box.right > line.right + 1 ||
                box.bottom > line.bottom + 3
              );
            })
            .map((part) => part.textContent),
        );
      expect(cut).toEqual([]);
      const box = await card.boundingBox();
      expect(box!.height).toBeLessThanOrEqual(400);
      await shot(page, app, `card-${width}-${theme}`);
    }
    // Inline the card does not poll: only the room in the full view does.
    const { calls } = await simulatedHostState(page);
    expect(calls.filter((call) => call.name === "poll_communications")).toEqual(
      [],
    );
  });
}

test("an empty inline card says what the room covers, and nothing else", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    displayMode: "inline",
    result: emptyQueue,
  });
  const card = app.locator(".comm-card");
  await expect(
    card.getByRole("heading", { name: "Inget väntar på dig." }),
  ).toBeVisible();
  await expect(card).toContainText("Bara det du eller Claude lagt in");
  await shot(page, app, "card-375-empty-light");
});

test("the English room has the same parts", async ({ page }) => {
  const { app } = await openCommunications(page, { width: 412, locale: "en" });
  await expect(app.getByText("Waiting on me")).toBeVisible();
  await app.getByRole("button", { name: "No review made yet" }).click();
  await expect(
    app.getByText("Only what you or Claude added", { exact: false }),
  ).toBeVisible();
  await shot(page, app, "queue-412-light-en");
});

test("a first visit says what the room is and offers what to ask Claude", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    result: emptyQueue,
    replies: {
      get_communications: ok(emptyQueue),
      poll_communications: ok({ ...calmPoll(), counts: emptyQueue.counts }),
    },
  });
  await expect(
    app.getByText(
      "Här samlas det som väntar på svar, beslut eller uppföljning.",
    ),
  ).toBeVisible();
  await expect(
    app.getByRole("button", { name: /Skicka till Claude/ }),
  ).toBeVisible();
  // No tiles of zeros and no counts on the tabs: the frame is real, the numbers are not there yet.
  await expect(app.locator(".sk-tabs__count")).toHaveCount(0);
  await shot(page, app, "first-375-light");
});

test("with nothing on the owner it says so, and when the later matter comes back", async ({
  page,
}) => {
  const allDone = {
    ...emptyQueue,
    counts: { ...emptyQueue.counts, deferred: 1, resolved: 12 },
  };
  const later = {
    ...allDone,
    items: [
      row({
        id: ids.f,
        state: "deferred",
        deferred_until: dayFrom(6),
        title: "Offert på fönsterbyte",
      }),
    ],
  };
  const { app } = await openCommunications(page, {
    width: 375,
    result: allDone,
    replies: {
      get_communications: ok(later),
      poll_communications: ok({ ...calmPoll(), counts: allDone.counts }),
    },
  });
  await expect(app.getByText("Inget väntar på dig.")).toBeVisible();
  await expect(app.getByText(/1 ärende kommer tillbaka /)).toBeVisible();
  // Nothing open is not the same as all checked: the coverage line stands over it.
  await app.getByRole("button", { name: "Ingen genomgång gjord än" }).click();
  await expect(
    app.getByText("Här finns bara det du eller Claude lagt in.", {
      exact: false,
    }),
  ).toBeVisible();
  await shot(page, app, "all-done-375-light");
});

test("the poll brings Claude's change into the open room, without a new turn", async ({
  page,
}) => {
  const { app } = await openCommunications(page, { width: 1200 });
  await expect(
    app.getByText("Välj leverantör för hösten", { exact: true }),
  ).toBeVisible();
  // Claude resolves one matter and adds another; the next poll carries both.
  await setHostReply(
    page,
    "poll_communications",
    ok({
      ...calmPoll("cursor-2"),
      items: [
        row({
          id: ids.c,
          title: "Välj leverantör för hösten",
          attention: "needs_decision",
          state: "resolved",
          version: 2,
          changed_at: "2026-12-01T09:10:00Z",
        }),
        row({
          id: "019f1000-0000-7000-8000-00000000c009",
          title: "Tacka för inbjudan",
          attention: "needs_reply",
          changed_at: "2026-12-01T09:11:00Z",
        }),
      ],
      removed: [ids.e],
    }),
  );
  await expect(
    app.getByText("Tacka för inbjudan", { exact: true }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    app.getByText("Välj leverantör för hösten", { exact: true }),
  ).toHaveCount(0);
  await expect(
    app.getByText("Nytt schema för städdagen", { exact: true }),
  ).toHaveCount(0);
  const { calls } = await simulatedHostState(page);
  const polls = calls.filter((call) => call.name === "poll_communications");
  expect(polls[0]?.arguments).toEqual({ cursor: "cursor-0" });
});

const claudesText =
  "Hej! Tack för offerten. Vi återkommer senast fredag, efter styrelsens möte. Kan ni hålla priset till dess?";

/** Opens the matter's draft: beside the queue in a wide frame, through the matter on a phone. */
async function openDraft(app: FrameLocator, width: number) {
  await app.getByRole("button", { name: /^Svara om offerten/ }).click();
  if (width < 600)
    await app.getByRole("button", { name: /^Svarsutkast:/ }).click();
  const body = app.getByLabel("Text", { exact: true });
  await expect(body).toHaveValue(draftBody);
  return body;
}

for (const [width, theme] of [
  [375, "light"],
  [375, "dark"],
  [1200, "light"],
  [1200, "dark"],
] as const) {
  test(`typing is saved by itself at the draft's version, and Claude's change while typing is a conflict with both texts shown, not an overwrite (${width} px, ${theme})`, async ({
    page,
  }) => {
    const saved = draftSummary({
      version: 2,
      last_edited_by: "owner",
      digest: "2".repeat(64),
    });
    const { app } = await openCommunications(page, {
      width,
      theme,
      height: 900,
      replies: {
        save_communication_draft: ok({
          draft: saved,
          item_version: 1,
          outcome: "updated",
        }),
      },
    });
    const body = await openDraft(app, width);
    await body.fill(`${draftBody} Hälsningar`);
    await expect(app.getByText("Sparat", { exact: true })).toBeVisible({
      timeout: 5_000,
    });
    let state = await simulatedHostState(page);
    const save = state.calls.find(
      (call) => call.name === "save_communication_draft",
    );
    expect(save?.arguments).toMatchObject({
      draft_id: ids.draftA,
      expected_version: 1,
      body: `${draftBody} Hälsningar`,
    });
    // Claude rewrites the draft; the owner is typing (unsaved) when the poll says so.
    const theirs = draftSummary({
      version: 3,
      last_edited_by: "assistant",
      digest: "3".repeat(64),
      updated_at: "2026-12-01T09:14:00Z",
    });
    await setHostReply(page, "save_communication_draft", { isError: true });
    await body.pressSequentially(" Mvh", { delay: 0 });
    await setHostReply(
      page,
      "get_communication_item",
      ok({
        ...itemRead({ draft: theirs }, { ...theirs, body: claudesText }),
      }),
    );
    await setHostReply(
      page,
      "poll_communications",
      ok({
        ...calmPoll("cursor-3"),
        items: [
          row({
            draft: theirs,
            changed_at: "2026-12-01T09:20:00Z",
            contact_id: ids.contact,
          }),
        ],
        drafts: [theirs],
      }),
    );
    await expect(app.getByText("Claude har ändrat utkastet")).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      app.getByText("Inget är överskrivet. Välj vilken text som gäller."),
    ).toBeVisible();
    // The owner's text is still on screen, still editable, and named as not saved; no red save line meanwhile.
    await expect(body).toHaveValue(`${draftBody} Hälsningar Mvh`);
    await expect(body).toBeEditable();
    await expect(app.getByText("Din text · inte sparad")).toBeVisible();
    await expect(app.locator(".comm-draft [role=alert]")).toHaveCount(0);
    await expect(app.getByText("Det gick inte att spara")).toHaveCount(0);
    // Claude's text stands at once, with the difference in it: struck through removed, underlined added.
    await expect(
      app.getByText(/^Claudes text · .* · överstruket/),
    ).toBeVisible();
    await expect(app.locator("del.comm-diff__del")).toContainText("torsdag");
    await expect(app.locator("ins.comm-diff__ins").first()).toBeVisible();
    await expect(app.locator(".comm-diff")).toContainText(
      "Kan ni hålla priset till dess?",
    );
    // The old segment and tabs are gone; the two answers are equal secondaries.
    await expect(
      app.getByRole("button", { name: "Visa skillnad" }),
    ).toHaveCount(0);
    const keep = app.getByRole("button", { name: "Behåll min" });
    const take = app.getByRole("button", { name: "Ta Claudes" });
    await expect(keep).toHaveClass(/sk-btn--secondary/);
    await expect(take).toHaveClass(/sk-btn--secondary/);
    if (width < 600) {
      // In one column each answer takes the width of the draft.
      const draftWidth = await app
        .locator(".comm-draft")
        .evaluate((element) => element.getBoundingClientRect().width);
      for (const answer of [keep, take]) {
        const box = await answer.evaluate((element) =>
          element.getBoundingClientRect(),
        );
        expect(box.width).toBeGreaterThan(draftWidth - 2);
      }
    }
    await shot(page, app, `conflict-${width}-${theme}`);
    await noOverflow(app);
    await take.click();
    await expect(body).toHaveValue(claudesText);
    state = await simulatedHostState(page);
    expect(state.modelContexts.at(-1)).toContain(`open item ${ids.a} v1`);
    expect(state.modelContexts.join(" ")).not.toContain("Hälsningar");
    expect(counts.open_total).toBe(6);
  });
}

test("the draft is discarded from its ⋯, after the question it always had", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    height: 900,
    replies: {
      save_communication_draft: ok({
        draft: draftSummary({
          version: 2,
          state: "cancelled",
          closed_at: "2026-12-01T09:30:00Z",
        }),
        item_version: 1,
        outcome: "updated",
      }),
    },
  });
  await openDraft(app, 375);
  const more = app.getByRole("button", { name: "Fler val för utkastet" });
  const box = await more.evaluate((element) => element.getBoundingClientRect());
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await more.click();
  await app.getByRole("button", { name: "Kasta utkastet" }).click();
  await expect(
    app.getByText("Kasta utkastet? Det går inte att få tillbaka."),
  ).toBeVisible();
  // The question opens on its safe answer.
  await expect(
    app.getByRole("button", { name: "Behåll", exact: true }),
  ).toBeFocused();
  await shot(page, app, "discard-375-light");
  await app.getByRole("button", { name: "Kasta", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await simulatedHostState(page)).calls.find(
          (call) => call.name === "save_communication_draft",
        )?.arguments,
    )
    .toMatchObject({ draft_id: ids.draftA, state: "cancelled" });
});

test("the queue groups by whose move it is, and the first matter stands high on a phone", async ({
  page,
}) => {
  const { app } = await openCommunications(page, { width: 375, height: 812 });
  const heads = app.locator(".comm-group__head");
  await expect(heads.nth(0)).toHaveText("Väntar på mig (4)");
  await expect(heads.nth(1)).toHaveText("Väntar på andra (1)");
  await expect(heads.nth(2)).toContainText("För kännedom (1)");
  // The overdue follow-up on someone else is the owner's move, first, and only its time is red.
  const first = app.locator(".comm-list li").first();
  await expect(first).toContainText("Påminn om underlaget till budgeten");
  // What presses has a line of its own under the title, with a glyph; the person and the project stand under it.
  await expect(first.locator(".comm-status-line")).toHaveText(
    "Följ upp · 2 dagar försenad",
  );
  await expect(first.locator(".comm-status-line svg")).toHaveCount(1);
  // The meta line is parts, each its own element (`sk-row-parts`); the " · " between them is drawn by CSS.
  const parts = first.locator(".sk-row-parts > span");
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toHaveText("Bo Berg");
  await expect(parts.nth(1)).toContainText("Budget 2027");
  const second = app.locator(".comm-list li").nth(1);
  await expect(second).toContainText("Svar att godkänna");
  const draftRow = app.locator(
    `li[data-item="${ids.a}"] .sk-row-secondary.sk-row-parts`,
  );
  await expect(draftRow.locator("> span")).toHaveCount(4);
  await expect(draftRow.locator("> span").nth(0)).toHaveText("Svara");
  await expect(draftRow.locator("> span").nth(1)).toHaveText("Anna Andersson");
  await expect(draftRow.locator("> span").nth(2)).toHaveText("utkast");
  await expect(draftRow.locator("> .sk-row-parts__more")).toContainText(
    "Höstens upphandling",
  );
  // For your information is folded; no boxes, no number tiles, no filter fields at rest.
  await expect(app.getByText("Nytt schema för städdagen")).toHaveCount(0);
  await expect(app.locator(".sidekick-communications select")).toHaveCount(0);
  await expect(app.getByRole("checkbox")).toHaveCount(0);
  const top = await first.evaluate((li) => li.getBoundingClientRect().top);
  expect(top).toBeLessThan(200);
  // Every ring is a 44 target at least.
  for (const ring of await app.locator(".comm-ring").all()) {
    const target = await effectiveTargetSize(ring);
    expect(target!.width).toBeGreaterThanOrEqual(44);
    expect(target!.height).toBeGreaterThanOrEqual(44);
  }
  await app.getByRole("button", { name: /^För kännedom/ }).click();
  await expect(app.getByText("Nytt schema för städdagen")).toBeVisible();
});

test("the ring resolves a matter in place, and the receipt's Undo opens it again", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    replies: {
      save_communication_items: ok({
        ignored_nulls: [],
        items: [
          {
            outcome: "updated",
            item: row({ state: "resolved", version: 2 }),
          },
        ],
      }),
    },
  });
  await app
    .getByRole("button", {
      name: "Markera Svara om offerten till föreningen som löst",
    })
    .click();
  const resolved = app.locator(`li[data-item="${ids.a}"]`);
  await expect(resolved).toHaveAttribute("data-undo", "on");
  await expect(resolved.locator(".sk-row-secondary")).toHaveText("Löst");
  const bar = app.locator(".sk-receipt");
  await expect(bar).toContainText("Löst: Svara om offerten till föreningen");
  await shot(page, app, "ring-375-light");
  let state = await simulatedHostState(page);
  expect(
    state.calls.find((call) => call.name === "save_communication_items")
      ?.arguments.items,
  ).toEqual([
    { item_id: ids.a, expected_version: 1, changes: { state: "resolved" } },
  ]);
  await setHostReply(
    page,
    "save_communication_items",
    ok({
      ignored_nulls: [],
      items: [{ outcome: "updated", item: row({ version: 3 }) }],
    }),
  );
  await bar.getByRole("button", { name: "Ångra" }).click();
  await expect(resolved).not.toHaveAttribute("data-undo", "on");
  await expect(resolved.locator(".sk-row-secondary")).toContainText("Svara");
  state = await simulatedHostState(page);
  expect(
    state.calls
      .filter((call) => call.name === "save_communication_items")
      .at(-1)?.arguments.items,
  ).toEqual([
    { item_id: ids.a, expected_version: 2, changes: { state: "open" } },
  ]);
});

test("choosing several is a mode, and one press resolves at most three", async ({
  page,
}) => {
  const resolved = (id: string, title: string) => ({
    outcome: "updated",
    item: row({ id, title, state: "resolved", version: 2 }),
  });
  const { app } = await openCommunications(page, {
    width: 375,
    replies: {
      save_communication_items: ok({
        ignored_nulls: [],
        items: [
          resolved(ids.d, "Påminn om underlaget till budgeten"),
          resolved(ids.b, "Bekräfta tid för styrelsemötet"),
          resolved(ids.c, "Välj leverantör för hösten"),
        ],
      }),
    },
  });
  await app.getByRole("button", { name: "Fler val" }).click();
  await app.getByRole("button", { name: "Välj flera" }).click();
  await expect(app.getByRole("button", { name: "Klar" })).toBeFocused();
  for (const title of [
    "Påminn om underlaget till budgeten",
    "Bekräfta tid för styrelsemötet",
    "Välj leverantör för hösten",
    "Avtalsutkastet från juristen",
  ])
    await app.getByRole("checkbox", { name: title }).check();
  await expect(app.getByText("4 valda")).toBeVisible();
  await expect(
    app.getByText("1 till efter de här, högst 3 åt gången"),
  ).toBeVisible();
  await shot(page, app, "choose-375-light");
  await app.getByRole("button", { name: "Lös 3" }).click();
  await expect(app.locator(".sk-receipt")).toContainText("3 ärenden lösta");
  const { calls } = await simulatedHostState(page);
  const bulk = calls.find((call) => call.name === "save_communication_items");
  // The first three in the order shown: the overdue follow-up, the draft to review, then the newest change.
  expect(bulk?.arguments.items).toEqual([
    { item_id: ids.d, expected_version: 1, changes: { state: "resolved" } },
    { item_id: ids.b, expected_version: 1, changes: { state: "resolved" } },
    { item_id: ids.c, expected_version: 1, changes: { state: "resolved" } },
  ]);
  // The fourth stays chosen for the next press.
  await expect(app.getByText("1 vald", { exact: true })).toBeVisible();
  await expect(app.getByRole("button", { name: "Lös 1" })).toBeVisible();
  await app.getByRole("button", { name: "Klar" }).click();
  await expect(app.getByRole("checkbox")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`the room passes axe with a matter and its draft open (${theme})`, async ({
    page,
  }) => {
    const { app, failures } = await openCommunications(page, {
      width: 1200,
      theme,
    });
    await app.getByRole("button", { name: /^Svara om offerten/ }).click();
    await expect(app.getByLabel("Text", { exact: true })).toHaveValue(
      draftBody,
    );
    await settled(app);
    // The simulated host paints no page behind the transparent app; paint the host's surface, as the axe spec does.
    await app.locator("html").evaluate((root, dark) => {
      root.style.backgroundColor = dark ? "#1c1c1e" : "#ffffff";
    }, theme === "dark");
    const results = await new AxeBuilder({ page })
      .include("iframe")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      results.violations.map((violation) => ({
        rule: violation.id,
        targets: violation.nodes.map((node) => node.target.join(" ")),
      })),
    ).toEqual([]);
    expect(failures).toEqual([]);
  });
}

// ---- The matter (design 2026-12-01 §2.3, §2.4, M4b/M5/M7) ----

/** The matter as save_communication_items answers it, at the next version. */
const savedMatter = (changes: Record<string, unknown>) =>
  ok({
    items: [
      {
        item: row({
          draft: draftSummary(),
          contact_id: ids.contact,
          contact_name: "Anna Andersson",
          project_id: ids.project,
          project_title: "Höstens upphandling",
          version: 2,
          ...changes,
        }),
        outcome: "updated",
      },
    ],
  });

for (const theme of ["light", "dark"] as const) {
  for (const width of [320, 375]) {
    test(`the matter reads like a letter, decides like a card and fits one phone screen (${width} px, ${theme})`, async ({
      page,
    }) => {
      const { app, failures, networkRequests } = await openCommunications(
        page,
        { width, theme, height: 812 },
      );
      await app.getByRole("button", { name: /^Svara om offerten/ }).click();
      const item = app.locator(".comm-item");
      await expect(item.locator(".comm-answers")).toBeVisible();
      // Who and what as rows that open the record; no Change and no × on them.
      const links = item.locator(".comm-links > li");
      await expect(links).toHaveCount(2);
      await expect(links.first()).toContainText("Anna Andersson");
      await expect(links.nth(1)).toContainText("Höstens upphandling");
      await expect(
        item.getByRole("button", { name: /^Byt|^Ta bort/ }),
      ).toHaveCount(0);
      // What it asks stands under the title, in the words of its row; how it is sorted is folded.
      await expect(item.locator(".comm-item__meta")).toHaveText("Svarautkast");
      await expect(item.locator(".comm-chips")).toHaveCount(0);
      await expect(
        item.locator("select, input[type=date], textarea"),
      ).toHaveCount(0);
      // One Back row, one primary button, and one date: the day it comes back.
      await expect(app.getByRole("button", { name: /^Tillbaka/ })).toHaveCount(
        1,
      );
      await expect(item.locator(".sk-btn--primary")).toHaveText("Löst");
      for (const name of ["Väntar på andra", "Senare", "Gör en uppgift"])
        await expect(item.getByRole("button", { name })).toBeVisible();
      await expect(item.getByRole("button", { name: "Följ upp" })).toHaveCount(
        0,
      );
      // How it is sorted: chips instead of selects and a date field.
      const fold = item.getByRole("button", {
        name: "Sortering och kopplingar",
      });
      await fold.click();
      await expect(
        item.getByRole("button", {
          name: "Ändra vad det behöver: Behöver svar",
        }),
      ).toBeVisible();
      await expect(
        item.getByRole("button", { name: "Ändra vem som agerar: På mig" }),
      ).toBeVisible();
      for (const chip of await item.locator(".comm-chips > .sk-chip").all()) {
        const box = await chip.boundingBox();
        expect(box!.height).toBe(40);
        expect(
          (await effectiveTargetSize(chip))!.height,
        ).toBeGreaterThanOrEqual(44);
      }
      await fold.click();
      // The whole matter, from its Back to the answers, on one phone screen (the design's 573 at 375).
      const height = await item.evaluate((element) => {
        const answers = element.querySelector(".comm-answers")!;
        return (
          answers.getBoundingClientRect().bottom -
          element.getBoundingClientRect().top
        );
      });
      expect(height).toBeLessThanOrEqual(660);
      await noOverflow(app);
      await shot(page, app, `matter-${width}-${theme}`);

      // ⋯: Edit, Link …, a Remove per link, the trash in red, Memory and control last.
      await item.getByRole("button", { name: "Fler val för ärendet" }).click();
      const menu = app.locator(".sk-menu-panel, .sk-menu-popover");
      await expect(menu.locator("button")).toHaveText([
        "Redigera",
        "Koppla …",
        "Ta bort kopplingen till Anna Andersson",
        "Ta bort kopplingen till Höstens upphandling",
        "Flytta till papperskorgen",
        "Minne och kontroll",
      ]);
      await expect(
        menu.getByRole("button", { name: "Flytta till papperskorgen" }),
      ).toHaveClass(/sk-menu-item--danger/);
      await shot(page, app, `matter-menu-${width}-${theme}`);

      // Koppla: the shared sheet, Kontakt | Projekt | Uppgift, and under Uppgift the matter made a Task.
      await menu.getByRole("button", { name: "Koppla …" }).click();
      const sheet = app.locator(".sk-search-sheet");
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: "Uppgift" }).click();
      await expect(
        sheet.getByRole("button", {
          name: /^Ny uppgift: ”Svara om offerten till föreningen”/,
        }),
      ).toBeVisible();
      await noOverflow(app);
      await shot(page, app, `link-sheet-${width}-${theme}`);
      await app.getByRole("button", { name: "Stäng sökningen" }).click();
      await expect(sheet).toHaveCount(0);
      expect(failures).toEqual([]);
      expect(networkRequests()).toBe(0);
    });
  }
}

test("Löst and Senare write at the matter's version and are confirmed with Ångra", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    height: 812,
    replies: { save_communication_items: savedMatter({ state: "resolved" }) },
  });
  await app.getByRole("button", { name: /^Svara om offerten/ }).click();
  await app.getByRole("button", { name: "Löst", exact: true }).click();
  await expect(
    app.locator(".sk-receipt-slot").getByText("Löst", { exact: true }),
  ).toBeVisible();
  await expect(
    app.locator(".sk-receipt-slot").getByRole("button", { name: "Ångra" }),
  ).toBeVisible();
  const { calls } = await simulatedHostState(page);
  const save = calls.find((call) => call.name === "save_communication_items");
  expect(save?.arguments).toMatchObject({
    items: [
      { item_id: ids.a, expected_version: 1, changes: { state: "resolved" } },
    ],
  });
  // Resolved: the answer is Öppna igen.
  await expect(
    app.locator(".comm-answers").getByRole("button", { name: "Öppna igen" }),
  ).toBeVisible();
});

test("the matter goes to the trash from its ⋯ and Ångra takes it back", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    height: 812,
    replies: {
      move_to_trash: ok({
        kind: "communication_item",
        record_id: ids.a,
        label: "Svara om offerten till föreningen",
        version: 3,
        trashed_at: "2026-12-01T09:40:00Z",
      }),
      restore_from_trash: ok({
        kind: "communication_item",
        record_id: ids.a,
        label: "Svara om offerten till föreningen",
        version: 4,
        trashed_at: null,
      }),
    },
  });
  await app.getByRole("button", { name: /^Svara om offerten/ }).click();
  await app.getByRole("button", { name: "Fler val för ärendet" }).click();
  await app.getByRole("button", { name: "Flytta till papperskorgen" }).click();
  await expect(app.getByText("Ärendet ligger i papperskorgen")).toBeVisible();
  await shot(page, app, "matter-trashed-375-light");
  let state = await simulatedHostState(page);
  expect(
    state.calls.find((call) => call.name === "move_to_trash")?.arguments,
  ).toMatchObject({ kind: "communication_item", record_id: ids.a, version: 1 });
  await app.getByRole("button", { name: "Ångra" }).click();
  await expect(
    app.getByRole("heading", { level: 2, name: /^Svara om offerten/ }),
  ).toBeVisible();
  state = await simulatedHostState(page);
  expect(
    state.calls.find((call) => call.name === "restore_from_trash")?.arguments,
  ).toMatchObject({ kind: "communication_item", record_id: ids.a, version: 3 });
});

test("Gör en uppgift makes a Task of the matter in Work and links it here, with one press", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 375,
    height: 812,
    replies: {
      create_task: ok({
        task: { id: ids.task, title: "Svara om offerten till föreningen" },
      }),
      save_communication_items: savedMatter({
        task_id: ids.task,
        task_title: "Svara om offerten till föreningen",
      }),
    },
  });
  await app.getByRole("button", { name: /^Svara om offerten/ }).click();
  await app.getByRole("button", { name: "Gör en uppgift" }).click();
  await expect(app.locator(".comm-links > li")).toHaveCount(3);
  const { calls } = await simulatedHostState(page);
  expect(
    calls.find((call) => call.name === "create_task")?.arguments,
  ).toMatchObject({
    title: "Svara om offerten till föreningen",
    project_id: ids.project,
    contact_ids: [ids.contact],
  });
  expect(
    calls.find((call) => call.name === "save_communication_items")?.arguments,
  ).toMatchObject({
    items: [
      { item_id: ids.a, expected_version: 1, changes: { task_id: ids.task } },
    ],
  });
  await expect(
    app.locator(".sk-receipt-slot").getByText(/^Uppgift skapad: /),
  ).toBeVisible();
});
