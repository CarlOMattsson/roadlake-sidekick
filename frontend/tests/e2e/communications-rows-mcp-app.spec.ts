import { mkdirSync } from "node:fs";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import {
  counts,
  dayFrom,
  draftSummary,
  ids,
  itemRead,
  ok,
  openCommunications,
  queue,
  row,
} from "./communications-fixtures";
import { setHostContext, settled } from "./mcp-host-fixture";

// The queue's rows with everything a narrow row has to hold at once (queue-row.tsx), in the room itself: what decides
// (the time, the state, the need, the draft and the person) stands whole, and only the source and the project give
// way. Simulated host in headless Chromium, not a real Claude or Android host. ROWS_SHOTS=<dir> writes the pictures.

const SHOTS = process.env.ROWS_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const CONTACT = "Alexandra Lindqvist-Bergenstråhle";
const PROJECT = "Höstens upphandling, förstudien och genomförandet";
const long = { contact_name: CONTACT, project_title: PROJECT };
const draftOf = (item: string, more: Record<string, unknown>) =>
  draftSummary({ id: item.replace("c0", "d0"), item_id: item, ...more });
const withdrawn = {
  state: "ready_for_review",
  approval_withdrawn_at: "2026-12-01T08:30:00Z",
  approval_withdrawn_fields: ["body"],
};

/** Each case: the tab it stands in, the matter, and the parts that must stand whole, in order. */
const CASES = [
  {
    name: "overdue, review again",
    tab: "open",
    item: row({
      ...long,
      id: ids.a,
      title: "Svara om offerten till föreningen",
      attention: "needs_follow_up",
      follow_up_on: dayFrom(-12),
      draft: draftOf(ids.a, withdrawn),
    }),
    // The approval taken back is what the owner has to answer; the day stands with the person.
    sv: ["Godkänn igen: utkastet ändrades", CONTACT, /^tillbaka /],
    en: ["Approve again: the draft changed", CONTACT, /^back /],
  },
  {
    name: "overdue, with a draft to review",
    tab: "open",
    item: row({
      ...long,
      id: ids.b,
      title: "Bekräfta tid för styrelsemötet",
      follow_up_on: dayFrom(-2),
      draft: draftOf(ids.b, { state: "ready_for_review" }),
    }),
    sv: ["Följ upp · 2 dagar försenad", CONTACT],
    en: ["Follow up · 2 days overdue", CONTACT],
  },
  {
    name: "cancelled draft",
    tab: "open",
    item: row({
      ...long,
      id: ids.c,
      title: "Välj leverantör för hösten",
      draft: draftOf(ids.c, { state: "cancelled" }),
    }),
    // A discarded draft is no longer a reply: the need is what the row says.
    sv: ["Svara", CONTACT],
    en: ["Reply", CONTACT],
  },
  {
    name: "deferred",
    tab: "deferred",
    item: row({
      ...long,
      id: ids.d,
      title: "Offert på fönsterbyte i föreningslokalen",
      state: "deferred",
      deferred_until: dayFrom(9),
      draft: draftOf(ids.d, {}),
    }),
    sv: [/^Tillbaka /, "utkast", CONTACT],
    en: [/^Back /, "draft", CONTACT],
  },
  {
    name: "resolved, sent",
    tab: "resolved",
    item: row({
      ...long,
      id: ids.e,
      title: "Avtalsutkastet från juristen",
      state: "resolved",
      resolved_at: "2026-11-12T09:00:00Z",
      draft: draftOf(ids.e, { state: "sent" }),
    }),
    sv: [/^Löst /, /skickat/, CONTACT],
    en: [/^Resolved /, /sent/, CONTACT],
  },
  {
    name: "resolved, cancelled draft",
    tab: "resolved",
    item: row({
      ...long,
      id: ids.f,
      title: "Nytt schema för städdagen",
      state: "resolved",
      resolved_at: "2026-11-11T09:00:00Z",
      draft: draftOf(ids.f, { state: "cancelled" }),
    }),
    sv: [/^Löst /, CONTACT],
    en: [/^Resolved /, CONTACT],
  },
] as const;

const TABS = {
  open: { sv: /^Öppna/, en: /^Open/ },
  deferred: { sv: /^Senare/, en: /^Later/ },
  resolved: { sv: /^Löst/, en: /^Resolved/ },
} as const;
type Tab = keyof typeof TABS;

const inTab = (tab: Tab) => ({
  ...queue,
  counts: { ...counts, open_total: 3, deferred: 1, resolved: 2 },
  items: CASES.filter((one) => one.tab === tab).map((one) => one.item),
});

/** What is wrong with a row's lines as drawn: a deciding part cut, a separator that starts a line, a sideways reach. */
async function flaws(app: FrameLocator): Promise<string[]> {
  return app.locator(".comm-row").evaluateAll((rows) =>
    rows.flatMap((li) => {
      const found: string[] = [];
      // What presses has a line of its own, and may wrap but never be cut.
      const alone = li.querySelector<HTMLElement>(".comm-status-line");
      if (
        alone &&
        (alone.scrollWidth > alone.clientWidth + 1 ||
          alone.scrollHeight > alone.clientHeight + 2)
      )
        found.push(`state cut: ${alone.textContent}`);
      const line = li.querySelector<HTMLElement>(".sk-row-parts");
      if (!line) return [`no meta line: ${li.textContent}`];
      const box = line.getBoundingClientRect();
      const clips = getComputedStyle(line).overflowX !== "visible";
      for (const part of line.querySelectorAll<HTMLElement>(":scope > span")) {
        const at = part.getBoundingClientRect();
        const text = part.textContent ?? "";
        const context = part.matches(".sk-row-parts__more");
        if (
          at.right > box.right + 1 ||
          at.bottom > box.bottom + 3 ||
          (!context && part.scrollWidth > part.clientWidth + 1)
        )
          found.push(`cut: ${text}`);
        // The context may be cut, but something of it must be read.
        if (context && at.width < 40) found.push(`context gone: ${text}`);
        // The "·" hangs before its part: on a line's first part it must fall outside the line and be clipped there.
        if (Math.abs(at.left - box.left) < 1 && !clips)
          found.push(`separator first on a line: ${text}`);
      }
      const title = li.querySelector<HTMLElement>(".sk-row-primary")!;
      if (title.scrollWidth > title.clientWidth + 1)
        found.push(`title cut: ${title.textContent}`);
      if (document.documentElement.scrollWidth > window.innerWidth)
        found.push("the page scrolls sideways");
      return found;
    }),
  );
}

async function frame(page: Page, width: number, theme: "light" | "dark") {
  await page.setViewportSize({ width, height: 700 });
  await page.emulateMedia({ colorScheme: theme });
  await page.locator("iframe").evaluate((el, w) => {
    el.style.width = `${w}px`;
  }, width);
  await setHostContext(page, { theme });
}

for (const locale of ["sv", "en"] as const) {
  test(`what a row asks stands whole in every state (${locale}, 320 and 390 px, light and dark)`, async ({
    page,
  }) => {
    // Three tabs in four frames each, in one load.
    test.setTimeout(60_000);
    const { app, failures } = await openCommunications(page, {
      width: 390,
      height: 700,
      locale,
      result: inTab("open"),
      replies: {
        get_communications: {
          __byArgument: {
            key: "states",
            answers: Object.fromEntries(
              (Object.keys(TABS) as Tab[]).map((tab) => [tab, ok(inTab(tab))]),
            ),
          },
        },
        poll_communications: ok({
          counts: inTab("open").counts,
          cursor: "cursor-1",
          items: [],
          drafts: [],
          removed: [],
          resync: false,
        }),
        get_communication_item: {
          __byArgument: {
            key: "item_id",
            answers: Object.fromEntries(
              CASES.map(({ item }) => [
                item.id,
                ok(itemRead(item, item.draft)),
              ]),
            ),
          },
        },
      },
    });

    for (const tab of Object.keys(TABS) as Tab[]) {
      // At 320 the tabs give way to a picker; at 390 they stand in the head.
      await frame(page, 390, "light");
      if (tab !== "open")
        await app.getByRole("button", { name: TABS[tab][locale] }).click();
      const cases = CASES.filter((one) => one.tab === tab);
      await expect(app.locator(".comm-row")).toHaveCount(cases.length);
      for (const one of cases) {
        const line = app.locator(`li[data-item="${one.item.id}"]`);
        const parts = line.locator(
          ".comm-status-line, .sk-row-parts > span:not(.sk-row-parts__more)",
        );
        await expect(parts, one.name).toHaveText([...one[locale]]);
        // The project may be cut on screen; its whole name is still in the row's accessible name.
        await expect(
          line.locator(".sk-row-open"),
          one.name,
        ).toHaveAccessibleName(new RegExp(`${CONTACT}.*${PROJECT}`));
      }
      for (const width of [390, 320] as const)
        for (const theme of ["light", "dark"] as const) {
          await frame(page, width, theme);
          await settled(app);
          expect(await flaws(app), `${tab}, ${width} px, ${theme}`).toEqual([]);
          if (SHOTS)
            await page.screenshot({
              path: `${SHOTS}/rows-${tab}-${locale}-${width}-${theme}.png`,
            });
        }

      // The keyboard opens the row, and Back returns the focus to it.
      const last = cases[cases.length - 1]!.item;
      const open = app.locator(`li[data-item="${last.id}"] .sk-row-open`);
      await open.focus();
      await page.keyboard.press("Enter");
      await expect(
        app.getByRole("heading", { level: 2, name: last.title }),
      ).toBeVisible();
      await app
        .getByRole("button", { name: locale === "sv" ? /^Tillbaka/ : /^Back/ })
        .press("Enter");
      await expect(open, tab).toBeFocused();
    }
    expect(failures).toEqual([]);
  });
}

test("the chosen row beside its matter is marked, and says its state in words", async ({
  page,
}) => {
  const { app } = await openCommunications(page, {
    width: 760,
    height: 700,
    result: inTab("open"),
    replies: { get_communications: ok(inTab("open")) },
  });
  const chosen = app.locator(`li[data-item="${ids.a}"]`);
  await chosen.locator(".sk-row-open").focus();
  await page.keyboard.press("Enter");
  await expect(chosen).toHaveAttribute("aria-current", "true");
  await expect(app.locator('.comm-row[aria-current="true"]')).toHaveCount(1);
  await expect(chosen.locator(".sk-row-open")).toHaveAccessibleName(
    /Godkänn igen: utkastet ändrades/,
  );
  await settled(app);
  expect(await flaws(app)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/rows-chosen-760.png` });
});

test("beside a long queue a matter opens where the queue is scrolled to", async ({
  page,
}) => {
  const many = Array.from({ length: 14 }, (_, at) =>
    row({
      id: `019f1000-0000-7000-8000-00000000c1${String(at).padStart(2, "0")}`,
      title: `Ärende nummer ${at + 1}`,
      changed_at: `2026-12-01T09:${String(59 - at).padStart(2, "0")}:00Z`,
    }),
  );
  const long = {
    ...queue,
    counts: { ...counts, open_total: 14 },
    items: many,
  };
  const { app, failures } = await openCommunications(page, {
    width: 1100,
    height: 500,
    result: long,
    replies: {
      get_communications: ok(long),
      get_communication_item: {
        __byArgument: {
          key: "item_id",
          answers: Object.fromEntries(
            many.map((one) => [one.id, ok(itemRead(one, null))]),
          ),
        },
      },
    },
  });
  await app.locator(`li[data-item="${many[13]!.id}"] .sk-row-open`).click();

  await expect(
    app.getByRole("heading", { level: 2, name: "Ärende nummer 14" }),
  ).toBeInViewport();
  await expect(app.getByText("Inget utkast.")).toBeInViewport();
  expect(failures).toEqual([]);
});
