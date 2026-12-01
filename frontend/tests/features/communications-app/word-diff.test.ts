import { describe, expect, it } from "vitest";
import { differs, wordDiff } from "@/features/communications-app/word-diff";

const joined = (segments: ReturnType<typeof wordDiff>, kinds: string[]) =>
  segments
    .filter((segment) => kinds.includes(segment.kind))
    .map((segment) => segment.text)
    .join("");

describe("wordDiff", () => {
  it("is one unchanged run for equal texts", () => {
    const segments = wordDiff("Hej Anna", "Hej Anna");
    expect(segments).toEqual([{ kind: "same", text: "Hej Anna" }]);
    expect(differs(segments)).toBe(false);
  });

  it("marks the word that changed, and keeps the words around it", () => {
    expect(
      wordDiff("Hej Anna, tack för offerten", "Hej Anna, tack för svaret"),
    ).toEqual([
      { kind: "same", text: "Hej Anna, tack för " },
      { kind: "del", text: "offerten" },
      { kind: "ins", text: "svaret" },
    ]);
  });

  it("marks an added sentence and a removed one", () => {
    expect(wordDiff("Hej. Hälsningar", "Hej. Vi hörs. Hälsningar")).toEqual([
      { kind: "same", text: "Hej. " },
      { kind: "ins", text: "Vi hörs. " },
      { kind: "same", text: "Hälsningar" },
    ]);
    const removed = wordDiff("Hej. Vi hörs. Hälsningar", "Hej. Hälsningar");
    expect(joined(removed, ["del"])).toBe("Vi hörs. ");
    expect(joined(removed, ["ins"])).toBe("");
  });

  it("rebuilds both texts from the segments, also when words move", () => {
    const mine = "Tack för mötet. Jag återkommer på torsdag med svar.";
    const theirs = "Jag återkommer på fredag med svar. Tack för mötet!";
    const segments = wordDiff(mine, theirs);
    expect(joined(segments, ["same", "del"])).toBe(mine);
    expect(joined(segments, ["same", "ins"])).toBe(theirs);
  });

  it("handles an empty side", () => {
    expect(wordDiff("", "Nytt")).toEqual([{ kind: "ins", text: "Nytt" }]);
    expect(wordDiff("Gammalt", "")).toEqual([{ kind: "del", text: "Gammalt" }]);
    expect(wordDiff("", "")).toEqual([]);
  });

  it("keeps a long text exact and joins neighbours of one kind", () => {
    const base = Array.from({ length: 1500 }, (_, n) => `ord${n}`);
    const changed = [...base];
    changed[700] = "ändrat";
    const segments = wordDiff(base.join(" "), changed.join(" "));
    expect(segments.filter((segment) => segment.kind !== "same")).toEqual([
      { kind: "del", text: "ord700 " },
      { kind: "ins", text: "ändrat " },
    ]);
  });
});
