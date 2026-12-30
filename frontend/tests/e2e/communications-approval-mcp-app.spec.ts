import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import {
  calmPoll,
  draftSummary,
  ids,
  ok,
  openCommunications,
  queue,
  rows,
} from "./communications-fixtures";
import {
  attempt,
  draftOf,
  fitsWidth,
  from,
  matter,
  openReplyOf,
  THREAD,
  type Case,
  type ReplyView,
  readThrough,
} from "./communications-reply";
import {
  effectiveTargetSize,
  settled,
  setHostReply,
  simulatedHostState,
} from "./mcp-host-fixture";

// The owner's view of a reply to approve (issue #61, ADR-015) on the SIMULATED host: the reply as it goes, the decision
// and every state after it. Synthetic data only; every answer is a fixture. This is not a run in a real Claude host or on
// Android. COMM_SHOTS=<dir> writes the screenshots of the visual check.

const SHOTS = process.env.COMM_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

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

/** The reply of one case, open. */
const openReply = (
  page: Page,
  name: keyof typeof CASES,
  options: ReplyView,
): Promise<FrameLocator> => openReplyOf(page, CASES[name], options);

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
  await readThrough(app);
  // What is approved has been in view to its last line, and the decision stands clear of it.
  const approve = app.getByRole("button", {
    name: "Godkänn att skicka",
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
    /^Godkänt att skicka · Inte skickat än · gäller till /,
  );
  await expect(
    app.getByRole("button", { name: "Återkalla godkännandet" }),
  ).toBeVisible();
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
  await readThrough(app);
  await page.waitForTimeout(700);
  await app
    .getByRole("button", { name: "Godkänn att skicka", exact: true })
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
  await readThrough(app);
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
    name: "Godkänn att skicka",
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
  // Another text stands where the reply was: it is read anew, and not approved until the owner has said they saw it.
  await readThrough(app);
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  await settled(app);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/changed-390.png` });
  await app.getByRole("button", { name: "Jag har sett ändringen" }).click();
  await expect(approve).not.toHaveAttribute("aria-disabled");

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
    await fitsWidth(app);
    // The letter has the whole screen at this size: the decision stands under it, and still asks for all of it.
    await expect(
      app.getByRole("button", { name: "Läs vidare", exact: true }),
    ).toBeVisible();
    await readThrough(app);
    const approve = app.getByRole("button", {
      name: "Godkänn att skicka",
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
    // What the reply answers names its matter, and leads there.
    await app.locator("button.comm-context__matter").click();
    const card = app.locator("button.comm-draft-card");
    await expect(card).toHaveAttribute("data-form", name);
    await settled(app);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-${name}.png` });
  });
