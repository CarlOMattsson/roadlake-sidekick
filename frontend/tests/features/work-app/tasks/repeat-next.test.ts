import { describe, expect, it } from "vitest";

import {
  BARE_DATE_MINUTE,
  dayText,
  minuteText,
  nextOccurrence,
  weekdayOf,
  type NextRule,
  type WallTime,
} from "@/features/work-app/tasks/repeat-next";

/*
 * The next occurrence of a repeat rule, mirroring RecurrenceRule.next_due_at in the backend (the expected days follow its
 * rules by hand; the cases under "the time of day" are the backend's own, from tests/unit/test_task_recurrence*.py).
 * `today` stands for the day the Task is completed, Friday 20 November 2026 at 10:00 unless a case says otherwise; a
 * due day without a time is a bare date (23:59).
 */

const DAY_MS = 86_400_000;
const day = (year: number, month: number, date: number) =>
  Math.round(Date.UTC(year, month - 1, date) / DAY_MS);
const FRIDAY = day(2026, 11, 20);
const TEN = 10 * 60;

function next(
  rule: NextRule,
  options: { today?: number; due?: number | null } = {},
): string | null {
  const found = nextOccurrence(
    rule,
    { day: options.today ?? FRIDAY, minute: TEN },
    options.due == null ? null : { day: options.due, minute: BARE_DATE_MINUTE },
  );
  return found === null ? null : dayText(found.day);
}

/** A wall time from `YYYY-MM-DD HH:MM`. */
function at(text: string): WallTime {
  const [date, clock] = text.split(" ") as [string, string];
  const [year, month, date_] = date.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const [hour, minute] = clock.split(":").map(Number) as [number, number];
  return { day: day(year, month, date_), minute: hour * 60 + minute };
}

/** The next occurrence as `YYYY-MM-DD HH:MM`, completed at `now` with the Task due at `due`. */
function nextAt(rule: NextRule, now: string, due?: string): string | null {
  const found = nextOccurrence(rule, at(now), due ? at(due) : null);
  return found === null
    ? null
    : `${dayText(found.day)} ${minuteText(found.minute)}`;
}

describe("weekdayOf", () => {
  it("counts Monday as 0 like the rule's weekdays", () => {
    expect(weekdayOf(FRIDAY)).toBe(4);
    expect(weekdayOf(day(2026, 11, 22))).toBe(6);
    expect(weekdayOf(day(2026, 11, 23))).toBe(0);
    expect(weekdayOf(day(1969, 12, 31))).toBe(2);
  });
});

describe("the next occurrence of a daily or weekly rule", () => {
  it("adds the interval in days for a daily rule", () => {
    expect(next({ frequency: "daily", interval: 1 })).toBe("2026-11-21");
    expect(next({ frequency: "daily", interval: 3 })).toBe("2026-11-23");
  });

  it("is a whole number of weeks after completion when no weekday is chosen", () => {
    expect(next({ frequency: "weekly", interval: 1, weekdays: [] })).toBe(
      "2026-11-27",
    );
    expect(next({ frequency: "weekly", interval: 2 })).toBe("2026-12-04");
  });

  it("takes the first chosen weekday after today for a weekly rule", () => {
    expect(next({ frequency: "weekly", interval: 1, weekdays: [1] })).toBe(
      "2026-11-24",
    );
    expect(next({ frequency: "weekly", interval: 1, weekdays: [0, 3] })).toBe(
      "2026-11-23",
    );
    // The same weekday as today is a week ahead, never today.
    expect(next({ frequency: "weekly", interval: 1, weekdays: [4] })).toBe(
      "2026-11-27",
    );
  });

  it("stays in this week for every other week while a chosen weekday is ahead, else jumps two weeks", () => {
    expect(
      next({ frequency: "weekly", interval: 2, weekdays: [0, 4, 5] }),
    ).toBe("2026-11-21");
    expect(next({ frequency: "weekly", interval: 2, weekdays: [0, 3] })).toBe(
      "2026-11-30",
    );
    expect(next({ frequency: "weekly", interval: 2, weekdays: [4] })).toBe(
      "2026-12-04",
    );
  });
});

describe("the next occurrence of a monthly rule", () => {
  it("keeps the day the Task is due on, from the month it is due in", () => {
    expect(next({ frequency: "monthly" }, { due: day(2026, 11, 15) })).toBe(
      "2026-12-15",
    );
    expect(next({ frequency: "monthly" })).toBe("2026-12-20");
  });

  it("clamps day 31 to the end of a shorter month", () => {
    expect(next({ frequency: "monthly" }, { today: day(2026, 1, 31) })).toBe(
      "2026-02-28",
    );
    expect(next({ frequency: "monthly" }, { today: day(2028, 1, 31) })).toBe(
      "2028-02-29",
    );
  });

  it("steps past a long-overdue due date until the occurrence is after today", () => {
    expect(next({ frequency: "monthly" }, { due: day(2026, 8, 10) })).toBe(
      "2026-12-10",
    );
    expect(next({ frequency: "monthly" }, { due: day(2026, 10, 31) })).toBe(
      "2026-11-30",
    );
  });

  it("wraps the year and counts the interval in months", () => {
    expect(next({ frequency: "monthly" }, { today: day(2026, 12, 20) })).toBe(
      "2027-01-20",
    );
    expect(
      next({ frequency: "monthly", interval: 3 }, { due: day(2026, 11, 15) }),
    ).toBe("2027-02-15");
  });

  it("uses a day of the month of its own", () => {
    expect(next({ frequency: "monthly", day_of_month: 5 })).toBe("2026-12-05");
    expect(next({ frequency: "monthly", day_of_month: 31 })).toBe("2026-12-31");
  });

  it("falls on the last Monday to Friday of the month", () => {
    // December 2026 ends on a Thursday, February 2026 on a Saturday, May 2027 on a Monday.
    expect(next({ frequency: "monthly", last_weekday: true })).toBe(
      "2026-12-31",
    );
    expect(
      next(
        { frequency: "monthly", last_weekday: true },
        { today: day(2026, 1, 15) },
      ),
    ).toBe("2026-02-27");
    expect(
      next(
        { frequency: "monthly", last_weekday: true },
        { today: day(2027, 4, 10) },
      ),
    ).toBe("2027-05-31");
    // A Sunday end falls back two days.
    expect(
      next(
        { frequency: "monthly", last_weekday: true },
        { today: day(2026, 12, 10) },
      ),
    ).toBe("2027-01-29");
  });
});

describe("the next occurrence of a yearly rule", () => {
  it("is the same date next year, or the 28th when 29 February does not exist", () => {
    expect(next({ frequency: "yearly" })).toBe("2027-11-20");
    expect(next({ frequency: "yearly" }, { today: day(2028, 2, 29) })).toBe(
      "2029-02-28",
    );
    expect(
      next({ frequency: "yearly", interval: 4 }, { today: day(2028, 2, 29) }),
    ).toBe("2032-02-29");
  });
});

describe("the next occurrence of a fixed-calendar rule", () => {
  const fixed = { mode: "fixed_calendar" as const };

  it("keeps a yearly date when the Task is completed late or early", () => {
    const yearly = { frequency: "yearly" as const, ...fixed };
    // Due 1 March 2026, completed 20 November 2026: next 1 March 2027, not 20 November 2027.
    expect(next(yearly, { due: day(2026, 3, 1) })).toBe("2027-03-01");
    // Due 1 March 2027, completed early: a whole year past the due date.
    expect(next(yearly, { due: day(2027, 3, 1) })).toBe("2028-03-01");
    // Years overdue still lands on the next future date.
    expect(next(yearly, { due: day(2023, 3, 1) })).toBe("2027-03-01");
  });

  it("moves 29 February to the 28th in a year without one", () => {
    expect(
      next(
        { frequency: "yearly", ...fixed },
        { today: day(2028, 2, 29), due: day(2028, 2, 29) },
      ),
    ).toBe("2029-02-28");
  });

  it("steps whole days and weeks from the due day", () => {
    expect(
      next(
        { frequency: "daily", interval: 3, ...fixed },
        { due: day(2026, 11, 1) },
      ),
    ).toBe("2026-11-22");
    expect(
      next(
        { frequency: "weekly", interval: 2, ...fixed },
        { due: day(2026, 11, 2) },
      ),
    ).toBe("2026-11-30");
  });

  it("keeps the due week's grid for weekdays in every other week", () => {
    const rule = {
      frequency: "weekly" as const,
      interval: 2,
      weekdays: [0, 3],
      ...fixed,
    };
    // Due Monday 9 November: the grid weeks are 9 and 23 November; on Friday 20th the next is Monday 23rd.
    expect(next(rule, { due: day(2026, 11, 9) })).toBe("2026-11-23");
  });

  it("counts a monthly rule from the due month", () => {
    expect(
      next(
        { frequency: "monthly", day_of_month: 15, ...fixed },
        { due: day(2026, 11, 15) },
      ),
    ).toBe("2026-12-15");
  });
});

describe("the end of a rule", () => {
  it("gives nothing when the next occurrence is after the end date", () => {
    expect(next({ frequency: "daily", until: "2026-11-20" })).toBeNull();
    expect(next({ frequency: "daily", until: "2026-11-21" })).toBe(
      "2026-11-21",
    );
  });

  it("gives nothing for an interval the server would refuse", () => {
    expect(next({ frequency: "daily", interval: 0 })).toBeNull();
    expect(next({ frequency: "daily", interval: 13 })).toBeNull();
  });
});

describe("the time of day of the next occurrence", () => {
  const fixed = { mode: "fixed_calendar" as const };

  it("from the completion counts the days from the completion, at the due date's time", () => {
    // test_recurring_completion_reopens_same_task_and_keeps_history: due and done Friday 21 August 10:00.
    expect(
      nextAt(
        { frequency: "weekly", weekdays: [4] },
        "2026-08-21 10:00",
        "2026-08-21 10:00",
      ),
    ).toBe("2026-08-28 10:00");
    // Backend 20289ebb: due at 09:00, done at 14:05, the next run is tomorrow at 09:00.
    expect(
      nextAt({ frequency: "daily" }, "2026-11-20 14:05", "2026-11-20 09:00"),
    ).toBe("2026-11-21 09:00");
    // A bare date stays a bare date.
    expect(
      nextAt({ frequency: "daily" }, "2026-11-20 14:05", "2026-11-20 23:59"),
    ).toBe("2026-11-21 23:59");
    // Without a due date the completion's time stands.
    expect(nextAt({ frequency: "daily" }, "2026-11-20 14:05")).toBe(
      "2026-11-21 14:05",
    );
    // test_a_monthly_rule_without_a_day_keeps_the_day_the_task_was_due.
    expect(
      nextAt({ frequency: "monthly" }, "2026-11-03 09:00", "2026-11-15 09:00"),
    ).toBe("2026-12-15 09:00");
    // test_old_stored_rule_without_a_mode_counts_from_completion (a year from the completion, at the due time).
    expect(
      nextAt({ frequency: "yearly" }, "2026-04-01 10:00", "2026-03-12 08:00"),
    ).toBe("2027-04-01 08:00");
  });

  it("on a fixed calendar keeps the due date's time, not the completion's", () => {
    // test_the_due_dates_wall_clock_time_is_kept_not_the_completions.
    expect(
      nextAt(
        { frequency: "yearly", ...fixed },
        "2026-11-28 21:45",
        "2026-03-01 09:00",
      ),
    ).toBe("2027-03-01 09:00");
  });

  it("on a fixed calendar reads the time: a grid day whose time is still ahead is the next one", () => {
    // test_daily_skips_the_days_that_have_passed_and_stays_on_the_due_time.
    const rule = { frequency: "daily" as const, interval: 3, ...fixed };
    const due = "2026-08-01 09:00";
    expect(nextAt(rule, "2026-08-31 10:00", due)).toBe("2026-09-03 09:00");
    expect(nextAt(rule, "2026-08-31 08:00", due)).toBe("2026-08-31 09:00");
    expect(nextAt(rule, "2026-07-20 08:00", due)).toBe("2026-08-04 09:00");
    // test_a_task_completed_on_its_due_day_moves_a_whole_step.
    expect(
      nextAt(
        { frequency: "daily", ...fixed },
        "2026-08-01 10:00",
        "2026-08-01 09:00",
      ),
    ).toBe("2026-08-02 09:00");
  });

  it("on a fixed calendar steps whole weeks, and keeps the due week's grid for weekdays", () => {
    // test_weekly_without_weekdays_steps_whole_weeks_from_the_due_date.
    const weeks = { frequency: "weekly" as const, interval: 2, ...fixed };
    expect(nextAt(weeks, "2026-08-20 08:00", "2026-08-03 08:00")).toBe(
      "2026-08-31 08:00",
    );
    expect(nextAt(weeks, "2026-08-01 08:00", "2026-08-03 08:00")).toBe(
      "2026-08-17 08:00",
    );
    // test_weekly_weekdays_with_an_interval_keep_the_due_weeks_grid (due Monday 3 August 08:00).
    const days = { ...weeks, weekdays: [0, 3] };
    expect(nextAt(days, "2026-08-03 09:00", "2026-08-03 08:00")).toBe(
      "2026-08-06 08:00",
    );
    expect(nextAt(days, "2026-08-12 08:00", "2026-08-03 08:00")).toBe(
      "2026-08-17 08:00",
    );
    expect(nextAt(days, "2026-08-17 12:00", "2026-08-03 08:00")).toBe(
      "2026-08-20 08:00",
    );
    // test_weekly_weekdays_completed_early_do_not_skip_the_coming_day.
    expect(
      nextAt(
        { frequency: "weekly", weekdays: [0, 3], ...fixed },
        "2026-08-03 07:00",
        "2026-08-06 08:00",
      ),
    ).toBe("2026-08-10 08:00");
  });

  it("on a fixed calendar counts months from the due month, clamps and keeps the last weekday", () => {
    // test_monthly_counts_from_the_due_month_and_is_never_overdue.
    const rule = { frequency: "monthly" as const, day_of_month: 15, ...fixed };
    expect(nextAt(rule, "2026-09-20 08:00", "2026-08-15 08:00")).toBe(
      "2026-10-15 08:00",
    );
    expect(nextAt(rule, "2026-07-01 08:00", "2026-08-15 08:00")).toBe(
      "2026-09-15 08:00",
    );
    expect(nextAt(rule, "2026-08-14 08:00", "2026-08-15 08:00")).toBe(
      "2026-09-15 08:00",
    );
    // test_monthly_month_end_clamps_and_the_last_weekday_is_kept.
    expect(
      nextAt(
        { frequency: "monthly", day_of_month: 31, ...fixed },
        "2027-01-31 12:00",
        "2027-01-31 08:00",
      ),
    ).toBe("2027-02-28 08:00");
    expect(
      nextAt(
        { frequency: "monthly", last_weekday: true, ...fixed },
        "2026-08-31 12:00",
        "2026-08-31 08:00",
      ),
    ).toBe("2026-09-30 08:00");
  });

  it("on a fixed calendar without a due date counts from the completion, at its time", () => {
    // test_a_rule_without_a_due_date_counts_from_the_completion.
    expect(nextAt({ frequency: "yearly", ...fixed }, "2026-08-21 10:00")).toBe(
      "2027-08-21 10:00",
    );
    expect(
      nextAt(
        { frequency: "weekly", weekdays: [4], ...fixed },
        "2026-08-21 10:00",
      ),
    ).toBe("2026-08-28 10:00");
  });

  it("keeps a bare date bare on a fixed calendar: 23:59, a whole step on", () => {
    expect(
      nextAt(
        { frequency: "daily", ...fixed },
        "2026-11-20 10:00",
        "2026-11-20 23:59",
      ),
    ).toBe("2026-11-21 23:59");
  });

  it("ends a fixed rule at its end date", () => {
    // test_until_ends_a_fixed_rule.
    const rule = {
      frequency: "yearly" as const,
      until: "2027-12-31",
      ...fixed,
    };
    expect(nextAt(rule, "2026-11-28 08:00", "2026-03-01 08:00")).toBe(
      "2027-03-01 08:00",
    );
    expect(nextAt(rule, "2027-04-01 08:00", "2027-03-01 08:00")).toBeNull();
  });
});
