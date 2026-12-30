import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FrameLocator } from "@playwright/test";
import { ok } from "./communications-fixtures";
import {
  attempt,
  fitsWidth,
  from,
  matter,
  openReplyOf,
  draftOf,
  type Case,
  readThrough,
} from "./communications-reply";
import {
  effectiveTargetSizes,
  setHostReply,
  settled,
  simulatedHostState,
  type AppLocale,
} from "./mcp-host-fixture";

// The files that go with a reply, what approving it allows, and a reply saved as a draft at the service (ADR-015, the
// amendment of 2026-12-23), on the SIMULATED host. Synthetic data only; every answer is a fixture. This is not a run in
// a real Claude host or on Android. COMM_SHOTS=<dir> writes the screenshots of the visual check.

const SHOTS = process.env.COMM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const file = (file_name: string, overrides: Record<string, unknown> = {}) => ({
  file_name,
  media_type: "application/pdf",
  size_bytes: 1_240_000,
  sha256: "b".repeat(64),
  ...overrides,
});
const LONG =
  "Underlag till styrelsens beslut om höstens upphandling av lokal, möbler och förtäring (reviderat efter mötet).pdf";
const gmailDraft = (locale: AppLocale) => ({
  label: "Anna, e-post",
  provider: "gmail",
  account_label: locale === "sv" ? "Privat" : "Personal",
  delivery_mode: "provider_draft",
});
const DRAFT_URL = "https://mail.google.com/mail/u/0/#drafts/x1";
const saved = attempt({
  outcome: "drafted",
  evidence: "agent_reported",
  outcome_at: from(-60),
  drafted_at: from(-60),
  message: {
    provider: "google_gmail",
    kind: "mail",
    account_ref: null,
    external_id: "x1",
    instance_ref: null,
    url: DRAFT_URL,
  },
});

const CASES = {
  files: {
    draft: {
      attachments: [
        file("Beställning höst.pdf"),
        file(LONG, { sha256: null, size_bytes: 412_000 }),
        file("חשבונית.pdf", { size_bytes: 88_000 }),
      ],
    },
    decisions: ["approve"],
  },
  ten: {
    draft: {
      attachments: Array.from({ length: 10 }, (_, at) =>
        file(`Bilaga ${at + 1} till beställningen.pdf`),
      ),
    },
    decisions: ["approve"],
  },
  draftmode: {
    draft: {
      destination: gmailDraft("sv"),
      attachments: [file("Beställning höst.pdf")],
    },
    decisions: ["approve"],
  },
  swapped: {
    draft: {
      attachments: [file("Beställning höst.pdf"), file("Karta.png")],
      approval_withdrawn_at: from(-8),
      approval_withdrawn_fields: ["attachments"],
      approval_withdrawn_attachments: {
        added: ["Beställning höst.pdf", "Karta.png"],
        removed: ["Beställning höst.pdf", "Gammal offert.pdf"],
      },
    },
    decisions: ["approve"],
  },
  update: { draft: { approval_requires: "shows_v4" }, decisions: [] },
  approved: {
    draft: {
      state: "approved",
      approval_expires_at: from(1_380),
      destination: gmailDraft("sv"),
      attachments: [file("Beställning höst.pdf")],
    },
    decisions: ["revoke"],
  },
  drafted: {
    draft: {
      state: "provider_draft",
      destination: gmailDraft("sv"),
      attachments: [file("Beställning höst.pdf")],
      deliveries: [saved],
    },
  },
  draftederased: {
    draft: {
      state: "provider_draft",
      destination: gmailDraft("sv"),
      body: "",
      body_erased_at: from(-30),
      deliveries: [{ ...saved, drafted_at: from(-1_500) }],
    },
  },
  discarded: {
    draft: {
      state: "failed",
      destination: gmailDraft("sv"),
      body: "",
      body_erased_at: from(-30),
      deliveries: [
        {
          ...saved,
          outcome: "failed",
          error_code: "draft_discarded",
          evidence: "source_verified",
        },
      ],
    },
  },
  toolarge: {
    draft: {
      state: "failed",
      attachments: [file("Ritningar.pdf", { size_bytes: 41_000_000 })],
      deliveries: [
        attempt({
          outcome: "failed",
          error_code: "attachment_too_large",
          evidence: "agent_reported",
        }),
      ],
    },
    decisions: ["reopen"],
  },
  written: { draft: { state: "editing", attachments: [file(LONG)] } },
  editing: {
    draft: { state: "editing", attachments: [file("Beställning höst.pdf")] },
  },
} satisfies Record<string, Case>;

const approve = (app: FrameLocator) =>
  app.getByRole("button", { name: /^(Godkänn|Approve) / });

/** Two views that between them hold the narrow and the wide layout, both themes and both languages. */
const VIEWS = [
  { width: 320, theme: "light", locale: "sv" },
  { width: 900, theme: "dark", locale: "en" },
] as const;

for (const name of Object.keys(CASES) as (keyof typeof CASES)[])
  for (const { width, theme, locale } of VIEWS)
    test(`the reply, ${name} (${width} px, ${theme}, ${locale})`, async ({
      page,
    }) => {
      const app = await openReplyOf(page, CASES[name], {
        width,
        height: 844,
        theme,
        locale,
      });
      await fitsWidth(app);
      expect(
        await app.locator(".sk-btn--primary:visible").count(),
      ).toBeLessThanOrEqual(1);
      const targets = await effectiveTargetSizes(
        app.locator(
          ".comm-draft button:visible, .comm-draft summary:visible, .comm-draft a:visible",
        ),
      );
      for (const size of targets)
        expect(size.height).toBeGreaterThanOrEqual(44);
      if (SHOTS) {
        const shot = `${SHOTS}/${name}-${width}-${theme}-${locale}`;
        await page.screenshot({ path: `${shot}.png` });
        await app
          .locator(".comm-draft__actions, .comm-draft__files")
          .last()
          .evaluate((node) => node.scrollIntoView({ block: "end" }));
        await page.screenshot({ path: `${shot}-end.png` });
      }
      const found = await new AxeBuilder({ page })
        .include("iframe")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(found.violations.map((one) => one.id)).toEqual([]);
    });

test("the room says what it shows, and approves a draft at the service as just that", async ({
  page,
}) => {
  const app = await openReplyOf(page, CASES.draftmode, {
    width: 390,
    height: 844,
    replies: {
      decide_communication_draft: ok({
        outcome: "updated",
        draft: draftOf(CASES.approved, "sv"),
      }),
    },
  });
  await expect(app.getByRole("button", { name: /skicka/i })).toHaveCount(0);
  await setHostReply(
    page,
    "get_communication_item",
    matter(CASES.approved, "sv"),
  );
  await readThrough(app);
  await page.waitForTimeout(700);
  await app
    .getByRole("button", { name: "Godkänn att lägga som utkast", exact: true })
    .click();
  await expect(app.locator(".comm-draft__meta")).toHaveText(
    /^Godkänt som utkast · Inte sparat än · gäller till /,
  );
  const { calls } = await simulatedHostState(page);
  const declared = calls.filter((call) =>
    ["get_communication_item", "decide_communication_draft"].includes(
      call.name,
    ),
  );
  expect(declared.length).toBeGreaterThanOrEqual(2);
  for (const call of declared)
    expect(call.arguments).toMatchObject({ shows_digest: "v3" });
});

test("a refusal for an app that is too old takes the button away and does not say to try again", async ({
  page,
}) => {
  const app = await openReplyOf(page, CASES.files, {
    width: 390,
    height: 844,
    replies: {
      decide_communication_draft: {
        isError: true,
        structuredContent: {
          code: "conflict",
          reason: "client_update_required",
        },
      },
    },
  });
  await readThrough(app);
  await page.waitForTimeout(700);
  await approve(app).click();
  await expect(app.getByText("Appen behöver uppdateras.")).toBeVisible();
  await expect(approve(app)).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Försök igen" })).toHaveCount(0);
  await expect(app.getByText("Inget godkändes", { exact: true })).toHaveCount(
    0,
  );
});

test("ten files are read on the way to the approval, with the decision in view all along", async ({
  page,
}) => {
  const app = await openReplyOf(page, CASES.ten, { width: 390, height: 844 });
  const decision = app.getByRole("group", { name: "Ditt beslut" });
  await expect(decision).toContainText("10 bilagor");
  // The decision is in view the whole way; it approves only once the last file has been.
  const on = app.getByRole("button", { name: "Läs vidare", exact: true });
  await expect(on).toBeInViewport();
  await expect(approve(app)).toHaveCount(0);
  await readThrough(app);
  await expect(approve(app)).toBeInViewport();
  await expect(app.locator(".comm-file").last()).toBeInViewport();
});

test("a long name keeps its ending in view and opens in full", async ({
  page,
}) => {
  // While the draft is written; under review every name stands whole (communications-read-mcp-app.spec.ts).
  const app = await openReplyOf(page, CASES.written, {
    width: 320,
    height: 844,
  });
  const row = app.locator(".comm-file");
  await expect(row.locator("summary .comm-file__ending")).toHaveText(".pdf");
  await row.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(row.locator("[data-whole-name]")).toHaveText(LONG);
  await fitsWidth(app);
});

test("a name in letters that run from right to left still ends with its ending, at the right", async ({
  page,
}) => {
  const app = await openReplyOf(page, CASES.files, { width: 320, height: 844 });
  const other = app.locator(".comm-file").nth(2);
  const stem = await other.locator("bdi").first().boundingBox();
  const ending = await other.locator("bdi").last().boundingBox();
  expect(ending!.x).toBeGreaterThanOrEqual(stem!.x + stem!.width - 1);
});

test("a discarded reply whose text is erased can be put aside", async ({
  page,
}) => {
  const app = await openReplyOf(page, CASES.discarded, {
    width: 390,
    height: 844,
    replies: {
      save_communication_draft: ok({
        outcome: "updated",
        draft: { ...draftOf(CASES.discarded, "sv"), state: "cancelled" },
      }),
    },
  });
  await expect(app.getByText("Utkastet i Gmail kastades")).toBeVisible();
  await expect(
    app.getByRole("button", { name: /^(Öppna|Granska) utkastet igen$/ }),
  ).toHaveCount(0);
  await app.getByRole("button", { name: "Kasta utkastet" }).last().click();
  await app.getByRole("button", { name: "Kasta", exact: true }).click();
  await expect
    .poll(async () =>
      (await simulatedHostState(page)).calls
        .filter((call) => call.name === "save_communication_draft")
        .map((call) => call.arguments?.state),
    )
    .toEqual(["cancelled"]);
});

for (const name of ["files", "draftmode", "drafted"] as const)
  for (const width of [320, 390])
    test(`the reply reads at 200 % text, ${name} (${width} px)`, async ({
      page,
    }) => {
      const app = await openReplyOf(page, CASES[name], { width, height: 844 });
      await app.locator("html").evaluate((root) => {
        root.style.fontSize = "200%";
      });
      await settled(app);
      // At 320 the room strip's own name is wider than the frame at this size; that is the shell's, not the reply's.
      await fitsWidth(app, width > 320);
      const last = app.locator(".comm-draft__actions button").last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      if (SHOTS)
        await page.screenshot({
          path: `${SHOTS}/text200-${name}-${width}.png`,
        });
    });
