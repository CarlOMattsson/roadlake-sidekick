import { expect, it } from "vitest";

import { triageEn } from "@/features/work-app/triage/triage-en-labels";
import { triageSv } from "@/features/work-app/triage/triage-sv-labels";

/** Every label with its path; a function is called with sample values. */
function leaves(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function")
    return [
      [path, String((value as (...args: unknown[]) => unknown)(2, 3, 4))],
    ];
  return Object.entries(value as object).flatMap(([key, one]) =>
    leaves(one, `${path}.${key}`),
  );
}

it("has every label in Swedish and English, none empty", () => {
  const sv = leaves(triageSv);
  const en = leaves(triageEn);
  expect(sv.map(([path]) => path).sort()).toEqual(
    en.map(([path]) => path).sort(),
  );
  for (const [path, text] of [...sv, ...en]) expect(text, path).not.toBe("");
});

it("says that a merge archives the duplicate and moves nothing", () => {
  expect(triageSv.mergeMeans("A")).toMatch(/arkiveras/);
  expect(triageEn.mergeMeans("A")).toMatch(/archived/);
});
