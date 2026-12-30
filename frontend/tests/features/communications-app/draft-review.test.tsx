import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DraftCard } from "@/features/communications-app/draft-card";
import { openDraft } from "@/features/communications-app/server-draft";
import {
  hiddenIn,
  withoutHidden,
} from "@/features/communications-app/hidden-text";
import {
  communicationsEn,
  communicationsSv,
  type CommunicationsLabels,
} from "@/features/communications-app/labels";
import { recipientsIn } from "@/features/communications-app/use-head-form";
import type { Draft } from "@/features/communications-app/transport";
import { layLetter, letterInView } from "../../helpers/in-view";
import { delivery, draftRecord, TARGET } from "./draft-fixtures";
import {
  ALL,
  MATTER,
  button,
  item,
  openApproval,
  settle,
  show,
  user,
} from "./review-harness";

// The reply as the owner reads it before approving, and every state after it (ADR-015 §3, §4), in jsdom. Synthetic text.

const ZERO_WIDTH = String.fromCodePoint(0x200b);
const REVERSED = String.fromCodePoint(0x202e);

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date("2026-12-11T09:30:00Z"),
  });
  letterInView();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the reply before it is approved", () => {
  it("shows every recipient, the service and account, the subject, the thread and the whole text before the button", () => {
    const body = `Rad ett\n\n${"Lång text. ".repeat(400)}\nSista raden.`;
    show({ body });
    const letter = document.querySelector(".comm-letter") as HTMLElement;
    for (const text of [
      "Anna Andersson",
      "anna@example.org",
      "styrelsen@example.org",
      "Gmail · Privat",
      "Offerten",
    ])
      expect(within(letter).getByText(text)).toBeTruthy();
    // Two recipients: the count is said, and a name stands over its address without the brackets.
    expect(within(letter).getByText("Till (2)")).toBeTruthy();
    expect(letter.querySelector(".comm-letter__who")?.textContent).toBe(
      "Anna Anderssonanna@example.org",
    );
    expect(letter.textContent).not.toContain("<anna@example.org>");
    expect(within(letter).getByRole("link").textContent).toBe(
      "Tråden om offerten",
    );
    expect(letter.querySelector("[data-draft-body]")?.textContent).toBe(body);
    const approve = button("Godkänn att skicka");
    expect(
      letter.compareDocumentPosition(approve) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText(/^Inget skickas nu\./)).toBeTruthy();
  });

  it("never shows the writer's own label as the recipient once a service is named", () => {
    show({
      destination: {
        label: "Chefen",
        provider: "gmail",
        account_label: null,
        delivery_mode: "send",
      },
    });
    expect(screen.queryByText(/Chefen/)).toBeNull();
    expect(screen.getByText("Gmail · kontot är inte angivet")).toBeTruthy();
  });

  it("shows the id and the account of the matter's own thread too, on one line and without a warning", () => {
    show();
    const id = screen.getByText(TARGET.external_id);
    expect(id.tagName).toBe("BDI");
    // Folded under "Tråddetaljer"; the line says the matter's own thread first.
    expect(id.closest("details")?.querySelector("summary")?.textContent).toBe(
      "Tråddetaljer",
    );
    expect(id.closest(".comm-letter__id")?.textContent).toBe(
      "Ärendets tråd · Id: thread-17 · Konto: privat",
    );
    expect(screen.queryByText(/annan tråd/)).toBeNull();
  });

  it("warns about a reply to another thread though its link is the matter's, and shows link, id, account and instance in full", () => {
    const target = {
      ...TARGET,
      external_id: "thread-99",
      account_ref: "annan@example.org",
      instance_ref: "arbetsyta-2",
      is_matter_thread: false,
    };
    show({ reply_target: target });
    expect(screen.queryByText(/Ärendets tråd/)).toBeNull();
    expect(
      screen.getByText("Svaret går till en annan tråd än ärendets"),
    ).toBeTruthy();
    for (const value of [
      target.url,
      target.external_id,
      target.account_ref,
      target.instance_ref,
    ])
      expect(screen.getByText(value!).tagName).toBe("BDI");
  });

  it("does not call it the matter's thread when the server is too old to say", () => {
    const target: Partial<typeof TARGET> = { ...TARGET };
    delete target.is_matter_thread;
    show({ reply_target: target as typeof TARGET });
    expect(screen.queryByText(/Ärendets tråd/)).toBeNull();
    expect(
      screen.getByText("Svaret går till en annan tråd än ärendets"),
    ).toBeTruthy();
  });

  it("says that the matter has no thread of its own to compare with", () => {
    show(
      { reply_target: { ...TARGET, is_matter_thread: false } },
      { around: { item: item({ source_reference: null }) } },
    );
    expect(
      screen.getByText("Ärendet har ingen egen tråd att jämföra med"),
    ).toBeTruthy();
  });

  it("says that a reply without a message to answer goes as a new one", () => {
    show({ reply_target: null });
    expect(screen.getByText("Nytt meddelande, inte ett svar")).toBeTruthy();
    expect(screen.queryByText(/annan tråd/)).toBeNull();
  });

  it("approves on one tap, but not on one that comes as the text changes", async () => {
    const { api } = show();
    await user().click(button("Godkänn att skicka"));
    expect(api.decide).not.toHaveBeenCalled();
    await settle();
    await user().click(button("Godkänn att skicka"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("approve");
  });

  it("holds the button, with the focus on it, while the copy is old or the choice is on its way", async () => {
    const { api, update } = show();
    await settle();
    button("Godkänn att skicka").focus();
    update({ stale: true });
    await user().click(button("Godkänn att skicka"));
    expect(button("Godkänn att skicka").getAttribute("aria-disabled")).toBe(
      "true",
    );
    update({ deciding: "approve" });
    await user().click(button("Godkänner…"));
    expect(document.activeElement).toBe(button("Godkänner…"));
    expect(api.decide).not.toHaveBeenCalled();
  });

  it("says that the latest could not be read, offers to try again and approves nothing", async () => {
    const onReload = vi.fn();
    const { api } = show({}, { around: { behind: true, onReload } });
    await settle();
    // Nothing of an old copy is taken as read, so there is nothing to approve either.
    expect(button("Läs vidare")).toHaveAttribute("aria-disabled", "true");
    await user().click(button("Läs vidare"));
    expect(api.decide).not.toHaveBeenCalled();
    await user().click(button("Försök igen"));
    expect(onReload).toHaveBeenCalledOnce();
  });

  it.each([
    [
      communicationsSv,
      "Oklart om godkännandet registrerades",
      "Kontakten med Sidekick bröts efter bekräftelsen.",
      "Kontrollera status",
    ],
    [
      communicationsEn,
      "Unclear whether the approval was recorded",
      "The connection to Sidekick broke after you confirmed.",
      "Check status",
    ],
  ] as const)(
    "says an approval whose answer was lost is unclear, and offers to check, never to approve or edit again (%#)",
    async (labels, title, body, check) => {
      const { api } = show(
        {},
        {
          labels,
          editor: { refused: "approve" },
          uncertain: openApproval(),
        },
      );
      await settle();
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(body)).toBeTruthy();
      expect(screen.queryByText(labels.retry)).toBeNull();
      expect(screen.queryByText(labels.approval.approveFailed)).toBeNull();
      await user().click(button(labels.mode.send.approve));
      expect(api.decide).not.toHaveBeenCalled();
      expect(button(labels.backToEditing).getAttribute("aria-disabled")).toBe(
        "true",
      );
      await user().click(button(check));
      expect(api.checkDecision).toHaveBeenCalledOnce();
    },
  );

  it("says a check that found nothing recorded is safe to try again, and sends the same choice again", async () => {
    const { api } = show(
      {},
      {
        editor: { refused: "approve" },
        uncertain: openApproval("not_done"),
      },
    );
    await settle();
    expect(screen.getByText("Inte genomfört")).toBeTruthy();
    expect(
      screen.getByText("Det gick inte igenom. Det är säkert att försöka igen."),
    ).toBeTruthy();
    expect(screen.queryByText("Kontrollera status")).toBeNull();
    await user().click(button("Försök igen"));
    expect(api.retryDecision).toHaveBeenCalledOnce();
    expect(api.decide).not.toHaveBeenCalled();
  });

  it("says a check that found the choice still being saved, and offers to check again", async () => {
    const { api } = show(
      {},
      {
        editor: { refused: "approve" },
        uncertain: openApproval("in_progress"),
      },
    );
    await settle();
    expect(screen.getByText("Sparas fortfarande …")).toBeTruthy();
    await user().click(button("Kontrollera status"));
    expect(api.checkDecision).toHaveBeenCalledOnce();
  });

  it.each([
    [
      communicationsSv,
      "Mottagare: Kim Berg (kim@example.org) lades till. Mottagare: board@example.org togs bort. Ändrat också: texten. Läs utkastet och godkänn igen.",
      "Ny mottagare",
      "Borttagen",
    ],
    [
      communicationsEn,
      "Recipient added: Kim Berg (kim@example.org). Recipient removed: board@example.org. Also changed: the text. Read the draft and approve again.",
      "New recipient",
      "Removed",
    ],
  ] as const)(
    "names who was added and removed since the approval when this screen held the approved copy (%#)",
    (labels, body, added, removed) => {
      show(
        {
          recipients: ["anna@example.org", "Kim Berg <kim@example.org>"],
          approval_withdrawn_at: "2026-12-11T09:12:00Z",
          approval_withdrawn_fields: ["recipients", "body"],
        },
        {
          labels,
          editor: {
            approvedRecipients: ["anna@example.org", "board@example.org"],
          },
        },
      );
      expect(screen.getByText(body)).toBeTruthy();
      const letter = document.querySelector(".comm-letter") as HTMLElement;
      const marked = [...letter.querySelectorAll("[data-mark]")].map((one) => [
        one.getAttribute("data-mark"),
        one.textContent,
      ]);
      expect(marked).toEqual([
        ["added", `${added}Kim Bergkim@example.org`],
        ["removed", `${removed}board@example.org`],
      ]);
      // The removed one is struck through and not counted among those the reply goes to.
      expect(letter.querySelector("[data-mark=removed] del")).toBeTruthy();
      expect(letter.querySelector("dt")?.textContent).toMatch(/\(2\)/);
    },
  );

  it("says Sent only once the service was checked", () => {
    show({
      state: "sent",
      closed_at: "2026-12-11T09:05:00Z",
      deliveries: [
        delivery({
          outcome: "sent",
          evidence: "source_verified",
          outcome_at: "2026-12-11T09:05:00Z",
        }),
      ],
    });
    expect(
      document.querySelector(".comm-draft__meta strong")?.textContent,
    ).toBe("Skickat");
  });

  it.each([
    [
      communicationsSv,
      "declined",
      "status",
      "Inte bekräftat. Inget har ändrats.",
    ],
    [
      communicationsSv,
      "no_lock",
      "alert",
      "Telefonen saknar skärmlås. Lägg in ett för att kunna bekräfta.",
    ],
    [
      communicationsEn,
      "declined",
      "status",
      "Not confirmed. Nothing was changed.",
    ],
  ] as const)(
    "says its own sentence, not the generic refusal, when the phone's confirmation gave no yes (%#)",
    (labels, confirmation, role, sentence) => {
      show({}, { labels, editor: { confirmation } });
      const note = screen.getByText(sentence);
      expect(note.getAttribute("role")).toBe(role);
      expect(note.getAttribute("data-refusal")).toBe(confirmation);
      expect(screen.queryByText(labels.approval.approveFailed)).toBeNull();
    },
  );

  it("names who was added and removed from the server's own trace after a reload, with nothing held on this screen", () => {
    show(
      {
        recipients: ["anna@example.org", "Kim Berg <kim@example.org>"],
        approval_withdrawn_at: "2026-12-11T09:12:00Z",
        approval_withdrawn_fields: ["recipients"],
        approval_withdrawn_recipients: {
          added: ["Kim Berg <kim@example.org>"],
          removed: ["board@example.org"],
        },
      },
      { labels: communicationsEn },
    );
    expect(
      screen.getByText(
        "Recipient added: Kim Berg (kim@example.org). Recipient removed: board@example.org. Read the draft and approve again.",
      ),
    ).toBeTruthy();
    const letter = document.querySelector(".comm-letter") as HTMLElement;
    expect(
      [...letter.querySelectorAll("[data-mark]")].map((one) =>
        one.getAttribute("data-mark"),
      ),
    ).toEqual(["added", "removed"]);
  });

  it.each([
    [
      communicationsSv,
      "Mottagarna har ändrats, och det går inte att visa vilka. Kontrollera mottagaren innan du godkänner igen.",
      ["anna@example.org"],
    ],
    [
      communicationsEn,
      "The recipients have changed, and it isn’t possible to show which. Check the recipient before you approve again.",
      ["anna@example.org"],
    ],
    [
      communicationsEn,
      "The recipients have changed, and it isn’t possible to show which. Check all 3 recipients before you approve again.",
      ["anna@example.org", "kim@example.org", "board@example.org"],
    ],
  ] as const)(
    "says honestly that the recipients changed when it cannot say which, and sends the owner to check them all (%#)",
    (labels, body, recipients) => {
      show(
        {
          recipients: [...recipients],
          approval_withdrawn_at: "2026-12-11T09:12:00Z",
          approval_withdrawn_fields: ["recipients"],
        },
        { labels },
      );
      expect(screen.getByText(body)).toBeTruthy();
    },
  );

  it.each([
    [
      communicationsSv,
      {
        approval_withdrawn_recipients: {
          added: ["Kim Berg <kim@example.org>"],
          removed: [],
        },
      },
      "Till 3 mottagare · 1 ny: Kim Berg (kim@example.org)",
    ],
    [
      communicationsSv,
      {
        approval_withdrawn_recipients: {
          added: ["Kim Berg <kim@example.org>", "lena@example.org"],
          removed: ["board@example.org"],
        },
      },
      "Till 3 mottagare · 2 nya: Kim Berg (kim@example.org) och lena@example.org · 1 borttagen: board@example.org",
    ],
    [communicationsSv, {}, "Till 3 mottagare · ändrade sedan du godkände"],
    [
      communicationsEn,
      {
        approval_withdrawn_recipients: {
          added: ["Kim Berg <kim@example.org>"],
          removed: [],
        },
      },
      "To 3 recipients · 1 new: Kim Berg (kim@example.org)",
    ],
    [
      communicationsEn,
      {
        approval_withdrawn_recipients: {
          added: ["lena@example.org"],
          removed: ["board@example.org"],
        },
      },
      "To 3 recipients · 1 new: lena@example.org · 1 removed: board@example.org",
    ],
    [communicationsEn, {}, "To 3 recipients · changed since you approved"],
  ] satisfies [CommunicationsLabels, Partial<Draft>, string][])(
    "sums up what approving again covers right before the hint and the buttons (%#)",
    (labels, trace, line) => {
      show(
        {
          recipients: [
            "anna@example.org",
            "kim@example.org",
            "lena@example.org",
          ],
          approval_withdrawn_at: "2026-12-11T09:12:00Z",
          approval_withdrawn_fields: ["recipients"],
          ...trace,
        },
        { labels },
      );
      const summary = screen.getByText(line);
      expect(summary.tagName).toBe("P");
      expect(summary.getAttribute("role")).toBeNull();
      // The line stands directly before the hint, which stands before the buttons.
      const hint = summary.nextElementSibling as HTMLElement;
      expect(hint.className).toContain("comm-hint");
      expect(hint.textContent).toContain(
        labels.mode.send
          .approveAgainHint({ connection: "", service: "", files: 0 })
          .slice(0, 12),
      );
      const approve = button(labels.mode.send.approveAgain);
      expect(
        hint.compareDocumentPosition(approve) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    },
  );

  it("sums up other changed parts alone when the recipients did not change", () => {
    show({
      approval_withdrawn_at: "2026-12-11T09:12:00Z",
      approval_withdrawn_fields: ["body"],
    });
    const summary = screen.getAllByText("Ändrat sedan du godkände: texten.");
    expect(summary.some((one) => one.className.includes("comm-hint"))).toBe(
      true,
    );
  });

  it("gives no summary line while no approval has been taken", () => {
    show({ recipients: ["anna@example.org", "kim@example.org"] });
    expect(
      document.querySelector(".comm-draft__foot")?.textContent,
    ).not.toMatch(/Till 2 mottagare/);
  });

  it("says when the text is another than the one last seen", () => {
    show({}, { editor: { notice: "changed" } });
    expect(screen.getByText("Läs det igen innan du godkänner.")).toBeTruthy();
  });

  it.each([
    [
      communicationsSv,
      "Granska igen",
      "Mottagarna har ändrats, och det går inte att visa vilka. Kontrollera alla 2 mottagarna innan du godkänner igen. Ändrat också: texten.",
      "Till (2) · ändrat",
    ],
    [
      communicationsEn,
      "Review again",
      "The recipients have changed, and it isn’t possible to show which. Check all 2 recipients before you approve again. Also changed: the text.",
      "To (2) · changed",
    ],
  ] as const)(
    "says a change took the approval from the server's mark alone, names what changed and marks it, before Approve (%#)",
    (labels, state, body, mark) => {
      // A fresh read, as after a reload or on the phone: nothing seen on this screen, only what the server keeps.
      show(
        {
          approval_withdrawn_at: "2026-12-11T09:12:00Z",
          approval_withdrawn_fields: ["body", "recipients"],
        },
        { labels },
      );
      const meta = document.querySelector(".comm-draft__meta");
      expect(meta?.querySelector("strong")?.textContent).toBe(state);
      // When the change took it, not who wrote last.
      expect(meta?.textContent).toMatch(
        new RegExp(`^${state} · (ändrat|changed) \\d\\d[:.]\\d\\d$`),
      );
      expect(screen.getByText(labels.approval.withdrawn)).toBeTruthy();
      expect(screen.getByText(body)).toBeTruthy();
      const letter = document.querySelector(".comm-letter") as HTMLElement;
      const changed = letter.querySelectorAll("[data-changed] > dt");
      expect([...changed].map((one) => one.textContent)).toEqual([mark]);
      // Approving again is still possible, and only after the whole letter.
      // A new decision, not the old one: the button says "again".
      const approve = button(labels.mode.send.approveAgain);
      expect(
        letter.compareDocumentPosition(approve) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    },
  );

  it("adds what this screen saw change after the change that took the approval", () => {
    show(
      {
        approval_withdrawn_at: "2026-12-11T09:12:00Z",
        approval_withdrawn_fields: ["recipients"],
      },
      { editor: { changes: ["subject"] } },
    );
    expect(
      screen.getByText(
        "Mottagarna har ändrats, och det går inte att visa vilka. Kontrollera alla 2 mottagarna innan du godkänner igen. Ändrat också: ämnet.",
      ),
    ).toBeTruthy();
    const letter = document.querySelector(".comm-letter") as HTMLElement;
    const changed = letter.querySelectorAll("[data-changed] > dt");
    expect([...changed].map((one) => one.textContent)).toEqual([
      "Till (2) · ändrat",
      "Ämne · ändrat",
    ]);
  });

  it("says nothing of a lost approval without the server's mark, even when this screen saw the text change", () => {
    // A change of a draft that was not approved when it came: the server keeps no mark, so no "Review again".
    show({ state: "editing" }, { editor: { changes: ["text"] } });
    expect(
      document.querySelector(".comm-draft__meta")?.textContent,
    ).not.toMatch(/Granska igen/);
    expect(screen.queryByText(communicationsSv.approval.withdrawn)).toBeNull();
  });

  it("says the approval ran out with a clock, not a tick, and asks for it again", () => {
    show({ approval_lapsed_at: "2026-12-11T08:20:00Z" });
    const meta = document.querySelector(".comm-draft__meta");
    expect(meta?.textContent).toBe("Behöver godkännas igen");
    expect(
      screen.getByText(/^Det gällde till .*09:20\. Inget skickades\./),
    ).toBeTruthy();
  });

  it("explains hidden characters by name and asks Claude to rewrite, in place of Approve", async () => {
    const { sendMessage } = show(
      { body: `Hej${ZERO_WIDTH} Anna${REVERSED}` },
      { decisions: [] },
    );
    expect(
      screen.queryByRole("button", { name: "Godkänn att skicka" }),
    ).toBeNull();
    expect(screen.getByText("Texten innehåller osynliga tecken")).toBeTruthy();
    expect(screen.getByText(/U\+200B, U\+202E/)).toBeTruthy();
    expect(screen.queryByText(/stöder det inte/)).toBeNull();
    await settle();
    await user().click(button("Be Claude skriva om"));
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      communicationsSv.approval.askRewriteText,
    );
  });

  it("says what is missing, and that a resolved matter must be opened first", () => {
    show({
      destination: {
        label: "Anna",
        provider: null,
        account_label: null,
        delivery_mode: "send",
      },
      recipients: [],
      reply_target: null,
    });
    expect(
      screen.getByText("Kan inte godkännas än. Saknas: tjänst och mottagare."),
    ).toBeTruthy();
    cleanup();
    show({}, { around: { item: item({ state: "resolved" }) } });
    expect(screen.getByText(/^Ärendet är löst\./)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Godkänn att skicka" }),
    ).toBeNull();
  });

  it("says so when the host or the connection gives no way to approve", () => {
    show({}, { decisions: [] });
    expect(screen.getByText(/^Det går inte att godkänna här\./)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Godkänn att skicka" }),
    ).toBeNull();
  });
});

describe("what the owner has had in view", () => {
  const decide = () =>
    document.querySelector<HTMLButtonElement>(".comm-decide > button")!;
  const LINES = "Ett\nTvå\nTre\nFyra\nFem\nSex";

  it("leads on through the letter until every recipient, line and file has been in view, and only then approves", async () => {
    const { scrollTo, into } = layLetter();
    const { api } = show({ body: LINES });
    const parts = document.querySelectorAll("[data-see]").length;
    expect(parts).toBeGreaterThan(8);
    await settle();
    expect(decide().textContent).toBe("Läs vidare");
    await user().click(decide());
    expect(into).toHaveBeenCalledOnce();
    expect(api.decide).not.toHaveBeenCalled();
    scrollTo(0);

    // Straight to the end: what lies between has not been seen.
    scrollTo((parts - 1) * 100);
    expect(decide().textContent).toBe("Läs vidare");
    for (let by = 0; by <= parts * 100; by += 300) scrollTo(by);
    expect(decide().textContent).toBe("Godkänn att skicka");
    // The second tap of a double tap on "Read on" is not an approval.
    await user().click(decide());
    expect(api.decide).not.toHaveBeenCalled();
    await settle();
    await user().click(decide());
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("approve");
  });

  it("leads on inside a paragraph taller than the screen, a screen at a time, to its end", async () => {
    const long = "En lång rad. ".repeat(200);
    layLetter((part) => (part.textContent?.startsWith("En lång") ? 2400 : 20));
    show({ body: `${long}\nHälsningar` });
    await settle();
    let presses = 0;
    while (decide().textContent === "Läs vidare" && presses < 12) {
      await user().click(decide());
      presses += 1;
    }
    expect(decide().textContent).toBe("Godkänn att skicka");
    expect(presses).toBeGreaterThan(4);
  });

  it("does not take the first and the last line of a tall paragraph for all of it", () => {
    const { scrollTo } = layLetter((part) =>
      part.textContent?.startsWith("En lång") ? 2400 : 20,
    );
    show({ body: "En lång rad" });
    const line = 100 * (document.querySelectorAll("[data-see]").length - 1);
    for (let by = 0; by <= line; by += 300) scrollTo(by);
    scrollTo(line + 2000);
    expect(decide().textContent).toBe("Läs vidare");
  });

  it("does not count what is not drawn as seen", async () => {
    const { scrollTo } = layLetter(() => 0);
    show();
    await settle();
    for (let by = 0; by <= 2000; by += 300) scrollTo(by);
    expect(decide().textContent).toBe("Läs vidare");
  });

  it("starts over when the reply is another version", () => {
    const { scrollTo } = layLetter();
    const { update } = show({ body: LINES });
    for (let by = 0; by <= 2000; by += 300) scrollTo(by);
    expect(decide().textContent).toBe("Godkänn att skicka");
    scrollTo(0);
    update({
      server: openDraft(
        [draftRecord({ body: `${LINES}\nSju`, digest: "b".repeat(64) })],
        ALL,
      ),
    });
    expect(decide().textContent).toBe("Läs vidare");
  });

  it("starts over for other recipients under the same digest, and measures nothing while the copy is old", () => {
    const { scrollTo } = layLetter();
    const readAll = () => {
      for (let by = 0; by <= 2000; by += 300) scrollTo(by);
    };
    // The answer to a write has brought the new digest; the recipients it stands for come with the read.
    const { update } = show({ body: LINES }, { editor: { stale: true } });
    readAll();
    expect(decide().textContent).toBe("Läs vidare");
    update({ stale: false });
    readAll();
    expect(decide().textContent).toBe("Godkänn att skicka");
    scrollTo(0);
    update({
      stale: false,
      server: openDraft(
        [draftRecord({ body: LINES, recipients: ["kim@example.org"] })],
        ALL,
      ),
    });
    expect(decide().textContent).toBe("Läs vidare");
  });
});

describe("a change where the draft stands", () => {
  it("saves who the reply goes to and its subject, one address per line", async () => {
    const { saveHead } = show({ state: "editing" });
    saveHead.mockResolvedValue("saved");
    await user().click(button("Ändra mottagare och ämne"));
    const to = screen.getByLabelText("Till, en adress per rad");
    expect(to).toHaveProperty(
      "value",
      "Anna Andersson <anna@example.org>\nstyrelsen@example.org",
    );
    await user().clear(to);
    await user().type(to, "kim@example.org{Enter} bo@example.org ");
    await user().click(button("Spara"));
    expect(saveHead).toHaveBeenCalledExactlyOnceWith({
      recipients: ["kim@example.org", "bo@example.org"],
      subject: "Offerten",
    });
    expect(
      recipientsIn('"Berg, Anna" <anna@example.org>, kim@example.org;'),
    ).toEqual(['"Berg, Anna" <anna@example.org>', "kim@example.org"]);
    expect(
      recipientsIn("Berg, Anna <anna@example.org>\nkim@example.org"),
    ).toEqual(["Berg, Anna <anna@example.org>", "kim@example.org"]);
  });

  it("asks Claude to change the reply in the owner's words, with the matter's code", async () => {
    const { sendMessage, api } = show(
      {},
      {
        around: {
          item: item({ id: MATTER, title: "Svara föreningen" }),
        },
      },
    );
    await user().click(button("Be Claude ändra"));
    expect(button("Be Claude ändra")).toHaveProperty("disabled", true);
    await user().type(screen.getByLabelText("Vad ska ändras?"), "Kortare.");
    await user().click(button("Be Claude ändra"));
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(
        /^Ändra svarsutkastet i Sidekick-ärendet ”Svara föreningen”: Kortare\. .*Skicka inget\./,
      ),
    );
    expect(sendMessage).toHaveBeenCalledWith(expect.stringContaining(MATTER));
    expect(api.save).not.toHaveBeenCalled();
  });
});

describe("the reply after it was approved", () => {
  const approved = {
    state: "approved",
    approval_expires_at: "2026-12-12T09:20:00Z",
  } as const;

  it("says how long it holds, takes it back, and lets the owner ask Claude to send", async () => {
    const { api, sendMessage } = show(approved);
    expect(document.querySelector(".comm-draft__meta")?.textContent).toMatch(
      /^Godkänt att skicka · Inte skickat än · gäller till .*10:20$/,
    );
    await settle();
    await user().click(button("Återkalla godkännandet"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("revoke");
    await user().click(button("Be Claude skicka"));
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(
      await screen.findByText(
        "Claude har fått frågan. Vad som händer syns här.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/^Skickat/)).toBeNull();
  });

  it("names the matter and the approved version when it asks Claude to send", async () => {
    const { sendMessage } = show(approved, {
      around: { item: item({ id: MATTER }) },
    });
    await settle();
    await user().click(button("Be Claude skicka"));
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      `${communicationsSv.mode.send.askText({ connection: "", service: "", files: 0 })} (Sidekick-ärende ${MATTER}, utkastets digest börjar aaaaaaaaaaaa. Skicka inget om inte just den versionen fortfarande är godkänd.)`,
    );
  });

  it.each([
    [
      communicationsSv,
      "Hämta mitt godkända svar om ”Offerten” i Sidekick och skicka det i samma tråd via Gmail · Privat.",
      `(Sidekick-ärende ${MATTER}, utkastets digest börjar aaaaaaaaaaaa. Skicka inget om inte just den versionen fortfarande är godkänd.)`,
      "Kopieras med kod för exakt denna version",
      "Be Claude skicka",
      "Kopierad. Klistra in i Claude.",
    ],
    [
      communicationsEn,
      "Get my approved reply about “Offerten” in Sidekick and send it in the same thread through Gmail · Privat.",
      `(Sidekick matter ${MATTER}, draft digest starting aaaaaaaaaaaa. Send nothing unless that version is still approved.)`,
      "Copies with a code for this exact version",
      "Ask Claude to send",
      "Copied. Paste it in Claude.",
    ],
  ] as const)(
    "offers the instruction to copy with the matter and version it is about, and copying decides nothing (%#)",
    async (labels, instruction, code, note, copy, copied) => {
      const owner = user();
      const { api } = show(
        { ...approved, subject: "Offerten" },
        { labels, noChat: true, around: { item: item({ id: MATTER }) } },
      );
      await settle();
      expect(screen.getByText(instruction)).toBeTruthy();
      expect(screen.getByText(note)).toBeTruthy();
      // Every character copied is shown: the code stands under the sentence.
      expect(screen.getByText(code)).toBeTruthy();
      expect(document.querySelectorAll(".sk-btn--primary")).toHaveLength(1);
      await owner.click(button(copy));
      expect(await screen.findByText(copied)).toBeTruthy();
      expect(await navigator.clipboard.readText()).toBe(
        `${instruction} ${code}`,
      );
      expect(api.decide).not.toHaveBeenCalled();
      expect(api.save).not.toHaveBeenCalled();
    },
  );

  it("copies the sentence alone when the matter's id is not known, and leaves out a thread and account it lacks", async () => {
    const owner = user();
    show(
      {
        ...approved,
        subject: "Offerten",
        reply_target: null,
        destination: {
          label: "Anna",
          provider: "gmail",
          account_label: null,
          delivery_mode: "send",
        },
      },
      { noChat: true },
    );
    await settle();
    const instruction =
      "Hämta mitt godkända svar om ”Offerten” i Sidekick och skicka det via Gmail.";
    expect(screen.getByText(instruction)).toBeTruthy();
    await owner.click(button("Be Claude skicka"));
    expect(await navigator.clipboard.readText()).toBe(instruction);
  });

  it("moves the focus to the line that says the new state when the button that was pressed is gone", () => {
    const { update } = show();
    button("Godkänn att skicka").focus();
    update({ server: openDraft([draftRecord(approved)], ALL) });
    expect(document.activeElement).toBe(
      document.querySelector(".comm-draft__meta"),
    );
  });

  it("says that it is on its way and offers no decision", () => {
    show({ state: "delivery_pending", deliveries: [delivery()] });
    expect(document.querySelector(".comm-draft__meta")?.textContent).toMatch(
      /^Skickas · Claude hämtade texten .*10:00$/,
    );
    expect(screen.getByText(/^Inget utfall är rapporterat än\./)).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("says to look in the service first when the outcome is unknown, and opens it again only after a question", async () => {
    const { api } = show({
      state: "delivery_unknown",
      deliveries: [delivery({ outcome: "unknown", error_code: "timeout" })],
    });
    expect(screen.getByText(/^Titta i Gmail om det kom fram/)).toBeTruthy();
    expect(button("Be Claude kontrollera")).toBeTruthy();
    await settle();
    const thread = screen.getByRole("link", { name: /Titta i tråden i Gmail/ });
    expect(thread.getAttribute("href")).toBe(TARGET.url);
    await user().click(button("Öppna utkastet igen"));
    expect(api.decide).not.toHaveBeenCalled();
    expect(screen.getByText(/^Svaret kan redan ha kommit fram/)).toBeTruthy();
    await user().click(button("Öppna utkastet igen"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("reopen");
  });

  it("gives the phone the same check to hand to Claude when the outcome is unknown", () => {
    show(
      {
        state: "delivery_unknown",
        deliveries: [delivery({ outcome: "unknown" })],
      },
      { noChat: true, around: { item: item({ id: MATTER }) } },
    );
    expect(button("Be Claude kontrollera").className).toContain(
      "sk-btn--primary",
    );
    expect(
      screen.getByText(/^Kontrollera i källan om mitt svar om ”Offerten”/),
    ).toBeTruthy();
  });

  it("puts a reply that failed straight to its review once it is open again, and approves nothing", async () => {
    const failed = [delivery({ outcome: "failed", error_code: "timeout" })];
    const { api, update } = show({ state: "failed", deliveries: failed });
    await settle();
    await user().click(button("Granska utkastet igen"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("reopen");
    expect(api.save).not.toHaveBeenCalled();
    update({ deciding: "reopen" });
    update({
      server: openDraft(
        [draftRecord({ state: "editing", deliveries: failed })],
        ALL,
      ),
    });
    expect(api.save).toHaveBeenCalledExactlyOnceWith("ready_for_review");
  });

  it("does not put a draft to review that was opened by something else after a press that opened nothing", async () => {
    const failed = [delivery({ outcome: "failed", error_code: "timeout" })];
    const { api, update } = show({ state: "failed", deliveries: failed });
    await settle();
    await user().click(button("Granska utkastet igen"));
    update({ deciding: "reopen" });
    update({ deciding: null, refused: "reopen" });
    update({
      server: openDraft(
        [draftRecord({ state: "editing", deliveries: failed })],
        ALL,
      ),
    });
    expect(api.save).not.toHaveBeenCalled();
  });

  it.each([
    ["on its way", { editor: { deciding: "revoke" as const } }],
    ["without an answer", { uncertain: openApproval() }],
  ])(
    "asks Claude to send nothing while a withdrawal is %s",
    async (_, options) => {
      const { sendMessage } = show(approved, options);
      await settle();
      expect(button("Be Claude skicka")).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await user().click(button("Be Claude skicka"));
      expect(sendMessage).not.toHaveBeenCalled();
      cleanup();
      show(approved, { ...options, noChat: true });
      await settle();
      expect(button("Be Claude skicka")).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    },
  );

  it.each([
    ["connector_unavailable", "alert"],
    ["declined_by_user", "status"],
  ] as const)("says why it was not sent (%s)", (error_code, role) => {
    show({
      state: "failed",
      deliveries: [
        delivery({ outcome: "failed", error_code, evidence: "agent_reported" }),
      ],
    });
    const box = screen.getByText("Svaret skickades inte").closest("[role]");
    expect(box?.getAttribute("role")).toBe(role);
    expect(box?.textContent).toContain(
      communicationsSv.mode.send.failedWhy[error_code]("Gmail"),
    );
  });

  it("shows a sent reply with who says so, its erased text, and a way to a new draft", async () => {
    show({
      state: "sent",
      closed_at: "2026-12-11T09:05:00Z",
      body: "",
      body_erased_at: "2026-12-11T09:06:00Z",
      deliveries: [
        delivery({
          outcome: "sent",
          evidence: "agent_reported",
          outcome_at: "2026-12-11T09:05:00Z",
        }),
      ],
    });
    expect(document.querySelector(".comm-draft__meta")?.textContent).toMatch(
      /^Rapporterat som skickat · .*10:05 · enligt Claude$/,
    );
    expect(
      screen.getByText(
        "Texten och uppgifterna om eventuella bilagor är raderade.",
      ),
    ).toBeTruthy();
    await user().click(button("Skriv utkast"));
    expect(screen.getByLabelText("Text")).toBeTruthy();
  });

  it("warns on a draft that was opened again while the earlier attempt is not settled", () => {
    show({
      state: "editing",
      deliveries: [delivery({ outcome: "unknown" })],
    });
    expect(screen.getByText("Ett tidigare försök är oklart")).toBeTruthy();
  });

  it("says when a draft that was opened again changed, not that Claude wrote then", () => {
    show({
      state: "editing",
      last_edited_by: "assistant",
      deliveries: [delivery({ outcome: "failed" })],
    });
    expect(document.querySelector(".comm-draft__meta")!.textContent).toMatch(
      /^Utkast · ändrat /,
    );
  });
});

describe("the order of what is said and the letter", () => {
  const before = (first: Element, second: Element) =>
    Boolean(
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  const letter = () => document.querySelector(".comm-letter")!;
  const version = () => screen.queryByText("Versionen du godkände i Sidekick");

  it("puts the letter before the decision, and the next step before the letter once it is made", () => {
    show();
    expect(before(letter(), button("Godkänn att skicka"))).toBe(true);
    expect(version()).toBeNull();
    cleanup();
    show({ state: "approved", approval_expires_at: "2026-12-12T09:20:00Z" });
    expect(before(button("Be Claude skicka"), letter())).toBe(true);
    expect(before(version()!, letter())).toBe(true);
  });

  it("opens the draft at the service first, and does not call a sent reply a draft", () => {
    const message = {
      provider: "google_gmail" as const,
      kind: "mail" as const,
      title: "Offerten",
      account_ref: null,
      external_id: "x1",
      instance_ref: null,
      url: "https://mail.google.com/mail/u/0/#drafts/x1",
    };
    const attempt = delivery({
      outcome: "drafted",
      evidence: "agent_reported",
      drafted_at: "2026-12-11T09:06:00Z",
      message,
    });
    show(
      { state: "provider_draft", deliveries: [attempt] },
      { decisions: [], noChat: true },
    );
    const link = screen.getByRole("link", { name: /Öppna utkastet i Gmail/ });
    expect(before(link, button("Be Claude kontrollera"))).toBe(true);
    expect(before(link, letter())).toBe(true);
    cleanup();
    show({
      state: "sent",
      closed_at: "2026-12-11T09:20:00Z",
      deliveries: [{ ...attempt, outcome: "sent" }],
    });
    expect(screen.getByRole("heading", { name: "Svar" })).toBeTruthy();
    expect(screen.queryByText("Svarsutkast")).toBeNull();
  });
});

describe("the card of the reply", () => {
  it("names the first recipient and how many more, and how long the approval holds", () => {
    const draft = openDraft([
      draftRecord({
        state: "approved",
        approval_expires_at: "2026-12-12T09:20:00Z",
      }),
    ]);
    render(
      <DraftCard
        labels={communicationsSv}
        draft={draft!}
        onOpen={() => undefined}
      />,
    );
    const card = button(/^Svarsutkast/);
    expect(card.textContent).toContain("Till Anna Andersson +1");
    expect(card.textContent).toContain(
      "Godkänt att skicka · Inte skickat än · gäller till",
    );
  });
});

describe("hidden characters", () => {
  it("names them once each, at most three, and lets ordinary text through", () => {
    const at = (...points: number[]) => String.fromCodePoint(...points);
    expect(hiddenIn(`a${at(0x200b, 0x200b, 0x2066, 0xe0041, 0x3164)}`)).toEqual(
      ["U+200B", "U+2066", "U+E0041"],
    );
    const family = at(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    expect(
      hiddenIn(`Hej!\r\n\tÅäö ${family} ${at(0x2764, 0xfe0f)} 日本語`),
    ).toEqual([]);
  });

  it("are taken out of the owner's own text on one tap, the line breaks kept", async () => {
    const { api } = show(
      { state: "editing" },
      { editor: { body: `Hej${ZERO_WIDTH}\nAnna`, dirty: true } },
    );
    expect(button("Markera som klart")).toHaveProperty("disabled", true);
    await user().click(button("Ta bort dem"));
    expect(api.type).toHaveBeenCalledWith({ body: "Hej\nAnna" });
    expect(withoutHidden("a\rb\r\nc")).toBe("a\nb\nc");
  });

  it("says what taking them out does to the text: a turned direction goes, a lone carriage return breaks the line", () => {
    show({ state: "editing" }, { editor: { body: `Hej${ZERO_WIDTH}` } });
    expect(screen.queryByText(/läsriktningen|radbrytning/)).toBeNull();
    cleanup();
    show({ state: "editing" }, { editor: { body: `Hej${REVERSED}\rAnna` } });
    expect(
      screen.getByText(
        /U\+202E, U\+000D\. Tecken som vänder läsriktningen tas bort, så läs texten igen efteråt\. En ensam vagnretur blir en radbrytning\.$/,
      ),
    ).toBeTruthy();
    expect(withoutHidden(`Hej${REVERSED}\rAnna`)).toBe("Hej\nAnna");
  });
});

it("says every state in English too", () => {
  const states = [
    ["ready_for_review", "To review", "Approve for sending"],
    ["approved", "Approved", "Withdraw approval"],
    ["delivery_pending", "Being sent", null],
    ["delivery_unknown", "Unclear if it was sent", "Open the draft again"],
    ["failed", "Not sent", "Review the draft again"],
  ] as const;
  for (const [state, word, choice] of states) {
    show(
      { state, body: "Hi Anna", reply_target: null, deliveries: [delivery()] },
      { labels: communicationsEn },
    );
    expect(document.querySelector(".comm-draft__meta")?.textContent).toMatch(
      new RegExp(`^${word}`),
    );
    if (choice) expect(button(choice)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/[åäöÅÄÖ]/);
    cleanup();
  }
});
