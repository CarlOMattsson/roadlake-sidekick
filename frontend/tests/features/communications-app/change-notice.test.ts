import { describe, expect, it } from "vitest";

import {
  changeSummary,
  noticeBody,
} from "@/features/communications-app/change-notice";
import {
  communicationsEn,
  communicationsSv,
} from "@/features/communications-app/labels";

// One person whose address was swapped: the same name before and after.
const swapped = {
  added: ["Anna <anna@annan.example>"],
  removed: ["Anna <anna@firma.example>"],
};

describe("what changed in the recipients", () => {
  it("names the address of a recipient added or removed, so a swapped address under the same name shows", () => {
    const summary = changeSummary(communicationsSv, ["recipients"], swapped, 1);
    expect(summary).toContain("anna@annan.example");
    expect(summary).toContain("anna@firma.example");
    const body = noticeBody(
      communicationsSv,
      "withdrawn",
      ["recipients"],
      swapped,
      1,
    );
    expect(body).toContain("anna@annan.example");
    expect(body).toContain("anna@firma.example");
  });

  it("keeps a bare address as it is", () => {
    expect(
      changeSummary(
        communicationsEn,
        ["recipients"],
        { added: ["kassoren@foreningen.example"], removed: [] },
        3,
      ),
    ).toBe("To 3 recipients · 1 new: kassoren@foreningen.example");
  });

  it("says the recipients changed when the server names nobody in its lists", () => {
    const body = noticeBody(
      communicationsSv,
      "withdrawn",
      ["recipients"],
      { added: [], removed: [] },
      3,
    );
    expect(body).toBe(communicationsSv.approval.recipientsUnknown(3));
  });
});
