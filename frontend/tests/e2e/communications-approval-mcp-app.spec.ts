import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import {
  calmPoll,
  draftSummary,
  ids,
  itemRead,
  ok,
  okWithTickets,
  openCommunications,
  queue,
  rows,
} from "./communications-fixtures";
import {
  effectiveTargetSize,
  settled,
  setHostReply,
  simulatedHostState,
  type AppLocale,
} from "./mcp-host-fixture";

// The owner's view of a reply to approve (issue #61, ADR-015) on the SIMULATED host: the reply as it goes, the decision
// and every state after it. Synthetic data only; every answer is a fixture. This is not a run in a real Claude host or on
// Android. COMM_SHOTS=<dir> writes the screenshots of the visual check.

const SHOTS = process.env.COMM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const MINUTE = 60_000;
const from = (minutes: number) =>
  new Date(Date.now() + minutes * MINUTE).toISOString();

const THREAD = "https://mail.google.com/mail/u/0/#inbox/abc";
const BODY = {
  sv: "Hej Anna!\n\nTack för offerten. Vi vill gärna gå vidare med det billigare alternativet, förutsatt att styrelsen säger ja på torsdag.\n\nKan ni hålla priset till och med fredag den 18 december? Då hinner vi ta beslutet i god tid och skicka beställningen samma dag.\n\nLokalen är bokad, så leveransen kan ske när som helst under vecka 3.\n\nVänliga hälsningar\nBo",
  en: "Hi Anna!\n\nThank you for the offer. We would like to go ahead with the cheaper option, provided the board says yes on Thursday.\n\nCan you hold the price until Friday 18 December? Then we can decide in good time and send the order the same day.\n\nThe venue is booked, so you can deliver at any time in week 3.\n\nKind regards\nBo",
  de: "",
};

type Case = {
  draft: Record<string, unknown>;
  decisions?: readonly string[];
};
const attempt = (overrides: Record<string, unknown> = {}) => ({
  id: "019f1000-0000-7000-8000-00000000a001",
  outcome: "pending",
  evidence: null,
  error_code: null,
  started_at: from(-3),
  outcome_at: null,
  message: null,
  ...overrides,
});

const CASES = {
  ready: { draft: {}, decisions: ["approve"] },
  approved: {
    draft: { state: "approved", approval_expires_at: from(1_380) },
    decisions: ["revoke"],
  },
  sending: {
    draft: {
      state: "delivery_pending",
      updated_at: from(-3),
      deliveries: [attempt()],
    },
  },
  uncertain: {
    draft: {
      state: "delivery_unknown",
      deliveries: [attempt({ outcome: "unknown", error_code: "timeout" })],
    },
    decisions: ["reopen"],
  },
  failed: {
    draft: {
      state: "failed",
      deliveries: [
        attempt({
          outcome: "failed",
          error_code: "connector_unavailable",
          evidence: "agent_reported",
        }),
      ],
    },
    decisions: ["reopen"],
  },
  sent: {
    draft: {
      state: "sent",
      closed_at: from(-2),
      deliveries: [
        attempt({
          outcome: "sent",
          evidence: "source_verified",
          outcome_at: from(-2),
          message: {
            provider: "google_gmail",
            kind: "mail",
            account_ref: null,
            external_id: "m1",
            instance_ref: null,
            url: THREAD,
          },
        }),
      ],
    },
  },
  editing: { draft: { state: "editing" } },
  hidden: {
    draft: {
      body: `Hej Anna!${String.fromCodePoint(0x200b)}\n\nTack för offerten.`,
    },
    decisions: [],
  },
  // The matter's own link with another thread's id: what a misled Claude could leave.
  otherthread: {
    draft: {
      reply_target: {
        provider: "google_gmail",
        kind: "mail",
        account_ref: "bo@foreningen.example",
        external_id: "18c9ffff00001111",
        instance_ref: "foreningen.example",
        url: THREAD,
        is_matter_thread: false,
      },
    },
    decisions: ["approve"],
  },
  newmessage: { draft: { reply_target: null }, decisions: ["approve"] },
  missing: {
    draft: {
      destination: { label: "Anna", provider: null, account_label: null },
      recipients: [],
      subject: null,
      reply_target: null,
    },
    decisions: [],
  },
} satisfies Record<string, Case>;

function draftOf(one: Case, locale: AppLocale) {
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

function matter(one: Case, locale: AppLocale) {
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

async function openReply(
  page: Page,
  name: keyof typeof CASES,
  options: {
    width: number;
    height?: number;
    theme?: "light" | "dark";
    locale?: AppLocale;
    replies?: Record<string, unknown>;
  },
): Promise<FrameLocator> {
  const locale = options.locale ?? "sv";
  const one: Case = CASES[name];
  const title =
    locale === "sv"
      ? "Svara om offerten till föreningen"
      : "Answer the association’s offer";
  const list = {
    ...queue,
    issued_at: from(0),
    items: rows.map((row) =>
      row.id === ids.a
        ? {
            ...row,
            title,
            draft:
              name === "sent"
                ? null
                : { ...draftSummary(), ...draftOf(one, locale) },
          }
        : row,
    ),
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

/** Everything in the draft stays inside the frame's width. */
async function fitsWidth(app: FrameLocator, page = true) {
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

// Two combinations that between them hold each width, theme and language: the sweep of all eight said the same
// twice over (every combination measured the same fit, the same targets and the same axe rules).
const REPLY_VIEWS = [
  { width: 390, theme: "light", locale: "sv" },
  { width: 900, theme: "dark", locale: "en" },
] as const;

for (const name of Object.keys(CASES) as (keyof typeof CASES)[])
  for (const { width, theme, locale } of REPLY_VIEWS) {
    test(`the reply, ${name} (${width} px, ${theme}, ${locale})`, async ({
      page,
    }) => {
      const app = await openReply(page, name, {
        width,
        height: 844,
        theme,
        locale,
      });
      await fitsWidth(app);
      const draft = app.locator(".comm-draft");
      // One primary at most on the screen, and every choice is a whole target.
      expect(
        await app.locator(".sk-btn--primary:visible").count(),
      ).toBeLessThanOrEqual(1);
      for (const button of await draft.locator("button:visible").all()) {
        const size = await effectiveTargetSize(button);
        expect(size?.height).toBeGreaterThanOrEqual(44);
        expect(size?.width).toBeGreaterThanOrEqual(44);
      }
      if (SHOTS) {
        const shot = `${SHOTS}/${name}-${width}-${theme}-${locale}`;
        await page.screenshot({ path: `${shot}.png` });
      }
      if (locale === "sv") {
        const found = await new AxeBuilder({ page })
          .include("iframe")
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(found.violations.map((one) => one.id)).toEqual([]);
      }
    });
  }

test("the owner approves the reply on screen with its ticket, and the room says so once the draft does", async ({
  page,
}) => {
  const app = await openReply(page, "ready", {
    width: 390,
    replies: {
      decide_communication_draft: ok({
        outcome: "updated",
        draft: draftOf(CASES.approved, "sv"),
      }),
    },
  });
  // The last line of the text is above the button: what is approved has been scrolled past.
  const approve = app.getByRole("button", {
    name: "Godkänn utkast",
    exact: true,
  });
  const text = await app.locator(".comm-letter").boundingBox();
  const below = await approve.boundingBox();
  expect(below!.y).toBeGreaterThanOrEqual(text!.y + text!.height);
  await setHostReply(
    page,
    "get_communication_item",
    matter(CASES.approved, "sv"),
  );
  await page.waitForTimeout(700);
  await approve.dblclick();
  await expect(app.locator(".comm-draft__meta")).toHaveText(
    /^Godkänt · Inte skickat · gäller till /,
  );
  await expect(app.getByRole("button", { name: "Återkalla" })).toBeVisible();
  const decided = (await simulatedHostState(page)).calls.filter(
    (call) => call.name === "decide_communication_draft",
  );
  expect(decided).toHaveLength(1);
  expect(decided[0]?.arguments).toMatchObject({
    draft_id: ids.draftA,
    decision: "approve",
    digest: draftSummary().digest,
    decision_ticket: "ticket-approve",
  });
});

test("an answer that decided nothing is not shown as an approval", async ({
  page,
}) => {
  const app = await openReply(page, "ready", {
    width: 390,
    replies: {
      decide_communication_draft: ok({
        outcome: "updated",
        draft: draftOf(CASES.ready, "sv"),
      }),
    },
  });
  await page.waitForTimeout(700);
  await app
    .getByRole("button", { name: "Godkänn utkast", exact: true })
    .click();
  await expect(app.getByRole("alert")).toHaveText(
    "Godkännandet sparades inte. Försök igen.",
  );
  await expect(app.locator(".comm-draft__meta")).toHaveText(/^Att granska/);
});

test("a text that changed before the tap is shown, and asks for a new one; offline nothing can be approved", async ({
  page,
}) => {
  const app = await openReply(page, "ready", {
    width: 390,
    height: 844,
    replies: {
      decide_communication_draft: {
        isError: true,
        structuredContent: {
          code: "conflict",
          reason: "stale_version",
          current_version: 4,
        },
      },
    },
  });
  await setHostReply(
    page,
    "get_communication_item",
    matter(
      {
        draft: {
          version: 4,
          digest: "f".repeat(64),
          body: "Hej Anna!\n\nVi tackar nej den här gången.\n\nBo",
        },
        decisions: ["approve"],
      },
      "sv",
    ),
  );
  await page.waitForTimeout(700);
  const approve = app.getByRole("button", {
    name: "Godkänn utkast",
    exact: true,
  });
  await approve.click();
  await expect(app.getByText("Inget godkändes", { exact: true })).toBeVisible();
  await expect(
    app.getByText(
      /Utkastet ändrades medan du bekräftade\. .*Läs det igen innan du godkänner\./,
    ),
  ).toBeVisible();
  await expect(app.locator(".comm-letter")).toContainText("Vi tackar nej");
  await expect(approve).toBeVisible();
  await settled(app);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/changed-390.png` });

  await setHostReply(page, "get_communication_item", { isError: true });
  await setHostReply(page, "decide_communication_draft", { isError: true });
  await page.waitForTimeout(700);
  await approve.click();
  await expect(
    app.getByText("Oklart om godkännandet registrerades"),
  ).toBeVisible();
  await expect(
    app.getByRole("button", { name: "Kontrollera status", exact: true }),
  ).toBeVisible();
  await expect(app.getByRole("button", { name: "Försök igen" })).toHaveCount(0);
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  await settled(app);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/behind-390.png` });
});

for (const [width, theme] of [
  [320, "light"],
  [390, "dark"],
] as const)
  test(`more of the queue that cannot be read is said, and tried again (${width} px, ${theme})`, async ({
    page,
  }) => {
    const { app } = await openCommunications(page, {
      width,
      height: 844,
      theme,
      // The answer Claude opened with: its cursor belongs to arguments the room does not know.
      result: {
        ...queue,
        items: rows.slice(0, 4),
        next_cursor: "of-another-question",
      },
      replies: { get_communications: { isError: true } },
    });
    await app.getByRole("button", { name: "Visa fler" }).click();
    const alert = app.getByRole("alert");
    await expect(alert).toContainText("Det gick inte att hämta fler.");
    const retry = alert.getByRole("button", { name: "Försök igen" });
    const target = await effectiveTargetSize(retry);
    expect(target!.height).toBeGreaterThanOrEqual(44);
    await retry.scrollIntoViewIfNeeded();
    await settled(app);
    if (SHOTS)
      await page.screenshot({ path: `${SHOTS}/more-failed-${width}.png` });
    await setHostReply(page, "get_communications", ok(queue));
    await retry.click();
    await expect(alert).toBeHidden();
    await expect(app.getByRole("button", { name: "Visa fler" })).toBeHidden();
    const asked = (await simulatedHostState(page)).calls.filter(
      (call) => call.name === "get_communications",
    );
    expect(asked.map((call) => call.arguments)).toEqual([
      { states: ["open"] },
      { states: ["open"] },
    ]);
  });

for (const width of [390, 1200])
  test(`a matter that goes to the trash leaves no reply to decide about (${width} px)`, async ({
    page,
  }) => {
    const app = await openReply(page, "approved", {
      width,
      height: 844,
    });
    await setHostReply(page, "get_communication_item", {
      isError: true,
      structuredContent: { code: "not_found" },
    });
    await setHostReply(
      page,
      "poll_communications",
      ok({ ...calmPoll(), cursor: "cursor-2", removed: [ids.a] }),
    );
    await expect(app.getByText("Ärendet ligger i papperskorgen")).toBeVisible({
      timeout: 15_000,
    });
    await expect(app.locator(".comm-draft")).toHaveCount(0);
    await expect(app.getByText(/24 timmar/)).toHaveCount(0);
    await settled(app);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/trashed-${width}.png` });
    await app.getByRole("button", { name: "Till listan" }).click();
    await expect(app.getByText("Ärendet ligger i papperskorgen")).toBeHidden();
  });

for (const width of [320, 390])
  test(`the reply reads at 200 % text (${width} px)`, async ({ page }) => {
    const app = await openReply(page, "ready", { width, height: 844 });
    await app.locator("html").evaluate((root) => {
      root.style.fontSize = "200%";
    });
    await settled(app);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/text200-${width}.png` });
    // At 320 the room strip's own name is wider than the frame at this size; that is the shell's, not the reply's.
    await fitsWidth(app, width > 320);
    const approve = app.getByRole("button", {
      name: "Godkänn utkast",
      exact: true,
    });
    await approve.scrollIntoViewIfNeeded();
    await expect(approve).toBeInViewport();
    if (SHOTS)
      await page.screenshot({ path: `${SHOTS}/text200-${width}-end.png` });
  });

for (const name of ["approved", "uncertain", "failed", "sent"] as const)
  test(`the draft's card in the matter says its state, ${name} (390 px)`, async ({
    page,
  }) => {
    const app = await openReply(page, name, { width: 390, height: 844 });
    await app
      .getByRole("button", { name: /^Tillbaka/ })
      .first()
      .click();
    const card = app.locator("button.comm-draft-card");
    await expect(card).toHaveAttribute("data-form", name);
    await settled(app);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-${name}.png` });
  });
