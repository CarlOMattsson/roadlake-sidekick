import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DraftCard, DraftPane } from "@/features/communications-app/draft-pane";
import type { DraftSurroundings } from "@/features/communications-app/draft-review";
import {
  editorFrom,
  openDraft,
  sentDraft,
  type DraftEditor,
} from "@/features/communications-app/draft-state";
import {
  hiddenIn,
  withoutHidden,
} from "@/features/communications-app/hidden-text";
import {
  communicationsEn,
  communicationsSv,
  type CommunicationsLabels,
} from "@/features/communications-app/labels";
import type {
  Decision,
  Draft,
  ItemDetail,
} from "@/features/communications-app/transport";
import type { DraftEditorApi } from "@/features/communications-app/use-draft-editor";
import type { UncertainWrite } from "@/features/mcp-apps/uncertain-writes";
import { delivery, draftRecord, TARGET } from "./draft-fixtures";

// The reply as the owner reads it before approving, and every state after it (ADR-015 §3, §4), in jsdom. Synthetic text.

const ALL: readonly Decision[] = ["approve", "revoke", "reopen"];
/** The matter's id, as get_communication_item reads it. */
const MATTER = "019f1000-0000-7000-8000-00000000c001";
const ZERO_WIDTH = String.fromCodePoint(0x200b);
const REVERSED = String.fromCodePoint(0x202e);

const item = (overrides: Partial<ItemDetail> = {}) =>
  ({
    state: "open",
    source_reference: {
      provider: TARGET.provider,
      kind: TARGET.kind,
      title: "Tråden om offerten",
      url: TARGET.url,
    },
    ...overrides,
  }) as ItemDetail;

/** A decision whose answer was lost, as uncertain-writes.ts keeps it. */
const openApproval = (
  state: UncertainWrite["state"] = "unknown",
): UncertainWrite => ({
  operation: "decide_communication_draft",
  key: "k-1",
  at: 0,
  object: "item-1",
  action: "approve",
  state,
  checking: false,
  checkFailed: false,
});

function show(
  draft: Partial<Draft> = {},
  options: {
    decisions?: readonly Decision[];
    editor?: Partial<DraftEditor>;
    uncertain?: UncertainWrite;
    /** The view cannot ask Claude (the phone): no sendMessage. */
    noChat?: boolean;
    around?: DraftSurroundings;
    labels?: CommunicationsLabels;
  } = {},
) {
  const record = draftRecord(draft);
  const server = openDraft(
    [record],
    "decisions" in options ? options.decisions : ALL,
  );
  const api: DraftEditorApi = {
    editor: { ...editorFrom(server), ...options.editor },
    type: vi.fn(),
    save: vi.fn(),
    decide: vi.fn(),
    keepMine: vi.fn(),
    takeTheirs: vi.fn(),
    summary: vi.fn(),
    uncertain: options.uncertain,
    check: "idle",
    checkDecision: vi.fn(),
    retryDecision: vi.fn(),
  };
  const sendMessage = vi.fn(() => Promise.resolve(true));
  const labels = options.labels ?? communicationsSv;
  const pane = (with_: DraftEditorApi) => (
    <DraftPane
      labels={labels}
      draft={with_}
      sent={server ? null : sentDraft([record])}
      item={item()}
      sendMessage={options.noChat ? undefined : sendMessage}
      {...options.around}
    />
  );
  const view = render(pane(api));
  return {
    api,
    sendMessage,
    labels,
    update: (editor: Partial<DraftEditor>) =>
      view.rerender(pane({ ...api, editor: { ...api.editor, ...editor } })),
  };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** Past the time a tap must wait after the text or state on screen changed. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(700));
const user = () =>
  userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date("2026-12-11T09:30:00Z"),
  });
});
afterEach(() => {
  cleanup();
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
    const approve = button("Godkänn utkast");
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
    await user().click(button("Godkänn utkast"));
    expect(api.decide).not.toHaveBeenCalled();
    await settle();
    await user().click(button("Godkänn utkast"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("approve");
  });

  it("holds the button, with the focus on it, while the copy is old or the choice is on its way", async () => {
    const { api, update } = show();
    await settle();
    button("Godkänn utkast").focus();
    update({ stale: true });
    await user().click(button("Godkänn utkast"));
    expect(button("Godkänn utkast").getAttribute("aria-disabled")).toBe("true");
    update({ deciding: "approve" });
    await user().click(button("Godkänner…"));
    expect(document.activeElement).toBe(button("Godkänner…"));
    expect(api.decide).not.toHaveBeenCalled();
  });

  it("says that the latest could not be read, offers to try again and approves nothing", async () => {
    const onReload = vi.fn();
    const { api } = show({}, { around: { behind: true, onReload } });
    await settle();
    await user().click(button("Godkänn utkast"));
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
      await user().click(button(labels.approval.approve));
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
        labels.approval
          .approveAgainHint(labels.approval.connections.other)
          .slice(0, 12),
      );
      const approve = button(labels.approval.approveAgainButton);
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
    expect(screen.queryByText(/^Till 2 mottagare/)).toBeNull();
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
      const approve = button(labels.approval.approveAgainButton);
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
    show({}, { editor: { notice: "lapsed" } });
    const meta = document.querySelector(".comm-draft__meta");
    expect(meta?.textContent).toBe("Behöver godkännas igen");
    expect(
      screen.getByText(
        "Läs texten och godkänn igen om den fortfarande gäller.",
      ),
    ).toBeTruthy();
  });

  it("explains hidden characters by name and asks Claude to rewrite, in place of Approve", async () => {
    const { sendMessage } = show(
      { body: `Hej${ZERO_WIDTH} Anna${REVERSED}` },
      { decisions: [] },
    );
    expect(screen.queryByRole("button", { name: "Godkänn utkast" })).toBeNull();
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
      destination: { label: "Anna", provider: null, account_label: null },
      recipients: [],
      reply_target: null,
    });
    expect(
      screen.getByText("Kan inte godkännas än. Saknas: tjänst och mottagare."),
    ).toBeTruthy();
    cleanup();
    show({}, { around: { item: item({ state: "resolved" }) } });
    expect(screen.getByText(/^Ärendet är löst\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Godkänn utkast" })).toBeNull();
  });

  it("says so when the host or the connection gives no way to approve", () => {
    show({}, { decisions: [] });
    expect(screen.getByText(/^Det går inte att godkänna här\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Godkänn utkast" })).toBeNull();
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
      /^Godkänt · Inte skickat · gäller till .*10:20$/,
    );
    expect(
      screen.getByText(/^Utkastet är godkänt\. Inget är skickat än\./),
    ).toBeTruthy();
    await settle();
    await user().click(button("Återkalla"));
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
      `${communicationsSv.approval.askSendText} (Sidekick-ärende ${MATTER}, utkastets digest börjar aaaaaaaaaaaa. Skicka inget om inte just den versionen fortfarande är godkänd.)`,
    );
  });

  it.each([
    [
      communicationsSv,
      "Be Claude skicka ditt godkända svar om ”Offerten” via din Gmail-koppling medan godkännandet gäller.",
      "Hämta mitt godkända svar om ”Offerten” i Sidekick och skicka det i samma tråd via Gmail · Privat.",
      `(Sidekick-ärende ${MATTER}, utkastets digest börjar aaaaaaaaaaaa. Skicka inget om inte just den versionen fortfarande är godkänd.)`,
      "Kopieras med kod för exakt denna version",
      "Kopiera instruktionen",
      "Kopierad. Klistra in i Claude.",
    ],
    [
      communicationsEn,
      "Ask Claude to send your approved reply about “Offerten” through your Gmail connection while the approval holds.",
      "Get my approved reply about “Offerten” in Sidekick and send it in the same thread through Gmail · Privat.",
      `(Sidekick matter ${MATTER}, draft digest starting aaaaaaaaaaaa. Send nothing unless that version is still approved.)`,
      "Copies with a code for this exact version",
      "Copy the instruction",
      "Copied. Paste it in Claude.",
    ],
  ] as const)(
    "offers the instruction to copy with the matter and version it is about, and copying decides nothing (%#)",
    async (labels, hint, instruction, code, note, copy, copied) => {
      const owner = user();
      const { api } = show(
        { ...approved, subject: "Offerten" },
        { labels, noChat: true, around: { item: item({ id: MATTER }) } },
      );
      await settle();
      expect(screen.getByText(hint, { exact: false })).toBeTruthy();
      expect(screen.getByText(instruction)).toBeTruthy();
      expect(screen.getByText(note)).toBeTruthy();
      // Every character copied is shown: the code stands under the sentence.
      expect(screen.getByText(code)).toBeTruthy();
      expect(screen.queryByText(labels.approval.askSend)).toBeNull();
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
        destination: { label: "Anna", provider: "gmail", account_label: null },
      },
      { noChat: true },
    );
    await settle();
    const instruction =
      "Hämta mitt godkända svar om ”Offerten” i Sidekick och skicka det via Gmail.";
    expect(screen.getByText(instruction)).toBeTruthy();
    expect(screen.getByText("Kopieras")).toBeTruthy();
    await owner.click(button("Kopiera instruktionen"));
    expect(await navigator.clipboard.readText()).toBe(instruction);
  });

  it("moves the focus to the line that says the new state when the button that was pressed is gone", () => {
    const { update } = show();
    button("Godkänn utkast").focus();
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

  it("says to look in the service first when the outcome is unknown, beside Open again", async () => {
    const { api } = show({
      state: "delivery_unknown",
      deliveries: [delivery({ outcome: "unknown", error_code: "timeout" })],
    });
    expect(screen.getByText(/^Titta i Gmail om det kom fram/)).toBeTruthy();
    expect(button("Be Claude kontrollera")).toBeTruthy();
    await settle();
    await user().click(button("Öppna igen"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("reopen");
  });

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
      communicationsSv.approval.failedWhy[error_code]("Gmail"),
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
    expect(screen.getByText("Texten är raderad.")).toBeTruthy();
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
    expect(card.textContent).toContain("Godkänt · Inte skickat · gäller till");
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
    ["ready_for_review", "To review", "Approve draft"],
    ["approved", "Approved", "Withdraw approval"],
    ["delivery_pending", "Being sent", null],
    ["delivery_unknown", "Unclear if it was sent", "Open again"],
    ["failed", "Not sent", "Open again"],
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
