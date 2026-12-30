import { describe, expect, it } from "vitest";

import { healthLabelSets } from "@/features/start-app/health/labels";
import {
  answerRows,
  askedNow,
  averageBefore,
  healthRows,
  lastDays,
  momentOf,
  questionsAt,
  startLine,
  withoutLastNight,
  type HealthSummary,
} from "@/features/start-app/health/model";
import { healthSetupLabelsFor } from "@/mobile/health-setup-labels";
import {
  answered,
  dayBack,
  fullHealth,
  hours,
  measured,
  questions,
} from "../../e2e/health-fixtures";

/** Monday 23 November 2026, 13:00 in the owner's zone. */
const NOW = new Date("2026-11-23T12:00:00Z");
const night = (
  back: number,
  value: number,
  basis = "total",
): HealthSummary => ({
  category: "sleep",
  day: dayBack(back),
  value,
  basis,
  source: "app",
  read_at: "2026-11-23T06:00:00Z",
});

describe("the owner's own average", () => {
  it("is of earlier recorded days, never of the day it stands beside", () => {
    const rows = [night(0, 300), night(1, 400), night(3, 420), night(4, 440)];
    expect(averageBefore(rows, rows[0]!)).toEqual({ value: 420, of: 3 });
  });

  it("is absent below three days, and never mixes two kinds of value", () => {
    const rows = [night(0, 300), night(1, 400), night(2, 420)];
    expect(averageBefore(rows, rows[0]!)).toBeUndefined();
    const mixed = [...rows, night(3, 900, "session"), night(4, 900, "session")];
    expect(averageBefore(mixed, rows[0]!)).toBeUndefined();
  });
});

describe("the week", () => {
  it("leaves a day without a value out instead of drawing zero", () => {
    const sleep = healthRows(measured, NOW).find(
      (row) => row.category === "sleep",
    )!;
    expect(sleep.days).toHaveLength(7);
    expect(sleep.days[3]).toBeUndefined();
    expect(sleep.soFar).toBe(false);
  });

  it("says that today's movement is so far", () => {
    const steps = healthRows(measured, NOW).find(
      (row) => row.category === "steps",
    )!;
    expect(steps.soFar).toBe(true);
  });

  it("has no row for a category without a value in it", () => {
    expect(healthRows([night(9, 400)], NOW)).toEqual([]);
  });
});

describe("Start's line", () => {
  it("needs a value from today", () => {
    expect(startLine(undefined, NOW)).toBeUndefined();
    expect(startLine([night(1, 400)], NOW)).toBeUndefined();
    expect(startLine(measured, NOW)?.sleep?.value).toBe(340);
  });

  it("takes active time when there are no steps", () => {
    const rows = measured.filter((row) => row.category !== "steps");
    expect(startLine(rows, NOW)?.movement?.category).toBe("active_minutes");
  });

  it("loses last night's sleep, and only that, while the morning waits", () => {
    const rows = withoutLastNight(measured, NOW)!;
    expect(rows).toHaveLength(measured.length - 1);
    expect(startLine(rows, NOW)?.sleep).toBeUndefined();
  });
});

describe("the questions", () => {
  it("are one pair for each part of the day", () => {
    const keys = (slot: "morning" | "midday" | "evening") =>
      questionsAt({ questions }, slot).map((item) => item.key);
    expect(keys("morning")).toEqual(["sleep_quality", "energy"]);
    expect(keys("evening")).toEqual(["wellbeing", "stress"]);
    expect(questionsAt(undefined, "morning")).toEqual([]);
  });

  it.each([
    ["2026-11-23T06:29:00Z", undefined],
    ["2026-11-23T06:30:00Z", { day: "2026-11-23", slot: "morning" }],
    ["2026-11-23T09:00:00Z", undefined],
    ["2026-11-23T21:29:00Z", { day: "2026-11-23", slot: "evening" }],
  ])("stand only within the hours chosen (%s)", (at, moment) => {
    expect(askedNow({ hours }, new Date(at))).toEqual(moment);
  });

  it("are not asked where no hours are chosen", () => {
    expect(askedNow({}, new Date("2026-11-23T07:00:00Z"))).toBeUndefined();
  });

  it.each([
    [{ day: "2026-11-23", slot: "evening" }, true],
    [{ day: "2026-11-23", slot: "night" }, false],
    [{ day: "23 november", slot: "evening" }, false],
    [undefined, false],
  ])(
    "take a moment from a notification only when it is one (%j)",
    (value, ok) => {
      expect(momentOf(value) !== undefined).toBe(ok);
    },
  );
});

describe("the own answers", () => {
  it("put the same question of two parts of the day in one row, two questions in two", () => {
    const rows = answerRows(
      {
        questions,
        check_ins: [
          answered(0, "morning", { energy: 2 }),
          answered(0, "midday", { energy: 4, wellbeing: 3 }),
          answered(0, "evening", { wellbeing: 5 }),
        ],
      },
      NOW,
    );
    expect(
      rows.map(({ question, slot, days }) => [question.name.en, slot, days[6]]),
    ).toEqual([
      ["Energy", undefined, [2, 4]],
      ["Wellbeing", "midday", [3]],
      ["Wellbeing", "evening", [5]],
    ]);
  });

  it("leave out answers to another version of the question", () => {
    const old = {
      ...answered(0, "evening", { stress: 5 }),
      instrument_version: 7,
    };
    expect(answerRows({ questions, check_ins: [old] }, NOW)).toEqual([]);
  });

  it("cover the shown days", () => {
    expect(lastDays(NOW)[0]).toBe("2026-11-17");
    expect(answerRows(fullHealth, NOW)).toHaveLength(4);
  });
});

/** Every text of a label set, functions called with stand-ins. */
function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function")
    return [String((value as (...a: unknown[]) => unknown)(2, "2", "2"))];
  if (value && typeof value === "object")
    return Object.values(value).flatMap(textsOf);
  return [];
}

describe("the words", () => {
  const sets = [
    healthLabelSets.sv,
    healthLabelSets.en,
    healthSetupLabelsFor("sv"),
    healthSetupLabelsFor("en"),
  ];

  it("have the same keys in Swedish and English", () => {
    const keys = (value: unknown): unknown =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).map(([key, inner]) => [key, keys(inner)]),
          )
        : typeof value;
    expect(keys(sets[0])).toEqual(keys(sets[1]));
    expect(keys(sets[2])).toEqual(keys(sets[3]));
  });

  it("never judge, praise, grade or remind (ADR-018 section 9)", () => {
    const forbidden =
      /glömde|duktig|bra jobbat|poäng|betyg|\bmål\b|borde|oroande|streak|score|goal|grade|well done|great job|forgot|should|worrying/i;
    expect(
      sets.flatMap(textsOf).filter((text) => forbidden.test(text)),
    ).toEqual([]);
  });
});
