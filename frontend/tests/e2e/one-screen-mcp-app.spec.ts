import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { FrameLocator, Page } from "@playwright/test";
import { cutBesideApprove } from "./cut-text";
import {
  automationReplies,
  evening,
  invoices,
  morning,
} from "./automations-fixtures";
import { longestProposal, longProposal, proposal } from "./library-fixtures";
import {
  details as suggestionDetails,
  inboxPage,
  sid,
  longGroupPage,
  suggestionReplies,
} from "./suggestions-fixtures";
import {
  FIXTURE_NOW,
  TRASH_NOW,
  bigActivity,
  bigAgenda,
  bigBoard,
  bigChanges,
  bigConnections,
  bigContactContext,
  bigContactList,
  bigHierarchy,
  bigJournalDay,
  bigJournalPending,
  bigShoppingBatch,
  bigShoppingDetail,
  bigTrash,
  bigWorkChanges,
  contactRecord,
  controlReplies,
  fullTask,
  journalReplies,
  memoryStatus,
  pausedMemoryStatus,
  projectRecord,
  shoppingReplies,
  threeStoreShoppingDetail,
  workReplies,
} from "./one-screen-fixtures";
import {
  deliverToolResult,
  openSimulatedApp,
  readBuiltApp,
  settled,
  waitForAppInitialized,
} from "./mcp-host-fixture";

// ONE CARD, ONE SCREEN: an inline card in the chat fits a phone screen,
// at most 560 px high including the card frame, at 375 and 320 px wide, light and dark, even with
// realistic amounts of data (25 agenda tasks, 40 shopping items, 8 journal entries, 30 trash items,
// 15 steps). The rest is reached through "Show all" / "Open" (fullscreen), or by expanding inline
// when the host offers no fullscreen. Fullscreen may scroll and is not measured here.
// Simulated host only: no backend, no database, no network.
//
// ONE_SCREEN_ONLY=<regex> runs only the scenarios whose name matches, e.g. ONE_SCREEN_ONLY=^shopping.
// The clock is fixed at FIXTURE_NOW for every test (fixtures and browser alike), so due chips and row
// wrapping do not depend on the day or hour of the run. ONE_SCREEN_NOW=<ISO> moves it for a date sweep.
// A scenario whose height follows the date words sets its own `now`, on its longest case.
// ONE_SCREEN_SHOTS=<dir> also writes a 375 px light screenshot of each card to that folder.

const MAX_CARD_HEIGHT = 560;

const ONLY = process.env.ONE_SCREEN_ONLY
  ? new RegExp(process.env.ONE_SCREEN_ONLY)
  : undefined;
const SHOTS = process.env.ONE_SCREEN_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const hostInline = (theme: string, locale: string) => ({
  locale,
  theme,
  displayMode: "inline",
  availableDisplayModes: ["inline"],
});
const hostOffer = (theme: string, locale: string) => ({
  locale,
  theme,
  displayMode: "inline",
  availableDisplayModes: ["inline", "fullscreen"],
});

/** A long automation: every text at the server's own limit, so nothing in it can be shown whole on a card. */
const longAutomation = {
  ...evening,
  title: "Kvällsgenomgång av mejl, kalender och allt som väntar på svar",
  purpose: "Går igenom dagen och föreslår uppföljningar. ".repeat(7).trim(),
  instruction: "Gå igenom dagens möten och mejl. ".repeat(110).trim(),
  auto_effects: ["create_task" as const, "create_contact" as const],
  allowed_effects: ["create_task" as const, "create_contact" as const],
  apply_mode: "auto_low_risk" as const,
};
/** A task whose description no card can show whole, and a contact with every field, under an unsure check. */
const longSuggestion = {
  ...suggestionDetails[sid(7)]!,
  payload: {
    title: "Svara Erik om hyresgästen",
    due_on: "2026-11-25",
    priority: "high",
    description: "Erik väntar på besked om hyran och nycklarna. ".repeat(12),
  },
};
const fullSuggestion = {
  ...suggestionDetails[sid(5)]!,
  summary:
    "Create contact: Lena Margareta Holm-Andersson, projektledare för köket och badrummet på Storgatan",
  payload: {
    ...suggestionDetails[sid(5)]!.payload,
    phone: "+46 70 000 00 00",
    context_note: "Ansvarar för köket på Storgatan och svarar helst på mejl.",
  },
};
/** Every field of a contact at the length the server allows: the card's short version, which leads to the full view. */
const fullLengths = {
  ...suggestionDetails[sid(5)]!,
  automation_title: "Genomgång av alla mejl från leverantörer "
    .repeat(3)
    .trim(),
  payload: {
    display_name: "Lena Margareta Holm-Andersson ".repeat(6).trim(),
    role: "Projektledare för kök och badrum ".repeat(5).trim(),
    organization: "Holm Bygg och Fastighetsservice i Mälardalen "
      .repeat(4)
      .trim(),
    email: `${"lena.holm.".repeat(6)}andersson@example.org`,
    phone: "+46 70 000 00 00",
    context_note: "Ansvarar för köket på Storgatan. ".repeat(50).trim(),
  },
};
const loneItem = suggestionDetails[sid(7)]!;
const automationCard = (name: string, record: unknown) =>
  (["sv", "en"] as const).map((locale) => ({
    name: locale === "sv" ? name : `${name}-en`,
    resource: "sidekick" as const,
    tool: "get_automation",
    result: { automation: record },
    replies: automationReplies,
    locale,
  }));

type Step = (app: FrameLocator, page: Page) => Promise<void>;
type Scenario = {
  name: string;
  resource: "work" | "journal" | "shopping" | "control" | "sidekick";
  /** The tool the host names; absent: the shape of the result routes it. */
  tool?: string;
  result: unknown;
  replies: Record<string, unknown>;
  /** The card's language; Swedish without it. */
  locale?: "sv" | "en";
  /** Interactions before measuring (for example choosing a tab). */
  steps?: Step;
  /** The browser clock of this card; absent: FIXTURE_NOW. */
  now?: Date;
};
const scenarios: Scenario[] = [
  // ----- Work -----
  {
    name: "work-agenda",
    resource: "work",
    result: bigAgenda,
    replies: workReplies,
  },
  {
    name: "work-tavla",
    resource: "work",
    result: bigBoard,
    replies: workReplies,
  },
  {
    name: "work-hierarki",
    resource: "work",
    result: bigHierarchy,
    replies: workReplies,
  },
  {
    name: "work-kontakter",
    resource: "work",
    result: bigContactList,
    replies: workReplies,
  },
  {
    name: "work-andringar",
    resource: "work",
    result: bigWorkChanges,
    replies: workReplies,
  },
  {
    name: "work-uppgift",
    resource: "work",
    result: { task: fullTask },
    replies: workReplies,
  },
  {
    name: "work-projekt",
    resource: "work",
    result: { project: projectRecord },
    replies: workReplies,
  },
  {
    name: "work-kontakt-detalj",
    resource: "work",
    result: bigContactContext,
    replies: workReplies,
  },
  {
    name: "work-kontakt-kort",
    resource: "work",
    result: { contact: contactRecord(0, "Anna Andersson") },
    replies: workReplies,
  },
  // ----- Journal -----
  {
    name: "journal-dag",
    resource: "journal",
    result: bigJournalDay,
    replies: journalReplies,
  },
  {
    name: "journal-post",
    resource: "journal",
    result: { entry: bigJournalDay.entries[0] },
    replies: journalReplies,
  },
  {
    name: "journal-vantande",
    resource: "journal",
    result: bigJournalPending,
    replies: journalReplies,
  },
  {
    name: "journal-utkast",
    resource: "journal",
    result: { draft: { id: "019f0000-0000-7000-8800-000000000001" } },
    replies: journalReplies,
  },
  // ----- Shopping -----
  {
    name: "shopping-lista",
    resource: "shopping",
    result: bigShoppingDetail,
    replies: shoppingReplies,
  },
  {
    name: "shopping-batch",
    resource: "shopping",
    result: bigShoppingBatch,
    replies: shoppingReplies,
  },
  {
    name: "shopping-tre-butiker",
    resource: "shopping",
    result: threeStoreShoppingDetail,
    replies: {
      ...shoppingReplies,
      get_shopping_list: { structuredContent: threeStoreShoppingDetail },
    },
  },
  // ----- Control -----
  {
    name: "control-papperskorg",
    resource: "control",
    result: bigTrash,
    replies: controlReplies,
    now: TRASH_NOW,
    steps: async (app, page) => {
      await expect(app.getByText("för 59 min sedan")).toBeVisible();
      await expect(app.getByText("31 dec 2026")).toBeVisible();
      if (page.viewportSize()?.width !== 320) return;
      // A narrow card: the title has the whole row, and Återställ stands under it, beside the meta line.
      const title = await app
        .locator(".control-row-primary")
        .first()
        .boundingBox();
      const button = await app
        .locator(".control-row-btn")
        .first()
        .boundingBox();
      expect(button!.y).toBeGreaterThanOrEqual(title!.y + title!.height);
    },
  },
  {
    name: "control-andringar",
    resource: "control",
    result: bigChanges,
    replies: controlReplies,
  },
  {
    name: "control-aktivitet",
    resource: "control",
    result: bigActivity,
    replies: controlReplies,
  },
  {
    name: "control-minne",
    resource: "control",
    result: memoryStatus,
    replies: controlReplies,
  },
  {
    // Its English sentences are the longer ones.
    name: "control-minne-en",
    resource: "control",
    result: memoryStatus,
    replies: controlReplies,
    locale: "en",
  },
  {
    name: "control-minne-pausad",
    resource: "control",
    result: pausedMemoryStatus,
    replies: {
      ...controlReplies,
      get_memory_status: { structuredContent: pausedMemoryStatus },
    },
  },
  {
    name: "control-minne-pausad-en",
    resource: "control",
    result: pausedMemoryStatus,
    replies: {
      ...controlReplies,
      get_memory_status: { structuredContent: pausedMemoryStatus },
    },
    locale: "en",
  },
  // ----- Start -----
  ...automationCard("start-automation-utan-fraga", invoices),
  ...automationCard("start-automation-andrad", evening),
  ...automationCard("start-automation-lang", longAutomation),
  ...automationCard("start-automation-godkand", morning),
  ...(["sv", "en"] as const).flatMap((locale) =>
    (
      [
        ["start-faktakort", proposal],
        ["start-faktakort-langa", longProposal],
        ["start-faktakort-langsta", longestProposal],
      ] as const
    ).map(([name, result]) => ({
      name: locale === "sv" ? name : `${name}-en`,
      resource: "sidekick" as const,
      tool: "propose_review_facts",
      result,
      replies: {},
      locale,
    })),
  ),
  ...(["sv", "en"] as const).flatMap((locale) =>
    (
      [
        ["start-forslag", inboxPage],
        ["start-forslag-langa", longGroupPage],
      ] as const
    ).map(([name, result]) => ({
      name: locale === "sv" ? name : `${name}-en`,
      resource: "sidekick" as const,
      tool: "list_suggestions",
      result,
      replies: suggestionReplies,
      locale,
    })),
  ),
  ...(["sv", "en"] as const).flatMap((locale) =>
    (
      [
        ["start-ensamt-forslag", loneItem],
        ["start-ensamt-forslag-maxlangd", fullLengths],
      ] as const
    ).map(([name, suggestion]) => ({
      name: locale === "sv" ? name : `${name}-en`,
      resource: "sidekick" as const,
      tool: "list_suggestions",
      result: { ...inboxPage, groups: [], items: [suggestion] },
      replies: {
        ...suggestionReplies,
        get_suggestion: { structuredContent: { suggestion } },
      },
      locale,
      steps: async (app: FrameLocator) => {
        await app.locator("article.sk-decision").waitFor();
      },
    })),
  ),
  ...(["sv", "en"] as const).flatMap((locale) =>
    (
      [
        ["start-ett-forslag", suggestionDetails[sid(5)]],
        ["start-ett-forslag-alla-falt", fullSuggestion],
        ["start-ett-forslag-langt", longSuggestion],
        ["start-ett-forslag-maxlangd", fullLengths],
      ] as const
    ).map(([name, suggestion]) => ({
      name: locale === "sv" ? name : `${name}-en`,
      resource: "sidekick" as const,
      tool: "get_suggestion",
      result: { suggestion },
      replies: suggestionReplies,
      locale,
    })),
  ),
  {
    name: "control-anslutningar",
    resource: "control",
    result: bigConnections,
    replies: {
      ...controlReplies,
      list_connections: { structuredContent: bigConnections },
    },
  },
];

/** Every combination is a test: the stricter host (no fullscreen) in all four, the offering host in two. */
const combos = [
  { host: "inline", offer: false, width: 375, theme: "light" },
  { host: "inline", offer: false, width: 375, theme: "dark" },
  { host: "inline", offer: false, width: 320, theme: "light" },
  { host: "inline", offer: false, width: 320, theme: "dark" },
  { host: "offer", offer: true, width: 375, theme: "light" },
  { host: "offer", offer: true, width: 320, theme: "dark" },
] as const;

/** Height of the card as an inline host would size the iframe: the lowest bottom edge of the content. */
function measureInFrame() {
  const root = document.getElementById("root");
  let bottom = 0;
  /** Its lower edge as drawn: a line that a clamped text cuts away takes no room. */
  const drawnBottom = (el: Element) => {
    let edge = el.getBoundingClientRect().bottom;
    for (let up = el.parentElement; up; up = up.parentElement)
      if (getComputedStyle(up).webkitLineClamp !== "none")
        edge = Math.min(edge, up.getBoundingClientRect().bottom);
    return edge;
  };
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    const r = el.getBoundingClientRect();
    // Visually hidden helper text (1 px boxes) does not take room.
    if (r.width <= 1 || r.height <= 1) continue;
    if (getComputedStyle(el).position === "fixed") continue;
    bottom = Math.max(bottom, drawnBottom(el) + window.scrollY);
  }
  const rootRect = root?.getBoundingClientRect();
  return {
    height: Math.ceil(Math.max(bottom, rootRect ? rootRect.bottom : 0)),
    horizontal: document.documentElement.scrollWidth > window.innerWidth + 1,
    text: (document.body.innerText ?? "").slice(0, 80).replace(/\s+/g, " "),
  };
}

for (const scenario of scenarios) {
  if (ONLY && !ONLY.test(scenario.name)) continue;
  for (const combo of combos) {
    test(`one screen: ${scenario.name} ${combo.host} ${combo.width} ${combo.theme}`, async ({
      page,
    }) => {
      await page.clock.setFixedTime(scenario.now ?? FIXTURE_NOW);
      const locale = scenario.locale ?? "sv";
      const opened = await openSimulatedApp(page, {
        resource: readBuiltApp(scenario.resource, locale),
        width: combo.width,
        height: 1600,
        hostContext: {
          ...(combo.offer ? hostOffer : hostInline)(combo.theme, locale),
          ...(scenario.tool
            ? { toolInfo: { id: 1, tool: { name: scenario.tool } } }
            : {}),
        },
        // A host that proxies tools: the strip would show here if inline cards had one.
        hostCapabilities: { serverTools: {}, message: {} },
        replies: scenario.replies,
      });
      await waitForAppInitialized(page);
      await deliverToolResult(page, scenario.result);
      await settled(opened.app);
      if (scenario.steps) await scenario.steps(opened.app, page);
      const measured = await opened.app
        .locator("html")
        .evaluate(measureInFrame);
      if (
        SHOTS &&
        combo.host === "inline" &&
        combo.width === Number(process.env.ONE_SCREEN_SHOT_WIDTH ?? 375) &&
        combo.theme === "light"
      ) {
        await page.screenshot({
          path: `${SHOTS}/${scenario.name}.png`,
          clip: {
            x: 0,
            y: 0,
            width: combo.width,
            height: Math.min(measured.height + 8, 2400),
          },
        });
      }
      console.log(
        `HEIGHT ${scenario.name} ${combo.host} ${combo.width} ${combo.theme}: ${measured.height}`,
      );
      expect(measured.horizontal, "no horizontal overflow").toBe(false);
      await expect(
        opened.app.locator(".sk-rooms"),
        "no room strip in an inline card",
      ).toHaveCount(0);
      expect(
        measured.height,
        `card height (${measured.text})`,
      ).toBeLessThanOrEqual(MAX_CARD_HEIGHT);
      expect(
        await opened.app.locator("html").evaluate(cutBesideApprove),
        "no text is cut beside an approve button",
      ).toEqual([]);
      expect(opened.failures).toEqual([]);
    });
  }
}
