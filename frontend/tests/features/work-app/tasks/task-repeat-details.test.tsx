import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  taskPlaceLabelsEn,
  taskPlaceLabelsSv,
} from "@/features/work-app/tasks/task-place-labels";
import { TaskRepeat } from "@/features/work-app/tasks/task-repeat";

/* The repeat details under the repeat row (a simulated render of the component, not a real host): the weekday question,
   seven weekday buttons, the hint without a day, and the line with the next occurrence. */

const weekly = {
  frequency: "weekly" as const,
  interval: 1,
  weekdays: [4],
  day_of_month: null,
  last_weekday: false,
  mode: "from_completion" as const,
  until: null,
};

describe("the repeat details of a Task", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Friday 20 November 2026, 10:00 in Stockholm.
    vi.setSystemTime(new Date("2026-11-20T09:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  function show(
    rule: Parameters<typeof TaskRepeat>[0]["rule"],
    words = taskPlaceLabelsSv,
    dueAt: string | null = null,
  ) {
    return render(
      <TaskRepeat
        rule={rule}
        title="Måla taket"
        words={words}
        writable
        busy={false}
        dueAt={dueAt}
        onChoose={() => undefined}
      />,
    );
  }

  it("asks which days, shows seven weekday buttons and the next occurrence for a weekly rule", () => {
    show({ ...weekly, weekdays: [1] });
    expect(screen.getByText("Vilka dagar?")).toBeVisible();
    const days = within(
      screen.getByRole("group", { name: "Veckodagar för Måla taket" }),
    );
    expect(days.getAllByRole("button")).toHaveLength(7);
    expect(days.getByRole("button", { name: "tisdag" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // Without a due date the next run takes the completion's time, 10:00 now.
    expect(screen.getByText("Nästa gång: tis 24 nov kl 10:00")).toBeVisible();
    expect(screen.queryByText(/Utan vald dag/)).toBeNull();
  });

  it("says what happens without a chosen day, in Swedish and English", () => {
    const { unmount } = show({ ...weekly, weekdays: [] });
    expect(
      screen.getByText(
        "Utan vald dag: en vecka efter att uppgiften bockats av.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Nästa gång: fre 27 nov kl 10:00")).toBeVisible();
    unmount();

    show({ ...weekly, interval: 2, weekdays: [] }, taskPlaceLabelsEn);
    expect(screen.getByText("Which days?")).toBeVisible();
    expect(
      screen.getByText("No day chosen: two weeks after the task is completed."),
    ).toBeVisible();
    expect(screen.getByText("Next: Fri 4 Dec 10:00 am")).toBeVisible();
  });

  it("shows the next occurrence of a monthly rule from the due date, and no weekday question", () => {
    show(
      { ...weekly, frequency: "monthly", weekdays: [] },
      taskPlaceLabelsSv,
      "2026-11-15T22:59:00Z",
    );
    expect(screen.queryByText("Vilka dagar?")).toBeNull();
    expect(screen.getByText("Nästa gång: tis 15 dec")).toBeVisible();
  });

  it("offers what the next date counts from, and one tap changes only the mode", () => {
    const onChoose = vi.fn();
    render(
      <TaskRepeat
        rule={{ ...weekly, frequency: "yearly", weekdays: [] }}
        title="Måla taket"
        words={taskPlaceLabelsSv}
        writable
        busy={false}
        dueAt="2026-03-01T08:00:00Z"
        onChoose={onChoose}
      />,
    );
    const group = within(
      screen.getByRole("group", { name: "Räknas från för Måla taket" }),
    );
    expect(group.getByRole("button", { name: "Avbockning" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText("Räknas från när uppgiften bockas av."),
    ).toBeVisible();

    group.getByRole("button", { name: "Fast kalender" }).click();

    expect(onChoose).toHaveBeenCalledWith({
      recurrence: { frequency: "yearly", interval: 1, mode: "fixed_calendar" },
    });
  });

  it("shows a fixed-calendar rule's mode and the next date from the due date, in English", () => {
    show(
      { ...weekly, frequency: "yearly", weekdays: [], mode: "fixed_calendar" },
      taskPlaceLabelsEn,
      "2026-03-01T08:00:00Z",
    );
    expect(
      screen.getByRole("button", { name: "Fixed calendar" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText(
        "Follows the calendar, even when the task is completed early or late.",
      ),
    ).toBeVisible();
    expect(screen.getByText("Next: Mon 1 Mar 2027 9:00 am")).toBeVisible();
  });

  it("keeps a timed Task's time of day from the completion, and a bare date bare", () => {
    // Due 09:00 Stockholm, completed now at 10:00: the next day counts from now, at 09:00 (backend 20289ebb).
    const { unmount } = show(
      { ...weekly, frequency: "daily", weekdays: [] },
      taskPlaceLabelsSv,
      "2026-11-20T08:00:00Z",
    );
    expect(screen.getByText("Nästa gång: lör 21 nov kl 09:00")).toBeVisible();
    unmount();
    // Due 23:59 (a bare date): no time of day.
    show(
      { ...weekly, frequency: "daily", weekdays: [] },
      taskPlaceLabelsEn,
      "2026-11-20T22:59:00Z",
    );
    expect(screen.getByText("Next: Sat 21 Nov")).toBeVisible();
  });

  it("on a fixed calendar keeps a grid day whose time is still ahead", () => {
    // Every third day from Tuesday 17 November 11:00; completed on the grid day Friday 20th at 10:00: still today, 11:00.
    show(
      {
        ...weekly,
        frequency: "daily",
        interval: 3,
        weekdays: [],
        mode: "fixed_calendar",
      },
      taskPlaceLabelsSv,
      "2026-11-17T10:00:00Z",
    );
    expect(screen.getByText("Nästa gång: fre 20 nov kl 11:00")).toBeVisible();
  });

  it("shows nothing for a Task that does not repeat", () => {
    show(null);
    expect(screen.queryByText(/Nästa gång/)).toBeNull();
    expect(screen.queryByText("Vilka dagar?")).toBeNull();
  });
});
