import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import { fullStart } from "./start-home-fixtures";
import {
  cards,
  emptyLists,
  itemResult,
  libraryIds,
  libraryReplies,
  lists,
  ok,
  openLibrary,
  page as wikiPage,
  proposal,
  review,
  rows,
  search,
} from "./library-fixtures";
import {
  effectiveTargetSize,
  settled,
  simulatedHostState,
} from "./mcp-host-fixture";

// The Library room and the review on the SIMULATED host: every tool answer is a fixture, no backend, no database, no
// network. This is not a run in a real Claude host or on Android.
// LIBRARY_SHOTS=<dir> writes the screenshots of the visual check (light and dark, 320 to 1200 px, sv and en).

const SHOTS = process.env.LIBRARY_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// The axe runs and the measured targets of a whole view take their time in six workers.
test.describe.configure({ timeout: 60_000 });

/** The tallest an inline card may be on a phone (the design's height limit). */
const CARD_MAX = 450;

async function shot(page: Page, app: FrameLocator, name: string) {
  await settled(app);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function calls(page: Page, tool: string) {
  const state = await simulatedHostState(page);
  return state.calls.filter((call) => call.name === tool);
}

async function sound(page: Page, app: FrameLocator) {
  const size = await app.locator("body").evaluate((body) => ({
    width: body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(size.width).toBeLessThanOrEqual(size.viewport);
  for (const control of await app
    .locator(
      ":is(.sidekick-library, .sidekick-start) :is(button, [role=switch], a.sk-btn):visible",
    )
    .all()) {
    // A link between the words of a text has the size of its words (WCAG 2.5.8, inline).
    if (await control.evaluate((node) => node.closest(".lib-md") !== null))
      continue;
    const target = await effectiveTargetSize(control);
    expect(target!.height, await control.innerText()).toBeGreaterThanOrEqual(
      43.5,
    );
  }
  const axe = await new AxeBuilder({ page })
    .include("iframe")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axe.violations.map((one) => `${one.id}: ${one.nodes[0]?.html}`),
  ).toEqual([]);
}

for (const theme of ["light", "dark"] as const)
  for (const width of [320, 390, 1200])
    test(`the lists and a source at ${width} px (${theme})`, async ({
      page,
    }) => {
      const { app, failures, networkRequests } = await openLibrary(page, {
        width,
        theme,
      });
      await expect(
        app.getByRole("heading", { name: "Läs härnäst (2)" }),
      ).toBeVisible();
      await expect(
        app.getByRole("heading", { name: "Övrigt att läsa (2)" }),
      ).toBeVisible();
      await expect(
        app.getByRole("heading", { name: "Väntar på bearbetning (2)" }),
      ).toBeVisible();
      await shot(page, app, `home-${width}-${theme}`);
      await sound(page, app);

      await app.getByRole("button", { name: /^Varför sömnen/ }).click();
      await expect(
        app.getByRole("heading", { level: 2, name: rows.sleep.title }),
      ).toBeVisible();
      await expect(app.getByText("Sömnen sorterar")).toBeVisible();
      await shot(page, app, `item-${width}-${theme}`);
      await sound(page, app);
      expect(failures).toEqual([]);
      expect(networkRequests()).toBe(0);
    });

test("a hostile text is drawn as text: no script, no image, no javascript: link", async ({
  page,
}) => {
  const { app } = await openLibrary(page, {
    width: 390,
    tool: "get_library_item",
    result: itemResult(rows.sleep),
  });
  const text = app.locator(".lib-md");
  await expect(text).toContainText("<script>alert(1)</script> är bara text");
  await expect(text).toContainText("den här länken");
  await expect(text.locator("script, img, iframe, style")).toHaveCount(0);
  const addresses = await text
    .locator("a")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(addresses.every((href) => href?.startsWith("https://"))).toBe(true);
  await text.getByRole("link", { name: "en översikt" }).click();
  await expect
    .poll(async () => (await simulatedHostState(page)).openLinks)
    .toContain("https://example.com/oversikt");
});

test("one tap sets the reading step; memorised is a line and never a button", async ({
  page,
}) => {
  const { app } = await openLibrary(page, {
    width: 390,
    tool: "get_library_item",
    result: itemResult(rows.sleep),
  });
  const steps = app.getByRole("group", { name: "Lässtatus" });
  // Exact: "Oläst" holds "Läst".
  await steps.getByRole("button", { name: "Läst", exact: true }).click();
  await expect(
    steps.getByRole("button", { name: "Läst", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const [call] = await calls(page, "update_library_item");
  expect(call!.arguments).toMatchObject({
    item_id: libraryIds.sleep,
    expected_version: 1,
    changes: { reading_state: "read" },
  });
  // A source that is read is not read next.
  await expect(app.getByRole("switch", { name: "Läs härnäst" })).toHaveCount(0);
  await expect(app.getByRole("button", { name: /Memorerad/ })).toHaveCount(0);
});

test("a memorised source with its cards, and one that waits for Claude", async ({
  page,
}) => {
  const { app } = await openLibrary(page, {
    width: 390,
    tool: "get_library_item",
    result: itemResult(rows.note),
  });
  await expect(app.getByText("Alla 4 kort från källan sitter.")).toBeVisible();
  const cardsHeading = app.getByRole("heading", { name: /^Faktakort/ });
  await cardsHeading.scrollIntoViewIfNeeded();
  await app
    .getByRole("button", { name: "Ta bort kortet: När befästs fakta" })
    .click();
  await expect(app.getByText("Ta bort kortet och dess schema?")).toBeVisible();
  await shot(page, app, "item-facts-390-light");
  expect(await calls(page, "trash_review_fact")).toHaveLength(0);
  await app
    .getByRole("button", { name: "Ta bort", exact: true })
    .first()
    .click();
  await expect(app.getByText("Kortet är borttaget")).toBeVisible();
  expect(await calls(page, "trash_review_fact")).toHaveLength(1);
});

test("a saved link Claude has not read has no text yet", async ({ page }) => {
  const { app } = await openLibrary(page, {
    width: 390,
    tool: "get_library_item",
    result: itemResult(rows.captured),
  });
  await expect(app.getByText("Inte bearbetad än")).toBeVisible();
  await expect(app.locator(".lib-md")).toHaveCount(0);
  await app.getByRole("button", { name: "Be Claude bearbeta" }).click();
  await expect(app.getByText("Skickat till Claude")).toBeVisible();
  await shot(page, app, "item-unprocessed-390-light");
});

test("the topics, a wiki page and its links", async ({ page }) => {
  const { app } = await openLibrary(page, { width: 390, theme: "dark" });
  await app.getByRole("button", { name: "Ämnen", exact: true }).click();
  await shot(page, app, "topics-390-dark");
  await app.getByRole("button", { name: /^Inlärning/ }).click();
  await expect(
    app.getByText("Skriven av Claude från dina källor · version 3 · 8 dec"),
  ).toBeVisible();
  const text = app.locator(".lib-md");
  await expect(
    text.getByRole("button", { name: "Värmepumpar i äldre hus" }),
  ).toBeVisible();
  // No page has this title: the words stand as text.
  await expect(text).toContainText("Se utspridd repetition för");
  await expect(
    text.getByRole("button", { name: "utspridd repetition" }),
  ).toHaveCount(0);
  await shot(page, app, "page-390-dark");
  await sound(page, app);
});

test("a topic narrows the lists, and + saves what was pasted", async ({
  page,
}) => {
  const { app } = await openLibrary(page, { width: 390 });
  await app
    .getByRole("group", { name: "Filtrera på ämne" })
    .getByRole("button", { name: "Värmepumpar i äldre hus" })
    .click();
  await expect
    .poll(async () =>
      (await calls(page, "list_library")).some(
        (call) => call.arguments?.topic_id === libraryIds.topicHome,
      ),
    )
    .toBe(true);
  await app.getByRole("button", { name: "Rensa ämnesfiltret" }).click();
  await app.getByRole("button", { name: "Spara en länk eller text" }).click();
  const field = app.getByRole("textbox", { name: "Spara en länk eller text" });
  await expect(field).toBeFocused();
  await field.fill("https://nyheter.example.com/2026/12/elpriser-i-vinter");
  await shot(page, app, "capture-390-light");
  await field.press("Enter");
  await expect(app.getByText("Sparad i biblioteket")).toBeVisible();
  const [call] = await calls(page, "capture_to_library");
  expect(call!.arguments).toMatchObject({
    url: "https://nyheter.example.com/2026/12/elpriser-i-vinter",
  });
  await shot(page, app, "captured-390-light");
});

test("search lies at the window's foot and opens a hit", async ({ page }) => {
  const { app } = await openLibrary(page, { width: 390 });
  await app.getByRole("button", { name: "Sök i biblioteket" }).click();
  await app.getByRole("searchbox").fill("sömn");
  await expect(
    app.locator(".sk-search-sheet").getByRole("button", {
      name: /^Anteckningar från/,
    }),
  ).toBeVisible();
  await expect(
    app
      .getByRole("group", { name: "Ämnen", exact: true })
      .getByText(/^Det som hjälper Att ta fram/),
  ).toBeVisible();
  await shot(page, app, "search-390-light");
  await sound(page, app);
});

test("the parts keep names of their own when a card opens the full view", async ({
  page,
}) => {
  const { app } = await openLibrary(page, {
    width: 390,
    displayMode: "inline",
    tool: "get_library_page",
    result: wikiPage,
  });
  await app.getByRole("button", { name: "Öppna sidan" }).click();
  await expect(app.getByRole("region", { name: /^Källor/ })).toBeVisible();
  const repeated = await app.locator("body").evaluate(() => {
    const ids = [...document.querySelectorAll("[id]")].map((node) => node.id);
    return ids.filter((id, at) => ids.indexOf(id) !== at);
  });
  expect(repeated).toEqual([]);
});

test("at 200 % text the reading steps and the rows' lines are whole", async ({
  page,
}) => {
  const { app } = await openLibrary(page, { width: 195 });
  await expect(app.getByText("Inklistrad text · sparad")).toBeVisible();
  const cut = (selector: string) =>
    app
      .locator(selector)
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent),
      );
  expect(await cut(".sk-row-secondary")).toEqual([]);
  await app.getByRole("button", { name: /^Varför sömnen/ }).click();
  const steps = app.getByRole("group", { name: "Lässtatus" });
  await expect(steps).toBeVisible();
  const widths = await steps
    .getByRole("button")
    .evaluateAll((nodes) =>
      nodes.map((node) => Math.round(node.getBoundingClientRect().width)),
    );
  expect(new Set(widths).size).toBe(1);
  // A button's touch target reaches past its box, so its words are measured, not its scroll width.
  const spilled = await app.locator(".sk-btn").evaluateAll((nodes) =>
    nodes
      .filter((node) => {
        const words = document.createRange();
        words.selectNodeContents(node);
        const box = node.getBoundingClientRect();
        return (
          words.getBoundingClientRect().right > box.right ||
          box.right > window.innerWidth
        );
      })
      .map((node) => node.textContent),
  );
  expect(spilled).toEqual([]);
});

test("an empty library says how it is filled, in both languages", async ({
  page,
}) => {
  for (const locale of ["sv", "en"] as const) {
    const { app } = await openLibrary(page, {
      width: 390,
      locale,
      result: emptyLists.unread,
      replies: libraryReplies(emptyLists),
    });
    await expect(
      app.getByText(locale === "sv" ? "Från Obsidian" : "From Obsidian"),
    ).toBeVisible();
    await shot(page, app, `empty-390-${locale}`);
    await sound(page, app);
  }
});

test("a library that is off offers to turn it on", async ({ page }) => {
  const off = {
    isError: true,
    structuredContent: { code: "library_off", message: "off" },
  };
  const { app } = await openLibrary(page, {
    width: 390,
    replies: { list_library: off },
  });
  await app.getByRole("button", { name: "Slå på biblioteket" }).click();
  // The call goes through the host after the click has returned.
  await expect
    .poll(() => calls(page, "update_library_settings"))
    .toHaveLength(1);
  await shot(page, app, "off-390-light");
});

for (const width of [320, 390])
  test(`the inline cards fit a phone at ${width} px`, async ({ page }) => {
    const card = async (
      name: string,
      tool: string,
      result: unknown,
      options: { theme?: "light" | "dark"; locale?: "sv" | "en" } = {},
    ) => {
      const { app } = await openLibrary(page, {
        width,
        height: 560,
        displayMode: "inline",
        tool,
        result,
        ...options,
      });
      const box = app.locator(".sk-card").first();
      await expect(box).toBeVisible();
      await shot(page, app, `card-${name}-${width}`);
      await sound(page, app);
      const size = await box.boundingBox();
      expect(size!.height, name).toBeLessThanOrEqual(CARD_MAX);
      return app;
    };
    const saved = await card("saved", "save_to_library", {
      ...itemResult({ ...rows.sleep, read_next: false }),
      already_saved: false,
    });
    await saved.getByRole("button", { name: "Läs härnäst" }).click();
    // The call goes through the host after the click has returned.
    await expect.poll(() => calls(page, "update_library_item")).toHaveLength(1);
    const [call] = await calls(page, "update_library_item");
    expect(call!.arguments).toMatchObject({ changes: { read_next: true } });
    await card("hits", "search_library", {
      ...search,
      items: [rows.sleep, rows.memory, rows.heat, rows.note],
      total: 8,
    });
    await card("list-en", "list_library", lists.unread, {
      theme: "dark",
      locale: "en",
    });
    await card("page", "get_library_page", wikiPage, { theme: "dark" });
    await card("review", "get_review", review.first);
    const facts = await card("facts", "propose_review_facts", proposal);
    await facts.getByRole("button", { name: /^Vad gör drömsömnen/ }).click();
    await shot(page, facts, `card-facts-chosen-${width}`);
    await facts.getByRole("button", { name: "Skapa 2 kort" }).click();
    await expect(facts.getByText("4–6 av 7")).toBeVisible();
    const [choice] = await calls(page, "decide_review_facts");
    expect(choice!.arguments).toMatchObject({
      proposal_id: libraryIds.proposal,
      accepted_ids: proposal.facts.slice(0, 2).map((fact) => fact.id),
      rejected_ids: [proposal.facts[2]!.id],
    });
    await facts.getByRole("button", { name: "Inga av dem" }).click();
    await facts.getByRole("button", { name: "Skapa 1 kort" }).click();
    await expect(facts.getByText("3 kort skapade")).toBeVisible();
    await shot(page, facts, `card-facts-done-${width}`);
  });

for (const theme of ["light", "dark"] as const)
  test(`the day's review from Start to its end, by keys (${theme})`, async ({
    page,
  }) => {
    const { app } = await openLibrary(page, {
      width: 390,
      theme,
      tool: "get_start",
      result: { ...fullStart, review: { due: 2, done_today: 0 } },
      replies: {
        get_start: ok({ ...fullStart, review: { due: 2, done_today: 0 } }),
      },
    });
    const line = app.getByRole("button", { name: /^Repetition/ });
    await expect(line).toContainText("2 kort idag");
    // Only the count: no card's text on the home view.
    await expect(app.getByText(cards.fact.front.text)).toHaveCount(0);
    await line.scrollIntoViewIfNeeded();
    await shot(page, app, `start-390-${theme}`);
    await line.click();
    await expect(app.getByText("2 kvar")).toBeVisible();
    await expect(app.getByText(cards.fact.front.text)).toBeVisible();
    await shot(page, app, `review-front-390-${theme}`);
    await sound(page, app);
    await page.keyboard.press("Space");
    await expect(app.getByText("Under djupsömnen.")).toBeVisible();
    await shot(page, app, `review-back-390-${theme}`);
    await page.keyboard.press("2");
    await expect(
      app.getByRole("img", { name: "Foto av en kontakt" }),
    ).toBeVisible();
    await expect(app.getByText("1 kvar")).toBeVisible();
    await shot(page, app, `review-photo-390-${theme}`);
    await page.keyboard.press("Enter");
    await page.keyboard.press("1");
    await expect(app.getByText("Klart för idag")).toBeVisible();
    await expect(app.getByText("2 kort, 1 kunde du.")).toBeVisible();
    await shot(page, app, `review-done-390-${theme}`);
    const answers = await calls(page, "answer_review");
    expect(answers.map((call) => call.arguments?.grade)).toEqual([
      "good",
      "again",
    ]);
  });

for (const locale of ["sv", "en"] as const)
  test(`a slip on the card before is changed with one press (${locale})`, async ({
    page,
  }) => {
    const last_answer = {
      answer_id: cards.contact.card_id,
      card_id: cards.fact.card_id,
    };
    const words =
      locale === "sv"
        ? ["Visa svaret", "Kunde", "Ändra till Igen", "Förra svaret: Igen"]
        : [
            "Show the answer",
            "Got it",
            "Change to Again",
            "Last answer: Again",
          ];
    const { app } = await openLibrary(page, {
      width: 390,
      locale,
      tool: "get_review",
      result: review.first,
      replies: { answer_review: ok({ ...review.second, last_answer }) },
    });
    await app.getByRole("button", { name: words[0] }).click();
    await app.getByRole("button", { name: words[1], exact: true }).click();
    await expect(app.getByRole("img")).toBeVisible();
    await shot(page, app, `review-change-390-${locale}`);
    await sound(page, app);
    await app.getByRole("button", { name: words[2] }).click();
    await expect(app.getByText(words[3]!)).toBeVisible();
    const [, change] = await calls(page, "answer_review");
    expect(change!.arguments).toMatchObject({
      card_id: cards.fact.card_id,
      grade: "again",
      corrects: last_answer.answer_id,
    });
  });

test("an answer that fails keeps its card and its key", async ({ page }) => {
  const { app } = await openLibrary(page, {
    width: 390,
    tool: "get_review",
    result: review.first,
    replies: {
      answer_review: { __sequence: [{ isError: true }, ok(review.done)] },
    },
  });
  await app.getByRole("button", { name: "Visa svaret" }).click();
  await app.getByRole("button", { name: "Kunde" }).click();
  await expect(
    app.getByText("Svaret sparades inte. Försök igen."),
  ).toBeVisible();
  // The answer may have arrived: another grade would be a second answer, so the grades are held.
  await app
    .getByRole("button", { name: "Igen", exact: true })
    .click({ force: true });
  expect(await calls(page, "answer_review")).toHaveLength(1);
  await app.getByRole("button", { name: "Försök igen" }).click();
  await expect(app.getByText("Klart för idag")).toBeVisible();
  const [first, second] = await calls(page, "answer_review");
  expect(second!.arguments?.idempotency_key).toBe(
    first!.arguments?.idempotency_key,
  );
});
