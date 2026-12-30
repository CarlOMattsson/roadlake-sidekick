// One reply to approve on the SIMULATED host, as the communications specs open it. Synthetic data only.
import { expect, type FrameLocator, type Page } from "@playwright/test";
import { turnFields } from "../helpers/communications-turn";
import {
  dayFrom,
  draftSummary,
  ids,
  itemRead,
  ok,
  okWithTickets,
  openCommunications,
  queue,
  rows,
} from "./communications-fixtures";
import { settled, type AppLocale } from "./mcp-host-fixture";

const MINUTE = 60_000;
export const from = (minutes: number) =>
  new Date(Date.now() + minutes * MINUTE).toISOString();

export const THREAD = "https://mail.google.com/mail/u/0/#inbox/abc";
const BODY = {
  sv: "Hej Anna!\n\nTack för offerten. Vi vill gärna gå vidare med det billigare alternativet, förutsatt att styrelsen säger ja på torsdag.\n\nKan ni hålla priset till och med fredag den 18 december? Då hinner vi ta beslutet i god tid och skicka beställningen samma dag.\n\nLokalen är bokad, så leveransen kan ske när som helst under vecka 3.\n\nVänliga hälsningar\nBo",
  en: "Hi Anna!\n\nThank you for the offer. We would like to go ahead with the cheaper option, provided the board says yes on Thursday.\n\nCan you hold the price until Friday 18 December? Then we can decide in good time and send the order the same day.\n\nThe venue is booked, so you can deliver at any time in week 3.\n\nKind regards\nBo",
  de: "",
};

export type Case = {
  draft: Record<string, unknown>;
  decisions?: readonly string[];
};
/** One attempt at the reply, as the server keeps it. */
export const attempt = (overrides: Record<string, unknown> = {}) => ({
  id: "019f1000-0000-7000-8000-00000000a001",
  outcome: "pending",
  evidence: null,
  error_code: null,
  started_at: from(-3),
  outcome_at: null,
  message: null,
  ...overrides,
});

export type ReplyView = {
  width: number;
  height?: number;
  theme?: "light" | "dark";
  locale?: AppLocale;
  replies?: Record<string, unknown>;
};

export function draftOf(one: Case, locale: AppLocale) {
  return {
    ...draftSummary({
      version: 3,
      state: "ready_for_review",
      updated_at: from(-12),
    }),
    destination: {
      label: "Anna, e-post",
      provider: "gmail",
      account_label: locale === "sv" ? "Privat" : "Personal",
    },
    recipients: [
      "Anna Andersson <anna.andersson@foreningen.example>",
      "styrelsen@foreningen.example",
    ],
    subject: locale === "sv" ? "Offerten för hösten" : "The autumn offer",
    reply_target: {
      provider: "google_gmail",
      kind: "mail",
      account_ref: "bo@foreningen.example",
      external_id: "18c9f2ab77d0e431",
      instance_ref: null,
      url: THREAD,
      is_matter_thread: true,
    },
    body: BODY[locale],
    body_erased_at: null,
    deliveries: [],
    ...one.draft,
  };
}

export function matter(one: Case, locale: AppLocale) {
  const draft = draftOf(one, locale);
  return okWithTickets(
    itemRead(
      {
        title:
          locale === "sv"
            ? "Svara om offerten till föreningen"
            : "Answer the association’s offer",
        note:
          locale === "sv"
            ? "Föreningen vill ha svar före fredag."
            : "The association wants an answer before Friday.",
        source_kind: "gmail",
        account_label: locale === "sv" ? "Privat" : "Personal",
        last_checked_at: from(-15),
        source_reference: {
          kind: "mail",
          provider: "google_gmail",
          title: locale === "sv" ? "Tråden om offerten" : "The offer thread",
          url: THREAD,
        },
        draft,
      },
      draft,
    ),
    one.decisions ?? [],
  );
}

/** The matter with this reply, opened on the reply itself. */
export async function openReplyOf(
  page: Page,
  one: Case,
  options: ReplyView,
): Promise<FrameLocator> {
  const locale = options.locale ?? "sv";
  const title =
    locale === "sv"
      ? "Svara om offerten till föreningen"
      : "Answer the association’s offer";
  const list = {
    ...queue,
    issued_at: from(0),
    items: rows.map((row) => {
      if (row.id !== ids.a) return row;
      const draft =
        one.draft.state === "sent"
          ? null
          : { ...draftSummary(), ...draftOf(one, locale) };
      return {
        ...row,
        title,
        draft,
        ...turnFields({ ...row, draft }, dayFrom(0)),
      };
    }),
  };
  const { app } = await openCommunications(page, {
    ...options,
    locale,
    result: list,
    replies: {
      get_communications: ok(list),
      get_communication_item: matter(one, locale),
      ...options.replies,
    },
  });
  await app
    .locator(".sk-row-open, .comm-row")
    .filter({ hasText: title })
    .first()
    .click();
  const card = app.locator("button.comm-draft-card");
  await app.locator(".comm-draft-card, .comm-draft__meta").first().waitFor();
  if (await card.isVisible()) {
    await card.click();
    await app.locator(".comm-pane--draft").waitFor();
  }
  await settled(app);
  return app;
}

/** Reads the reply to its end by its own button, which then has become the approval, and lets that one come to rest. */
export async function readThrough(app: FrameLocator) {
  const on = app.getByRole("button", { name: /^(Läs vidare|Read on)$/ });
  const main = app.locator(".comm-decide > button");
  await expect(async () => {
    if (await on.isVisible()) await on.click({ timeout: 3000 });
    await expect(main).toHaveText(/^(Godkänn|Approve) /, { timeout: 200 });
  }).toPass({ timeout: 25_000, intervals: [0] });
  await settled(app);
}

/** Everything in the draft stays inside the frame's width. */
export async function fitsWidth(app: FrameLocator, page = true) {
  const over = await app.locator("html").evaluate((root, whole) => {
    const wide = [...root.querySelectorAll(".comm-draft *")].filter(
      (one) => one.getBoundingClientRect().right > root.clientWidth + 0.5,
    );
    return {
      page: whole ? root.scrollWidth - root.clientWidth : 0,
      wide: wide.map((one) => one.className).slice(0, 5),
    };
  }, page);
  expect(over).toEqual({ page: 0, wide: [] });
}
