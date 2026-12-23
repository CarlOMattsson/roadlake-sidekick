import { describe, expect, it } from "vitest";

import {
  changeSummary,
  noticeBody,
  type ChangeFacts,
} from "@/features/communications-app/change-notice";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";

/** The change's facts: recipients only, of a reply Claude is to send, unless said otherwise. */
const facts = (overrides: Partial<ChangeFacts>): ChangeFacts => ({
  parts: ["recipients"],
  recipients: null,
  files: null,
  recipientCount: 1,
  fileCount: 0,
  mode: "send",
  ...overrides,
});

// One person whose address was swapped: the same name before and after.
const swapped = {
  added: ["Anna <anna@annan.example>"],
  removed: ["Anna <anna@firma.example>"],
};

describe("what changed in the recipients", () => {
  it("names the address of a recipient added or removed, so a swapped address under the same name shows", () => {
    const summary = changeSummary(
      communicationsSv,
      facts({ recipients: swapped }),
    );
    expect(summary).toContain("anna@annan.example");
    expect(summary).toContain("anna@firma.example");
    const body = noticeBody(
      communicationsSv,
      "withdrawn",
      facts({ recipients: swapped }),
    );
    expect(body).toContain("anna@annan.example");
    expect(body).toContain("anna@firma.example");
  });

  it("keeps a bare address as it is", () => {
    expect(
      changeSummary(
        communicationsEn,
        facts({
          recipients: { added: ["kassoren@foreningen.example"], removed: [] },
          recipientCount: 3,
        }),
      ),
    ).toBe("To 3 recipients · 1 new: kassoren@foreningen.example");
  });

  it("says the recipients changed when the server names nobody in its lists", () => {
    const body = noticeBody(
      communicationsSv,
      "withdrawn",
      facts({ recipients: { added: [], removed: [] }, recipientCount: 3 }),
    );
    expect(body).toBe(communicationsSv.approval.recipientsUnknown(3));
  });
});

describe("a change that came while the owner confirmed", () => {
  it("says that first, then who was added, then to read it again", () => {
    expect(
      noticeBody(
        communicationsSv,
        "interrupted",
        facts({
          recipients: { added: ["Bo <bo@example.org>"], removed: [] },
          recipientCount: 2,
        }),
      ),
    ).toBe(
      "Utkastet ändrades medan du bekräftade. Mottagare: Bo (bo@example.org) lades till. Läs det igen innan du godkänner.",
    );
    expect(
      noticeBody(
        communicationsEn,
        "interrupted",
        facts({ parts: ["subject"] }),
      ),
    ).toBe(
      "The draft changed while you were confirming. Changed: the subject. Read it again before you approve.",
    );
    expect(communicationsSv.approval.interrupted).toBe("Inget godkändes");
  });
});

describe("what changed in the files", () => {
  const names = ["a.pdf", "b.pdf", "c.pdf", "d.pdf", "e.pdf"];

  it("names three and counts the rest, in the notice and over the buttons", () => {
    const change = facts({
      parts: ["files"],
      files: { added: names, removed: [], replaced: [] },
      fileCount: 5,
    });
    expect(noticeBody(communicationsSv, "withdrawn", change)).toBe(
      "Bilaga: a.pdf, b.pdf, c.pdf och 2 till lades till. Läs utkastet och godkänn igen.",
    );
    expect(changeSummary(communicationsSv, change)).toBe(
      "5 bilagor · 5 nya: a.pdf, b.pdf, c.pdf och 2 till",
    );
  });

  it("keeps a name written from right to left apart from the words round it", () => {
    const body = noticeBody(
      communicationsSv,
      "withdrawn",
      facts({
        parts: ["files"],
        files: { added: ["חשבונית.pdf"], removed: [], replaced: [] },
      }),
    );
    expect(body).toContain("\u2066חשבונית.pdf\u2069 lades till");
  });

  it("says the files, the delivery and what else changed together", () => {
    expect(
      noticeBody(
        communicationsEn,
        "withdrawn",
        facts({
          parts: ["delivery", "text", "files"],
          files: { added: [], removed: ["a.pdf"], replaced: [] },
          mode: "provider_draft",
        }),
      ),
    ).toBe(
      "Attachment removed: a.pdf. The reply is now to be saved as a draft, not sent. Also changed: the text. Read the draft and approve again.",
    );
  });
});
