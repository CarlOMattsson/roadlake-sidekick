import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";
import type { Draft } from "@/features/communications-app/transport";
import { letterInView } from "../../helpers/in-view";
import { delivery, draftRecord } from "./draft-fixtures";
import { button, item, MATTER, settle, show, user } from "./review-harness";

// What goes with a reply (its files), what approving it allows (a sending, or a draft at the service) and what became of
// a reply saved as a draft (ADR-015, the amendment of 2026-12-23), in jsdom. Synthetic names only.

const PDF = "application/pdf";
const file = (
  file_name: string,
  overrides: Partial<Draft["attachments"][number]> = {},
): Draft["attachments"][number] => ({
  file_name,
  media_type: PDF,
  size_bytes: 1_240_000,
  sha256: "b".repeat(64),
  ...overrides,
});
const asDraft = (overrides: Partial<Draft["destination"]> = {}) => ({
  ...draftRecord().destination,
  delivery_mode: "provider_draft" as const,
  ...overrides,
});
const approveButton = () => screen.queryByRole("button", { name: /^Godkänn/ });
const letter = () => document.querySelector(".comm-letter") as HTMLElement;
const files = () =>
  [...document.querySelectorAll("[data-file]")] as HTMLElement[];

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
  vi.useRealTimers();
});

describe("the files that go with a reply", () => {
  it("stand in the letter before the button, each with its name, readable type and size, and who says so", () => {
    show({
      attachments: [
        file("Offert höst.pdf"),
        file("budget.xlsx", {
          media_type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          size_bytes: 48_300,
        }),
        file("okänd.bin", { media_type: "application/x-okand", size_bytes: 1 }),
      ],
    });
    expect(within(letter()).getByText("Bilagor (3)")).toBeTruthy();
    expect(files().map((one) => one.textContent)).toEqual([
      "Offert höst.pdfPDF · 1,2 MB",
      "budget.xlsxKalkylark · 48,3 kB",
      "okänd.binapplication/x-okand · 1 B",
    ]);
    expect(
      within(letter()).getAllByText(/Uppgifterna kommer från Claude\./),
    ).toHaveLength(1);
    expect(letter().textContent).toContain("Sidekick har inte sett filerna.");
    expect(letter().textContent).not.toContain("kontrollsumma");
    expect(
      letter().compareDocumentPosition(button("Godkänn att skicka")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("say calmly that a checksum is missing and what that means", () => {
    show({ attachments: [file("a.pdf", { sha256: null })] });
    expect(letter().textContent).toContain("Sidekick har inte sett filen.");
    const said = within(letter()).getByText(/kontrollsumma/);
    expect(said.textContent).toMatch(/samma namn och storlek/);
    expect(said.closest("[role=alert], .sk-message")).toBeNull();
    cleanup();
    show({ attachments: [file("a.pdf"), file("b.pdf", { sha256: null })] });
    expect(files().map((one) => one.textContent)).toEqual([
      "a.pdfPDF · 1,2 MB",
      "b.pdfPDF · 1,2 MB · utan kontrollsumma",
    ]);
  });

  it("shorten a long name in the middle, keep its ending, and give the whole name on a tap", async () => {
    const long = `Underlag ${"mycket ".repeat(25)}långt.pdf.exe`;
    show({ state: "editing", attachments: [file(long)] });
    const [row] = files();
    const summary = row!.querySelector("summary")!;
    expect(summary.textContent).toMatch(/^Underlag .*….*\.exe/);
    expect(summary.textContent.length).toBeLessThan(90);
    expect(within(row!).getByText("Visa hela namnet")).toBeTruthy();
    await user().click(summary);
    expect(row!.querySelector("details")!.open).toBe(true);
    expect(row!.querySelector("[data-whole-name]")!.textContent).toBe(long);
  });

  it("stand with their whole names while the owner decides, however long", () => {
    const long = `Underlag ${"mycket ".repeat(25)}långt.pdf.exe`;
    show({ attachments: [file(long)] });
    expect(document.querySelectorAll("[data-file] details")).toHaveLength(0);
    expect(files()[0]!.textContent).toContain(long);
  });

  it("show two long names in full when shortening would make them look the same", () => {
    const name = (middle: string) =>
      `${"a".repeat(60)}${middle}${"b".repeat(60)}.pdf`;
    show({
      state: "editing",
      attachments: [file(name("1")), file(name("2"))],
    });
    expect(document.querySelectorAll("[data-file] details")).toHaveLength(0);
    expect(files()[1]!.textContent).toContain(name("2"));
  });

  it("keep the ending last in a name written from right to left", () => {
    show({ attachments: [file("חשבונית.pdf")] });
    const name = files()[0]!.querySelector("[dir=ltr]")!;
    const parts = [...name.querySelectorAll("bdi")].map((one) => [
      one.textContent,
      one.getAttribute("dir"),
    ]);
    expect(parts).toEqual([
      ["חשבונית", null],
      [".pdf", "ltr"],
    ]);
  });

  it("are counted beside the button that approves them, however many they are", () => {
    show({
      attachments: Array.from({ length: 10 }, (_, at) => file(`fil-${at}.pdf`)),
    });
    expect(files()).toHaveLength(10);
    const decision = screen.getByRole("group", { name: "Ditt beslut" });
    expect(decision.textContent).toContain("Till 2 mottagare · 10 bilagor");
    expect(decision.contains(approveButton())).toBe(true);
  });

  it("are named in the change notice and marked in the letter when a change took the approval", () => {
    show({
      attachments: [file("nytt.pdf"), file("avtal.pdf", { size_bytes: 9 })],
      approval_withdrawn_at: "2026-12-11T09:12:00Z",
      approval_withdrawn_fields: ["attachments"],
      approval_withdrawn_attachments: {
        added: ["nytt.pdf", "avtal.pdf"],
        removed: ["avtal.pdf", "gammalt.pdf"],
      },
    });
    expect(
      screen.getByText(
        "Bilaga: nytt.pdf lades till. Bilaga: gammalt.pdf togs bort. Bilaga: avtal.pdf byttes ut. Läs utkastet och godkänn igen.",
      ),
    ).toBeTruthy();
    expect(
      files().map((one) => [one.dataset.mark, one.querySelector("del")]),
    ).toEqual([
      ["added", null],
      ["replaced", null],
      ["removed", expect.any(HTMLElement)],
    ]);
    // Not counted among those that go with the reply.
    expect(within(letter()).getByText(/^Bilagor \(2\)/)).toBeTruthy();
  });

  it("are compared with the copy under review when only this screen saw them change", () => {
    show(
      { attachments: [file("b.pdf")] },
      {
        editor: {
          notice: "changed",
          changes: ["files"],
          approvedFiles: [file("a.pdf")],
        },
      },
    );
    expect(
      screen.getByText(
        "Bilaga: b.pdf lades till. Bilaga: a.pdf togs bort. Läs det igen innan du godkänner.",
      ),
    ).toBeTruthy();
  });

  it("are said as erased with the text, without an empty list", () => {
    show({
      state: "provider_draft",
      destination: asDraft(),
      body: "",
      body_erased_at: "2026-12-11T09:06:00Z",
      deliveries: [
        delivery({ outcome: "drafted", drafted_at: "2026-12-10T09:05:00Z" }),
      ],
    });
    expect(
      screen.getByText(
        "Texten och uppgifterna om eventuella bilagor är raderade.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/^Bilagor/)).toBeNull();
    expect(files()).toEqual([]);
  });
});

describe("what approving allows", () => {
  it("is named on the button, in the letter and beside the button, and differs for a sending and a draft", async () => {
    const { api } = show({ attachments: [file("a.pdf")] });
    expect(button("Godkänn att skicka")).toBeTruthy();
    expect(within(letter()).getByText("Claude skickar svaret")).toBeTruthy();
    expect(screen.getByText("Inget skickas nu.")).toBeTruthy();
    expect(
      screen.getByText(/^Du godkänner svaret med 1 bilaga\./),
    ).toBeTruthy();
    await settle();
    await user().click(button("Godkänn att skicka"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("approve");
    cleanup();

    show({ destination: asDraft() });
    expect(button("Godkänn att lägga som utkast")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /skicka/ })).toBeNull();
    expect(
      within(letter()).getByText("Läggs som utkast i Gmail, du skickar själv"),
    ).toBeTruthy();
    expect(screen.getByText(/^Claude skickar inte svaret\./)).toBeTruthy();
  });

  it("is named again once approved, with the ask to Claude for just that", async () => {
    const approved = {
      state: "approved",
      approval_expires_at: "2026-12-12T09:20:00Z",
    } as const;
    const { sendMessage } = show(
      {
        ...approved,
        destination: asDraft(),
        attachments: [file("hemlig-lön.pdf"), file("b.pdf")],
      },
      { around: { item: item({ id: MATTER }) } },
    );
    expect(
      document.querySelector(".comm-draft__meta strong")?.textContent,
    ).toBe("Godkänt som utkast · Inte sparat än");
    await settle();
    await user().click(button("Be Claude lägga som utkast"));
    const [[asked]] = sendMessage.mock.calls as unknown as [[string]];
    expect(asked).toContain("som utkast i Gmail. Skicka det inte.");
    expect(asked).toContain("de 2 godkända bilagorna");
    expect(asked).toContain("och skicka inget");
    // No file name goes along unseen.
    expect(asked).not.toContain("hemlig");
  });

  it("is in the instruction the phone copies, with every character in view and no file name", () => {
    show(
      {
        state: "approved",
        approval_expires_at: "2026-12-12T09:20:00Z",
        destination: asDraft(),
        attachments: [file("hemlig-lön.pdf")],
      },
      { noChat: true, around: { item: item({ id: MATTER }) } },
    );
    const box = document.querySelector(".sk-copy-instruction")!;
    expect(box.textContent).toContain(
      "Hämta mitt godkända svar om ”Offerten” i Sidekick och lägg det som utkast i samma tråd i Gmail · Privat. Skicka det inte. Bifoga exakt den godkända bilagan. Har du den inte, låt bli och säg till.",
    );
    expect(box.textContent).not.toContain("hemlig");
  });

  it("says that the way it is delivered changed, and to what", () => {
    const taken = {
      approval_withdrawn_at: "2026-12-11T09:12:00Z",
      approval_withdrawn_fields: ["delivery_mode" as const],
    };
    show({ ...taken, destination: asDraft() });
    expect(
      screen.getByText(
        "Nu ska svaret läggas som utkast, inte skickas. Läs utkastet och godkänn igen.",
      ),
    ).toBeTruthy();
    expect(button("Godkänn igen att lägga som utkast")).toBeTruthy();
    expect(letter().querySelector("[data-changed] > dt")?.textContent).toBe(
      "Leverans · ändrat",
    );
    cleanup();
    show(taken);
    expect(
      screen.getByText(
        "Nu ska svaret skickas, inte läggas som utkast. Läs utkastet och godkänn igen.",
      ),
    ).toBeTruthy();
    expect(button("Godkänn igen att skicka")).toBeTruthy();
  });
});

describe("a reply this app cannot show all of", () => {
  it.each([
    ["shows_v3", {}],
    ["shows_v4", {}],
    [null, { destination: asDraft({ delivery_mode: "later" as never }) }],
  ])(
    "gives no approve button, and says the app needs an update (%s)",
    (requires, draft) => {
      show({ approval_requires: requires as "shows_v3" | null, ...draft });
      expect(approveButton()).toBeNull();
      expect(screen.getByText("Appen behöver uppdateras.")).toBeTruthy();
      expect(screen.queryByText(/^Det går inte att godkänna här/)).toBeNull();
    },
  );

  it("says the same when the server refuses the approval for it, not to try again", () => {
    show({}, { editor: { outdated: true } });
    expect(approveButton()).toBeNull();
    expect(screen.getByText("Appen behöver uppdateras.")).toBeTruthy();
    expect(screen.queryByText(/Försök igen/)).toBeNull();
  });
});

describe("a reply saved as a draft at the service", () => {
  const url = "https://mail.google.com/mail/u/0/#drafts/x1";
  const saved = {
    state: "provider_draft",
    destination: asDraft(),
    deliveries: [
      delivery({
        outcome: "drafted",
        evidence: "agent_reported",
        outcome_at: "2026-12-11T09:05:00Z",
        drafted_at: "2026-12-11T09:05:00Z",
        message: { provider: "google_gmail", kind: "mail", title: "x", url },
      }),
    ],
  } satisfies Partial<Draft>;

  it("says where it is, when it was saved and that it is not sent, with no retry and no time limit", async () => {
    const { sendMessage } = show(saved, { decisions: [] });
    expect(document.querySelector(".comm-draft__meta")?.textContent).toMatch(
      /^Ligger som utkast i Gmail, inte skickat · sparat .*10:05 · enligt Claude$/,
    );
    const box = screen
      .getByText("Svaret ligger som utkast i Gmail")
      .closest("[role]");
    expect(box?.textContent).toContain("Det är inte skickat.");
    expect(box?.textContent).toContain("Texten kan ha ändrats där.");
    expect(document.body.textContent).not.toMatch(
      /försök|igen|tog för lång tid|24 timmar|minuter/i,
    );
    expect(
      screen.getByRole("link", { name: /Öppna utkastet i Gmail/ }),
    ).toHaveProperty("href", url);
    await settle();
    await user().click(button("Be Claude kontrollera"));
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("lets the phone copy a request to check it, shown in full, that asks to send nothing", () => {
    show(
      { ...saved, attachments: [file("hemlig-lön.pdf")] },
      { noChat: true, decisions: [], around: { item: item({ id: MATTER }) } },
    );
    const box = document.querySelector(".sk-copy-instruction")!;
    expect(box.querySelector(".sk-copy-instruction__text p")?.textContent).toBe(
      "Kontrollera i källan om mitt svar om ”Offerten”, som ligger som utkast i Gmail · Privat, har skickats eller kastats. Anteckna det i Sidekick som kontrollerat i källan bara om du har sett det där. Skicka inget. Går det inte att avgöra, anteckna inget.",
    );
    expect(
      box.querySelector(".sk-copy-instruction__code")?.textContent,
    ).toContain(MATTER);
    expect(box.textContent).not.toContain("hemlig");
    expect(box.querySelector("button")?.textContent).toBe(
      "Be Claude kontrollera",
    );
  });

  it("asks the same in English, and shows no instruction where Claude can be asked", () => {
    show(saved, {
      labels: communicationsEn,
      noChat: true,
      decisions: [],
      around: { item: item({ id: MATTER }) },
    });
    expect(
      document.querySelector(".sk-copy-instruction__text p")?.textContent,
    ).toBe(
      "Check in the source whether my reply about “Offerten”, saved as a draft in Gmail · Privat, has been sent or thrown away. Record it in Sidekick as checked in the source only if you have seen it there. Send nothing. If you can’t tell, record nothing.",
    );
    cleanup();
    show(saved, { decisions: [], around: { item: item({ id: MATTER }) } });
    expect(document.querySelector(".sk-copy-instruction")).toBeNull();
  });

  it("says so when only a sending was approved", () => {
    show({ ...saved, destination: draftRecord().destination });
    expect(screen.getByText(/Du godkände att det skickades, men/)).toBeTruthy();
  });

  it("says that it was thrown away there, and offers what the server allows", async () => {
    const discarded = {
      ...saved,
      state: "failed",
      deliveries: [
        {
          ...saved.deliveries[0]!,
          outcome: "failed" as const,
          error_code: "draft_discarded" as const,
          evidence: "source_verified" as const,
        },
      ],
    } satisfies Partial<Draft>;
    const { api } = show(discarded, { decisions: ["reopen"] });
    expect(screen.getByText("Utkastet i Gmail kastades")).toBeTruthy();
    await settle();
    await user().click(button("Granska utkastet igen"));
    expect(api.decide).toHaveBeenCalledExactlyOnceWith("reopen");
    cleanup();

    // The text went with the day: nothing can be opened again, only put aside.
    const gone = show(
      { ...discarded, body: "", body_erased_at: "2026-12-12T09:05:00Z" },
      { decisions: [] },
    );
    expect(
      screen.queryByRole("button", { name: "Granska utkastet igen" }),
    ).toBeNull();
    await settle();
    await user().click(button("Kasta utkastet"));
    await user().click(button("Kasta"));
    expect(gone.api.save).toHaveBeenCalledExactlyOnceWith("cancelled");
  });

  it("keeps saying that the text may differ once the owner has sent it", () => {
    const sent = {
      state: "sent",
      closed_at: "2026-12-11T09:20:00Z",
      destination: asDraft(),
    } satisfies Partial<Draft>;
    const attempt = {
      ...saved.deliveries[0]!,
      outcome: "sent" as const,
      evidence: "source_verified" as const,
    };
    show({ ...sent, deliveries: [attempt] });
    expect(
      screen.getByText(/låg först som utkast i Gmail.*kan ha ändrats/),
    ).toBeTruthy();
    cleanup();
    show({ ...sent, deliveries: [{ ...attempt, drafted_at: null }] });
    expect(
      screen.getByText("Svaret skickades, men du godkände bara ett utkast"),
    ).toBeTruthy();
  });

  it("is told apart from a sending while Claude works and when the outcome is unclear", () => {
    show({
      state: "delivery_pending",
      destination: asDraft(),
      deliveries: [delivery()],
    });
    expect(document.querySelector(".comm-draft__meta")?.textContent).toMatch(
      /^Läggs som utkast · /,
    );
    cleanup();
    show({
      state: "delivery_unknown",
      destination: asDraft(),
      deliveries: [delivery({ outcome: "unknown", error_code: "timeout" })],
    });
    expect(screen.getByText("Det är oklart om utkastet sparades")).toBeTruthy();
  });

  it("keeps a draft that was opened again from being taken for free to send", () => {
    show({
      state: "editing",
      deliveries: [delivery({ outcome: "drafted" })],
    });
    expect(
      screen.getByText("En tidigare version ligger som utkast i Gmail"),
    ).toBeTruthy();
  });
});

it("says what to do about a file that is too large", () => {
  show({
    state: "failed",
    attachments: [file("a.pdf")],
    deliveries: [
      delivery({ outcome: "failed", error_code: "attachment_too_large" }),
    ],
  });
  expect(screen.getByText(/En bilaga är för stor för Gmail\./)).toBeTruthy();
  expect(
    screen.getByText(/be Claude byta till en mindre fil/).textContent,
  ).toContain("godkänner du på nytt");
});

it("says all of it in English too", () => {
  // The words of the fixture itself, which no translation touches.
  const plain = {
    body: "Hi",
    reply_target: null,
  } satisfies Partial<Draft>;
  const drafts: Partial<Draft>[] = [
    { attachments: [file("a.pdf", { sha256: null }), file("b.pdf")] },
    { destination: asDraft(), attachments: [file("a.pdf")] },
    { approval_requires: "shows_v3" },
    {
      state: "provider_draft",
      deliveries: [delivery({ outcome: "drafted" })],
    },
    {
      state: "failed",
      destination: asDraft(),
      body: "",
      body_erased_at: "2026-12-11T09:06:00Z",
      deliveries: [
        delivery({ outcome: "failed", error_code: "draft_discarded" }),
      ],
    },
  ];
  for (const one of drafts) {
    show({ ...plain, ...one }, { labels: communicationsEn });
    expect(document.body.textContent).not.toMatch(/[åäöÅÄÖ]/);
    cleanup();
  }
  show({ body: "Hi" }, { labels: communicationsEn });
  expect(button("Approve for sending")).toBeTruthy();
  cleanup();
  show({ body: "Hi", destination: asDraft() }, { labels: communicationsEn });
  expect(button("Approve for saving as draft")).toBeTruthy();
});

/**
 * What a text about a reply that becomes a draft may say of sending: that the owner does it, that it is not done, and
 * where to look. Whatever else names it would say that the reply is sent once approved.
 */
const MAY_SAY: Record<"sv" | "en", readonly RegExp[]> = {
  sv: [
    /du skickar (det )?(själv|därifrån)( därifrån)?/gi,
    /när du har skickat eller kastat det där/gi,
    /skickar? (det )?inte( svaret)?/gi,
    /skicka inget/gi,
    /inget skicka(s|des)( härifrån)?/gi,
    /skickas inte/gi,
    /inte skickat/gi,
    /bland utkast och skickat/gi,
    /lades som utkast eller skickades/gi,
    /inget mer kan skickas eller/gi,
    /har skickats eller kastats/gi,
  ],
  en: [
    /you send it( from there)?( yourself)?/gi,
    /once you have sent it or thrown it away there/gi,
    /does not send the reply/gi,
    /don’t send it/gi,
    /send nothing/gi,
    /nothing (is|was) sent( from here)?/gi,
    /not sent/gi,
    /among drafts and sent messages/gi,
    /saved as a draft or sent/gi,
    /nothing more can be sent or saved/gi,
    /has been sent or thrown away/gi,
  ],
};
/** What is left of a text that names a sending, once what it may say is taken out. */
function saysSent(text: string, language: "sv" | "en"): string | null {
  const rest = MAY_SAY[language].reduce(
    (left, allowed) => left.replace(allowed, ""),
    text,
  );
  return /skick|\bsen[dt]/i.test(rest) ? rest : null;
}

describe("a reply that becomes a draft is never said to be sent once approved", () => {
  const languages = [
    ["sv", communicationsSv],
    ["en", communicationsEn],
  ] as const;

  it("knows a sentence of the other mode when it sees one", () => {
    const via = { connection: "K", service: "Gmail", files: 0 };
    for (const [language, labels] of languages) {
      const { send } = labels.mode;
      for (const text of [
        send.approve,
        send.ask,
        send.askText(via),
        send.approveHint(via),
        send.instruction("x", { thread: true, via: null }, 0),
        send.delivery("Gmail"),
      ])
        expect(saysSent(text, language)).not.toBeNull();
    }
  });

  it.each(languages)("in any text of the mode (%s)", (language, labels) => {
    const { failedWhy, ...words } = labels.mode.provider_draft;
    const via = { connection: "K", service: "Gmail", files: 2 };
    const texts: Record<string, string> = {
      delivery: words.delivery("Gmail"),
      approveHint: words.approveHint(via),
      approveAgainHint: words.approveAgainHint(via),
      askHint: words.askHint(via),
      checkInstruction: words.checkInstruction("x", "Gmail"),
      instruction: words.instruction("x", { thread: true, via: "Gmail" }, 2),
      approvedCode: words.approvedCode(MATTER, "a".repeat(64)),
      askText: words.askText(via),
      pendingHint: words.pendingHint("Gmail"),
      uncertainBody: words.uncertainBody("Gmail"),
    };
    for (const [name, word] of Object.entries(words))
      if (typeof word === "string") texts[name] = word;
    // Nothing the mode says is left out here.
    expect(Object.keys(texts).sort()).toEqual(Object.keys(words).sort());
    // A reply the owner has sent from the service is sent, in either mode.
    const states = (of: Record<string, string>) =>
      Object.entries(of).flatMap(([state, word]) =>
        state === "sent" ? [] : [word],
      );
    const { short, full } = labels.draftWords.byMode.provider_draft;
    const all = [
      ...Object.values(texts),
      ...Object.values(failedWhy).map((why) => why("Gmail")),
      ...states(short),
      ...states(full),
      labels.draftWords.draftedShort("Gmail"),
      labels.draftWords.draftedState("Gmail"),
      labels.draftWords.discardedState,
      labels.approval.resolvedDraftedStays("Gmail"),
    ];
    expect(all.map((text) => saysSent(text, language)).filter(Boolean)).toEqual(
      [],
    );
  });

  it.each(languages)("on any screen of it (%s)", (language, labels) => {
    const attempt = delivery({ outcome: "failed", error_code: "timeout" });
    const unclear = delivery({ outcome: "unknown", error_code: "timeout" });
    const screens: Partial<Draft>[] = [
      {},
      { recipients: [], body: "", reply_target: null },
      {
        approval_withdrawn_at: "2026-12-11T09:12:00Z",
        approval_withdrawn_fields: ["body", "attachments"],
      },
      { body: "Hej\u200b" },
      { approval_requires: "shows_v3" },
      { deliveries: [attempt, unclear] },
      { state: "approved", approval_expires_at: "2026-12-12T09:20:00Z" },
      { state: "delivery_pending", deliveries: [delivery()] },
      { state: "delivery_unknown", deliveries: [unclear] },
      { state: "failed", deliveries: [attempt] },
      {
        state: "provider_draft",
        deliveries: [delivery({ outcome: "drafted" })],
      },
    ];
    for (const one of screens)
      for (const noChat of [false, true]) {
        show(
          {
            body: "Hej",
            subject: "x",
            destination: asDraft(),
            attachments: [file("a.pdf")],
            ...one,
          },
          { labels, noChat, around: { item: item({ id: MATTER }) } },
        );
        expect(saysSent(document.body.textContent, language)).toBeNull();
        cleanup();
      }
  });
});
