import { describe, expect, it } from "vitest";

import { nextMonday, weekdaysAfter } from "@/features/communications-app/days";

// Noon UTC, so the owner's zone (Europe/Stockholm by default) is on the same calendar day.
const tuesday = new Date("2026-12-01T12:00:00Z");
const thursday = new Date("2026-12-03T12:00:00Z");
const sunday = new Date("2026-12-06T12:00:00Z");

describe("the matter's quick days", () => {
  it("counts three weekdays on, skipping the weekend", () => {
    expect(weekdaysAfter(3, tuesday)).toBe("2026-12-04");
    expect(weekdaysAfter(3, thursday)).toBe("2026-12-08");
    expect(weekdaysAfter(1, sunday)).toBe("2026-12-07");
  });

  it("reads next week as the Monday after today", () => {
    expect(nextMonday(tuesday)).toBe("2026-12-07");
    expect(nextMonday(sunday)).toBe("2026-12-07");
    expect(nextMonday(new Date("2026-12-07T12:00:00Z"))).toBe("2026-12-14");
  });
});
