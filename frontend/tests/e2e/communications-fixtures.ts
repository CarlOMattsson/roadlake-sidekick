// Synthetic Communications data for the simulated host (no backend, no personal data). Shapes follow
// ToolResults["get_communications" | "get_communication_item" | "poll_communications"] in
// src/lib/mcp/tool-results.generated.ts.
import type { Page } from "@playwright/test";
import {
  openSimulatedApp,
  readBuiltApp,
  waitForAppInitialized,
  deliverToolResult,
  type AppLocale,
} from "./mcp-host-fixture";
import { turnFields } from "../helpers/communications-turn";

export const ids = {
  a: "019f1000-0000-7000-8000-00000000c001",
  b: "019f1000-0000-7000-8000-00000000c002",
  c: "019f1000-0000-7000-8000-00000000c003",
  d: "019f1000-0000-7000-8000-00000000c004",
  e: "019f1000-0000-7000-8000-00000000c005",
  f: "019f1000-0000-7000-8000-00000000c006",
  draftA: "019f1000-0000-7000-8000-00000000d001",
  contact: "019f1000-0000-7000-8000-00000000e001",
  project: "019f1000-0000-7000-8000-00000000e002",
  task: "019f1000-0000-7000-8000-00000000e003",
};

const digest = (n: number) => n.toString(16).padStart(64, "0");

/** The app's default owner zone: the fixtures declare none, so the app counts its days there. */
const OWNER_ZONE = "Europe/Stockholm";

/**
 * A calendar day `days` from the owner's today (YYYY-MM-DD), so overdue and ahead stay what they say.
 * "Today" is the Europe/Stockholm day, as in the app, not the UTC day: shortly after local midnight the two differ.
 */
export function dayFrom(days: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: OWNER_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const at = new Date(`${today}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function draftSummary(overrides: Record<string, unknown> = {}) {
  return {
    id: ids.draftA,
    item_id: ids.a,
    version: 1,
    state: "editing",
    last_edited_by: "assistant",
    destination: {
      label: "Projektgruppen, e-post",
      provider: null,
      account_label: null,
      delivery_mode: "send",
    },
    approval_expires_at: null,
    approval_lapsed_at: null,
    approval_withdrawn_at: null,
    approval_withdrawn_fields: [],
    digest: digest(1),
    body_length: 40,
    closed_at: null,
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-01T08:00:00Z",
    ...overrides,
  };
}

export function row(overrides: Record<string, unknown> = {}) {
  const made = {
    id: ids.a,
    title: "Svara om offerten till föreningen",
    has_note: true,
    attention: "needs_reply",
    responsibility: "me",
    state: "open",
    deferred_until: null,
    resolved_at: null,
    follow_up_on: null,
    contact_id: null,
    contact_name: null,
    project_id: null,
    project_title: null,
    task_id: null,
    task_title: null,
    created_by: "assistant",
    version: 1,
    changed_at: "2026-12-01T09:00:00Z",
    created_at: "2026-12-01T08:00:00Z",
    draft: null,
    source_kind: "manual",
    account_label: null,
    last_checked_at: null,
    resolution: null,
    context_count: 0,
    priority_tier: null,
    ...overrides,
  };
  return { ...turnFields(made, dayFrom(0)), ...made };
}

export const counts = {
  open_total: 6,
  open_by_attention: {
    needs_reply: 2,
    needs_decision: 1,
    needs_follow_up: 2,
    fyi: 1,
    unknown: 0,
  },
  open_by_responsibility: { me: 3, other: 2, shared: 1, unknown: 0 },
  follow_up_due: 1,
  drafts_ready: 1,
  deferred: 1,
  resolved: 4,
  waiting_on_me: 4,
  waiting_on_them: 1,
};

export const rows = [
  row({
    draft: draftSummary(),
    contact_id: ids.contact,
    contact_name: "Anna Andersson",
    project_id: ids.project,
    project_title: "Höstens upphandling",
  }),
  row({
    id: ids.b,
    title: "Bekräfta tid för styrelsemötet",
    changed_at: "2026-12-01T08:50:00Z",
    created_by: "owner",
    contact_name: "Lena Holm",
    draft: draftSummary({
      id: "019f1000-0000-7000-8000-00000000d002",
      item_id: ids.b,
      state: "ready_for_review",
    }),
  }),
  row({
    id: ids.c,
    title: "Välj leverantör för hösten",
    attention: "needs_decision",
    changed_at: "2026-12-01T08:40:00Z",
    project_title: "Höstens upphandling",
  }),
  row({
    id: ids.d,
    title: "Påminn om underlaget till budgeten",
    attention: "needs_follow_up",
    responsibility: "other",
    follow_up_on: dayFrom(-2),
    changed_at: "2026-12-01T08:30:00Z",
    contact_name: "Bo Berg",
    project_title: "Budget 2027",
  }),
  row({
    id: ids.f,
    title: "Avtalsutkastet från juristen",
    attention: "needs_follow_up",
    responsibility: "other",
    follow_up_on: dayFrom(2),
    changed_at: "2026-12-01T08:25:00Z",
    contact_name: "Karin Ek",
  }),
  row({
    id: ids.e,
    title: "Nytt schema för städdagen",
    attention: "fyi",
    responsibility: "shared",
    changed_at: "2026-12-01T08:20:00Z",
  }),
];

export const queue = {
  counts,
  items: rows,
  next_cursor: null,
  poll_cursor: "cursor-0",
  issued_at: "2026-12-01T09:30:00Z",
  priorities: null,
  reviews: [],
};

export const emptyQueue = {
  counts: {
    ...counts,
    open_total: 0,
    open_by_attention: {
      needs_reply: 0,
      needs_decision: 0,
      needs_follow_up: 0,
      fyi: 0,
      unknown: 0,
    },
    open_by_responsibility: { me: 0, other: 0, shared: 0, unknown: 0 },
    follow_up_due: 0,
    drafts_ready: 0,
    deferred: 0,
    resolved: 0,
    waiting_on_me: 0,
    waiting_on_them: 0,
  },
  items: [],
  next_cursor: null,
  poll_cursor: "cursor-0",
  issued_at: "2026-12-01T09:30:00Z",
  priorities: null,
  reviews: [],
};

export const draftBody =
  "Hej! Tack för offerten. Vi återkommer efter mötet på torsdag.";

export function itemRead(
  overrides: Record<string, unknown> = {},
  draft: Record<string, unknown> | null = {},
) {
  const base = row(overrides);
  return {
    item: {
      ...base,
      note: "Föreningen vill ha svar före fredag. Anna föredrar det billigare alternativet men behöver styrelsens ja först.",
      source_reference: null,
      context_policy: "none",
      context: [],
      ...overrides,
    },
    server_now: new Date().toISOString(),
    drafts:
      draft === null
        ? []
        : [
            {
              ...draftSummary(draft),
              body: draftBody,
              recipients: [],
              subject: null,
              reply_target: null,
              body_erased_at: null,
              deliveries: [],
              attachments: [],
              approval_withdrawn_attachments: null,
              approval_requires: null,
              ...draft,
            },
          ],
  };
}

export const calmPoll = (cursor = "cursor-1") => ({
  counts,
  cursor,
  items: [],
  drafts: [],
  removed: [],
  resync: false,
});

export const ok = (structuredContent: unknown) => ({ structuredContent });

/** An answer with the one-shot tickets of the owner's decisions about draft A, as the server hands them out in `_meta`. */
export const okWithTickets = (
  structuredContent: unknown,
  decisions: readonly string[],
) => ({
  structuredContent,
  _meta: {
    "com.roadlake.sidekick/decisionTickets": Object.fromEntries(
      decisions.map((decision) => [
        `decide_communication_draft.${decision}:${ids.draftA}`,
        `ticket-${decision}`,
      ]),
    ),
  },
});

/** The built app with Communications declared on, as the backend declares SIDEKICK_ENABLED_ROOMS. */
export function communicationsApp(locale: AppLocale = "sv"): string {
  return readBuiltApp("sidekick", locale).replace(
    "<head>",
    '<head><meta name="sidekick-rooms" content="work,start,journal,shopping,contacts,communications,control">',
  );
}

export async function openCommunications(
  page: Page,
  options: {
    width: number;
    height?: number;
    theme?: "light" | "dark";
    displayMode?: "inline" | "fullscreen";
    locale?: AppLocale;
    result?: unknown;
    replies?: Record<string, unknown>;
  },
) {
  const theme = options.theme ?? "light";
  await page.emulateMedia({ colorScheme: theme });
  const opened = await openSimulatedApp(page, {
    resource: communicationsApp(options.locale ?? "sv"),
    width: options.width,
    height: options.height ?? 800,
    hostContext: {
      locale: options.locale ?? "sv",
      theme,
      displayMode: options.displayMode ?? "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      toolInfo: { id: 1, tool: { name: "get_communications" } },
    },
    hostCapabilities: { serverTools: {}, message: {} },
    replies: {
      get_communications: ok(queue),
      get_communication_item: {
        __byArgument: {
          key: "item_id",
          answers: Object.fromEntries(
            rows.map((one) => [
              one.id,
              ok(itemRead(one, one.draft ? one.draft : null)),
            ]),
          ),
        },
      },
      poll_communications: ok(calmPoll()),
      ...options.replies,
    },
  });
  await waitForAppInitialized(page);
  await deliverToolResult(page, options.result ?? queue);
  return opened;
}
