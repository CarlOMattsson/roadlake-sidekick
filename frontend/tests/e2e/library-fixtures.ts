/**
 * The Library's and the review's tool results for the simulated host and the view tests, typed by the contract the app
 * reads (src/features/library-app/contract.ts, start-app/review/model.ts). Synthetic data only: no real site, no
 * backend. The clock of the specs is 11 December 2026, 09:00 UTC.
 */
import type { Page } from "@playwright/test";

import type {
  LibraryItemResult,
  LibraryList,
  LibraryPageResult,
  LibraryRow,
  LibrarySearch,
  LibraryView,
  TopicRow,
} from "../../src/features/library-app/contract";
import type { SourceFact } from "../../src/features/library-app/transport";
import type {
  FactProposal,
  ReviewCard,
  ReviewCounts,
} from "../../src/features/start-app/review/model";
import {
  deliverToolResult,
  openSimulatedApp,
  readBuiltApp,
  waitForAppInitialized,
  withEnabledRooms,
  type AppLocale,
} from "./mcp-host-fixture";

const id = (n: number) =>
  `019f4000-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const NOW = new Date("2026-12-11T09:00:00Z");

export const libraryIds = {
  sleep: id(1),
  memory: id(2),
  heat: id(3),
  garden: id(4),
  note: id(5),
  captured: id(11),
  pastedText: id(12),
  topicLearning: id(101),
  topicHome: id(102),
  proposal: id(201),
};

const learning = { id: libraryIds.topicLearning, title: "Inlärning" };
const home = { id: libraryIds.topicHome, title: "Värmepumpar i äldre hus" };

export function row(overrides: Partial<LibraryRow> = {}): LibraryRow {
  return {
    id: libraryIds.sleep,
    title: "Varför sömnen avgör vad du minns",
    url: "https://example.com/somn-och-minne",
    source_domain: "example.com",
    summary:
      "Minnen befästs under djupsömnen. Kortare nätter gör att det du läste dagen innan sitter sämre.",
    reading_state: "added",
    read_next: true,
    memorised: false,
    facts: 0,
    topics: [learning],
    reading_minutes: 6,
    processing: "processed",
    created_at: "2026-12-09T18:20:00Z",
    version: 1,
    ...overrides,
  };
}

export const rows = {
  sleep: row(),
  memory: row({
    id: libraryIds.memory,
    title: "Utspridd repetition: så räknar metoden ut när du ska repetera",
    url: "https://learning.example.org/spacing",
    source_domain: "learning.example.org",
    reading_state: "skimmed",
    reading_minutes: 14,
    facts: 3,
    version: 4,
  }),
  heat: row({
    id: libraryIds.heat,
    title: "Värmepump i hus från 30-talet",
    url: "https://hus.example.net/varmepump",
    source_domain: "hus.example.net",
    read_next: false,
    topics: [home],
    reading_minutes: 9,
    created_at: "2026-12-07T10:00:00Z",
  }),
  garden: row({
    id: libraryIds.garden,
    title: "Beskär fruktträden på vintern",
    url: "https://tradgard.example.com/beskarning",
    source_domain: "tradgard.example.com",
    read_next: false,
    topics: [],
    reading_minutes: 4,
    created_at: "2026-12-02T10:00:00Z",
  }),
  note: row({
    id: libraryIds.note,
    title: "Anteckningar från föreläsningen om glömska",
    url: null,
    source_domain: null,
    captured_via: "companion",
    read_next: false,
    reading_state: "read",
    memorised: true,
    facts: 4,
    reading_minutes: 3,
    created_at: "2026-11-20T10:00:00Z",
  }),
  captured: row({
    id: libraryIds.captured,
    title: "https://nyheter.example.com/2026/12/elpriser-i-vinter",
    url: "https://nyheter.example.com/2026/12/elpriser-i-vinter",
    source_domain: "nyheter.example.com",
    summary: null,
    read_next: false,
    topics: [],
    reading_minutes: null,
    processing: "unprocessed",
    created_at: "2026-12-11T07:30:00Z",
  }),
  pastedText: row({
    id: libraryIds.pastedText,
    title: "Tre råd om att läsa långa texter på skärm",
    url: null,
    source_domain: null,
    captured_via: "app",
    summary: null,
    read_next: false,
    topics: [],
    reading_minutes: null,
    processing: "unprocessed",
    created_at: "2026-12-10T20:00:00Z",
  }),
};

export const topics: TopicRow[] = [
  { ...learning, items: 3, updated_at: "2026-12-10T08:00:00Z" },
  { ...home, items: 1, updated_at: "2026-12-07T08:00:00Z" },
];

export function list(
  view: LibraryView,
  items: LibraryRow[],
  overrides: Partial<LibraryList> = {},
): LibraryList {
  return {
    view,
    items,
    topics: null,
    next_cursor: null,
    total: items.length,
    ...overrides,
  };
}

export const lists: Record<LibraryView, LibraryList> = {
  read_next: list("read_next", [rows.sleep, rows.memory]),
  unread: list("unread", [rows.sleep, rows.memory, rows.heat, rows.garden]),
  all: list("all", [
    rows.sleep,
    rows.memory,
    rows.heat,
    rows.garden,
    rows.note,
  ]),
  unprocessed: list("unprocessed", [rows.captured, rows.pastedText]),
  topics: list("topics", [], { topics, total: topics.length }),
};

export const emptyLists = Object.fromEntries(
  (Object.keys(lists) as LibraryView[]).map((view) => [
    view,
    list(view, [], view === "topics" ? { topics: [] } : {}),
  ]),
) as Record<LibraryView, LibraryList>;

/** A source's text as the server stores it: every part the renderer draws, and the ones it must not. */
export const BODY = `## Sömnen sorterar

När du sover går hjärnan igenom dagen. Det som **hör ihop** med något du redan kan befästs, resten bleknar. Läs mer i [en översikt](https://example.com/oversikt).

- Djupsömnen befäster fakta
- Drömsömnen knyter ihop dem
  - det syns redan efter en natt

> Den som sover kort minns hälften så mycket en vecka senare.

1. Läs på kvällen
2. Sov
3. Repetera på morgonen

| Natt | Minns efter en vecka |
| --- | --- |
| 8 timmar | 61 % |
| 5 timmar | 34 % |

\`\`\`text
minne = sömn * repetition
\`\`\`

&lt;script&gt;alert(1)&lt;/script&gt; är bara text, och [den här länken](javascript:alert(1)) leder ingenstans. !\\[spår](https://evil.example/pixel.png)
`;

export const itemResult = (
  item: LibraryRow,
  overrides: Partial<LibraryItemResult> = {},
): LibraryItemResult => ({
  item,
  body:
    item.processing === "processed"
      ? { markdown: BODY, next_offset: null }
      : null,
  ...overrides,
});

export const page: LibraryPageResult = {
  page: {
    id: libraryIds.topicLearning,
    title: "Inlärning",
    body_markdown: `Att minnas är att hämta fram. Källorna är eniga om tre saker.

## Sprid ut repetitionen

Korta tillfällen med växande mellanrum slår ett långt. Se [[Utspridd repetition|utspridd repetition]] för hur mellanrummen räknas fram.

## Sov på det

Sömnen befäster det du läste. Det gäller också [[Värmepumpar i äldre hus]], om du tänker läsa på innan du köper.`,
    revision: 3,
    written_by: "claude",
    updated_at: "2026-12-08T08:00:00Z",
    version: 3,
  },
  sources: [rows.sleep, rows.memory, rows.note],
  // "Utspridd repetition" has no page: its words stand as text.
  links: [home],
};

export const facts: SourceFact[] = [
  {
    id: id(301),
    prompt: "När befästs fakta under natten?",
    answer: "Under djupsömnen.",
  },
  {
    id: id(302),
    prompt: "Hur mycket sämre minns den som sover fem timmar?",
    answer: "Ungefär hälften så mycket efter en vecka.",
  },
  {
    id: id(303),
    prompt: "Vad gör drömsömnen med det du lärt dig?",
    answer: "Den knyter ihop det med det du redan kan.",
  },
];

/** Seven facts: two choices of three and one of one. */
export const proposal: FactProposal = {
  proposal_id: libraryIds.proposal,
  source: { id: libraryIds.sleep, title: rows.sleep.title },
  facts: [
    ...facts,
    {
      id: id(304),
      prompt: "Vilken tid på dygnet bör du repetera?",
      answer: "På morgonen, efter att du har sovit.",
    },
    {
      id: id(305),
      prompt: "Vad är glömskekurvan?",
      answer: "Hur fort minnet bleknar utan repetition.",
    },
    {
      id: id(306),
      prompt: "Vem beskrev den först?",
      answer: "Hermann Ebbinghaus.",
    },
    { id: id(307), prompt: "När?", answer: "1885." },
  ],
};

/** Facts of the length Claude writes when an answer has a reason: they do not fit a card whole together. */
export const longProposal: FactProposal = {
  ...proposal,
  facts: [
    {
      id: id(311),
      prompt:
        "Varför minns den som sover direkt efter plugget mer än den som väntar till nästa kväll?",
      answer:
        "Hjärnan spelar upp dagens spår under djupsömnen och för över dem till långtidsminnet, innan nya intryck hinner störa dem.",
    },
    {
      id: id(312),
      prompt: "Hur långt ska det vara mellan repetitionerna av samma fakta?",
      answer:
        "Först en dag, sedan ungefär tre dagar, en vecka och en månad: varje gång du minns rätt kan avståndet växa till det dubbla eller mer.",
    },
    {
      id: id(313),
      prompt: "Vad händer med minnet efter en natt på bara fem timmar?",
      answer:
        "Du minns ungefär hälften så mycket en vecka senare, och en lång natt efteråt tar inte igen det som inte hann befästas.",
    },
    ...proposal.facts.slice(3, 5),
  ],
};

/** Facts, and a source, of the greatest length the server takes. */
export const longestProposal: FactProposal = {
  ...proposal,
  source: { id: libraryIds.sleep, title: words(200) },
  facts: [321, 322, 323].map((n) => ({
    id: id(n),
    prompt: `${n} ${words(195)}?`,
    answer: `${words(299)}.`,
  })),
};

/** Words of Swedish length, `length` characters in all. */
function words(length: number) {
  return "Den som sover gott minns oftast betydligt mer av det lästa "
    .repeat(8)
    .slice(0, length)
    .replace(/ $/, "a");
}

/** A one-colour picture, enough to prove that a photo card draws a `data:` image. */
const PHOTO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkmP+/HgAEWgJ6tE6Z3wAAAABJRU5ErkJggg==";

export const cards = {
  fact: {
    card_id: id(401),
    front: { text: "När befästs fakta under natten?" },
    back: { title: "Under djupsömnen.", meta: rows.sleep.title },
  },
  contact: {
    card_id: id(402),
    front: { photo: PHOTO },
    back: { title: "Lena Holm", meta: "Projektledare · Holm Bygg" },
  },
} satisfies Record<string, ReviewCard>;

export const review = {
  first: {
    due: 2,
    done_today: 0,
    next: { card_id: cards.fact.card_id, kind: "fact" },
  },
  second: {
    due: 1,
    done_today: 1,
    next: { card_id: cards.contact.card_id, kind: "contact" },
  },
  done: { due: 0, done_today: 2, next: null },
} satisfies Record<string, ReviewCounts>;

export const search: LibrarySearch = {
  query: "sömn",
  items: [
    {
      ...rows.sleep,
      snippet:
        "Sömnen sorterar När du **sover** går hjärnan igenom dagen. Det som hör ihop med något du redan kan befästs.",
    },
    rows.note,
  ],
  pages: [
    {
      ...learning,
      snippet:
        "## Det som hjälper Att ta fram svaret själv, och att sova på saken. Se [[Värmepumpar i äldre hus|en annan sida]].",
    },
  ],
  total: 3,
};

export const ok = (structuredContent: unknown) => ({ structuredContent });

const byView = (answers: Record<LibraryView, LibraryList>) => ({
  __byArgument: {
    key: "view",
    answers: Object.fromEntries(
      Object.entries(answers).map(([view, answer]) => [view, ok(answer)]),
    ),
  },
});

/** The replies of a filled library, and of an empty one. */
export const libraryReplies = (
  answers: Record<LibraryView, LibraryList> = lists,
): Record<string, unknown> => ({
  list_library: byView(answers),
  search_library: ok(search),
  get_library_item: {
    __byArgument: {
      key: "item_id",
      answers: Object.fromEntries(
        Object.values(rows).map((one) => [one.id, ok(itemResult(one))]),
      ),
    },
  },
  get_library_page: ok(page),
  update_library_item: ok({
    item: {
      ...rows.sleep,
      reading_state: "read",
      read_next: false,
      version: 2,
    },
  }),
  capture_to_library: ok(itemResult(rows.captured)),
  update_library_settings: ok({ settings: { enabled: true } }),
  list_review_facts: {
    __byArgument: {
      key: "item_id",
      answers: Object.fromEntries(
        Object.values(rows).map((one) => [
          one.id,
          ok({ facts: facts.slice(0, one.facts) }),
        ]),
      ),
    },
  },
  trash_review_fact: ok({ trashed: true }),
  move_to_trash: ok({ version: 2 }),
  restore_from_trash: ok({ version: 3 }),
  get_review: ok(review.first),
  get_review_card: {
    __byArgument: {
      key: "card_id",
      answers: Object.fromEntries(
        Object.values(cards).map((one) => [one.card_id, ok(one)]),
      ),
    },
  },
  answer_review: { __sequence: [ok(review.second), ok(review.done)] },
  decide_review_facts: ok({ created: 3 }),
  suspend_review_card: ok({ suspended: true }),
});

/** The built app with the Library declared on, as the backend declares SIDEKICK_ENABLED_ROOMS. */
export function libraryApp(locale: AppLocale = "sv"): string {
  return withEnabledRooms(readBuiltApp("sidekick", locale), [
    "work",
    "start",
    "journal",
    "shopping",
    "contacts",
    "library",
    "control",
  ]);
}

/** Opens the app on the result of `tool`, as Claude does after the call. */
export async function openLibrary(
  page: Page,
  options: {
    width: number;
    height?: number;
    theme?: "light" | "dark";
    displayMode?: "inline" | "fullscreen";
    locale?: AppLocale;
    tool?: string;
    result?: unknown;
    replies?: Record<string, unknown>;
  },
) {
  const theme = options.theme ?? "light";
  const tool = options.tool ?? "list_library";
  await page.clock.setFixedTime(NOW);
  await page.emulateMedia({ colorScheme: theme });
  const opened = await openSimulatedApp(page, {
    resource: libraryApp(options.locale ?? "sv"),
    width: options.width,
    height: options.height ?? 820,
    hostContext: {
      locale: options.locale ?? "sv",
      theme,
      displayMode: options.displayMode ?? "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { id: 1, tool: { name: tool } },
    },
    hostCapabilities: { serverTools: {}, message: {}, openLinks: {} },
    replies: { ...libraryReplies(), ...options.replies },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, options.result ?? lists.unread);
  return opened;
}
