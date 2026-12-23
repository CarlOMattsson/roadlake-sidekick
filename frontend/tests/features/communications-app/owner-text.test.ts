import { describe, expect, it } from "vitest";
import {
  approvalEn,
  approvalSv,
} from "../../../src/features/communications-app/approval-labels";

/** Every text of a label set, with where it stands; a text that is made from something is made from a plain word. */
function texts(value: unknown, path: string): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") {
    const made = value as (...words: string[]) => unknown;
    return texts(made("x", "x"), `${path}()`);
  }
  return Object.entries(value ?? {}).flatMap(([key, inner]) =>
    texts(inner, `${path}.${key}`),
  );
}

describe("what the owner reads about approving a reply", () => {
  it.each([
    ["sv", approvalSv],
    ["en", approvalEn],
  ])("names no tool or field by its code name (%s)", (locale, labels) => {
    const all = texts(labels, locale);
    expect(all.length).toBeGreaterThan(150);
    expect(all.filter(([, text]) => /[a-z]_[a-z]/i.test(text))).toEqual([]);
  });
});
