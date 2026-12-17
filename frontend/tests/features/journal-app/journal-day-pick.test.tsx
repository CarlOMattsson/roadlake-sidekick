import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DayStrip, type DayStripProps } from "@/features/journal-app/day-strip";
import type { DayPickToggle } from "@/features/journal-app/day-pick";
import { dayStripLabelsEn } from "@/features/journal-app/day-strip-labels";
import {
  EntryTextForm,
  type LeaveForm,
} from "@/features/journal-app/entry-write";
import { journalEn } from "@/features/journal-app/labels";

// 2026-10-25 is a Sunday; the shown day is Wednesday 21 October, in the week 19–25 October.
const TODAY = "2026-10-25";
const SELECTED = "2026-10-21";

/** The head as wide as a 320 px phone's content (288 px at a 16 px root), narrower than seven 48 px days. */
function narrow(width = 288) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
}

/** The heading as the day view draws it: the toggle's button between the arrows when there is a toggle. */
function heading(toggle: DayPickToggle | undefined) {
  return (
    <h2>
      {toggle ? (
        <button
          type="button"
          className="sk-day-pick-toggle"
          aria-expanded={toggle.expanded}
          aria-controls={toggle.controls}
          aria-label={`Wed 21 October, ${toggle.label}`}
          onClick={toggle.onToggle}
        >
          Wed 21 October
        </button>
      ) : (
        "Wednesday 21 October"
      )}
    </h2>
  );
}

function props(overrides: Partial<DayStripProps> = {}): DayStripProps {
  return {
    selected: SELECTED,
    today: TODAY,
    daysWithEntries: ["2026-10-20"],
    labels: dayStripLabelsEn,
    onSelect: vi.fn(),
    head: <div>room head</div>,
    heading,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the narrow day head", () => {
  it("keeps the seven days where they fit as 48 px targets", () => {
    narrow(351);
    render(<DayStrip {...props()} />);
    expect(document.querySelectorAll(".sk-day-strip-day")).toHaveLength(7);
    expect(
      screen.queryByRole("button", { name: /Choose a day$/ }),
    ).not.toBeInTheDocument();
  });

  it("is one row, ‹ the day's heading ›, where they do not, and the arrows step a day", async () => {
    narrow();
    const onSelect = vi.fn();
    render(<DayStrip {...props({ onSelect })} />);
    expect(document.querySelectorAll(".sk-day-strip-day")).toHaveLength(0);
    const head = document.querySelector(".sk-day-strip-head")!;
    expect(head).toHaveAttribute("data-compact", "true");
    expect(head.querySelector("h2")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Previous day" }));
    expect(onSelect).toHaveBeenLastCalledWith("2026-10-20");
    await userEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(onSelect).toHaveBeenLastCalledWith("2026-10-22");
  });

  it("shows a day's count in the list, only above one, and names it", async () => {
    narrow();
    render(
      <DayStrip
        {...props({
          daysWithEntries: ["2026-10-20", "2026-10-22"],
          entryCounts: { "2026-10-20": 2, "2026-10-22": 1 },
        })}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Choose a day$/ }),
    );
    const row = (date: string) =>
      document.querySelector<HTMLElement>(`button[data-date="${date}"]`)!;
    expect(row("2026-10-20")).toHaveAccessibleName(/2 notes$/);
    expect(
      row("2026-10-20").querySelector(".sk-day-pick-count"),
    ).toHaveTextContent("2");
    expect(row("2026-10-22")).toHaveAccessibleName(/has entries$/);
    expect(row("2026-10-22").querySelector(".sk-day-pick-count")).toBeNull();
  });

  it("offers no step past today", async () => {
    narrow();
    const onSelect = vi.fn();
    render(<DayStrip {...props({ selected: TODAY, onSelect })} />);
    const next = screen.getByRole("button", { name: "Next day" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(next);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("opens the week as one row a day under the heading, and a chosen day closes it", async () => {
    narrow();
    const onSelect = vi.fn();
    render(<DayStrip {...props({ onSelect })} />);
    const toggle = screen.getByRole("button", { name: /Choose a day$/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = document.getElementById(
      toggle.getAttribute("aria-controls")!,
    )!;
    const rows = list.querySelectorAll("button[data-date]");
    expect(rows).toHaveLength(7);
    expect(
      screen.getByRole("button", { name: "Tuesday 20 October, has entries" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Wednesday 21 October, selected" }),
    ).toHaveAttribute("aria-current", "date");
    expect(
      screen.getByRole("button", { name: "Sunday 25 October, Today" }),
    ).toBeEnabled();
    // The week's own arrows stand over the list.
    expect(
      screen.getByRole("button", { name: "Previous week" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Tuesday 20 October, has entries" }),
    );
    expect(onSelect).toHaveBeenCalledWith("2026-10-20");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });

  it("closes the list on Escape and gives the focus back to the heading", async () => {
    narrow();
    const onSelect = vi.fn();
    render(<DayStrip {...props({ onSelect })} />);
    const toggle = screen.getByRole("button", { name: /Choose a day$/ });
    await userEvent.click(toggle);
    const row = screen.getByRole("button", {
      name: "Monday 19 October",
    });
    row.focus();
    fireEvent.keyDown(row, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("over a tag list has no day to step from: 'Choose a day' alone, the list's heading under it", async () => {
    narrow();
    const onSelect = vi.fn();
    render(
      <DayStrip
        {...props({ unmarked: true, onSelect, heading: <h2>Tagged</h2> })}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Previous day" }),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector(".sk-day-strip-title--below h2"),
    ).toHaveTextContent("Tagged");
    await userEvent.click(screen.getByRole("button", { name: "Choose a day" }));
    // In a tag list the shown day is not chosen, so choosing it opens it.
    await userEvent.click(
      screen.getByRole("button", { name: "Wednesday 21 October" }),
    );
    expect(onSelect).toHaveBeenCalledWith(SELECTED);
  });

  it("inline, without the room head, keeps the heading on its row and puts 'Choose a day' between the arrows", async () => {
    narrow();
    const onSelect = vi.fn();
    render(
      <DayStrip
        {...props({ head: undefined, onSelect, more: <button>More</button> })}
      />,
    );
    // No week that scrolls sideways: the narrow head's one row, as in the room.
    expect(document.querySelectorAll(".sk-day-strip-day")).toHaveLength(0);
    expect(document.querySelector(".sk-day-strip-head")).toHaveAttribute(
      "data-compact",
      "true",
    );
    expect(
      document.querySelector(".sk-day-strip-title > h2"),
    ).toHaveTextContent("Wednesday 21 October");
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect(onSelect).toHaveBeenLastCalledWith("2026-10-22");
    const toggle = screen.getByRole("button", { name: "Choose a day" });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(
      screen.getByRole("button", { name: /^Tuesday 20 October/ }),
    );
    expect(onSelect).toHaveBeenLastCalledWith("2026-10-20");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
  });
});

describe("the form for a new entry, left from the view around it (C4)", () => {
  function form(onCancel: () => void) {
    const leave = createRef<LeaveForm>();
    render(
      <EntryTextForm
        labels={journalEn}
        kind="new"
        signatureBase="2026-10-21"
        submit={vi.fn().mockResolvedValue(undefined)}
        onCancel={onCancel}
        leaveRef={leave}
      />,
    );
    return leave;
  }

  it("goes at once when nothing is written", () => {
    const onCancel = vi.fn();
    const then = vi.fn();
    const leave = form(onCancel);
    act(() => leave.current?.(then));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(then).toHaveBeenCalledOnce();
  });

  it("asks first when something is written, and goes on only after Discard", async () => {
    const onCancel = vi.fn();
    const then = vi.fn();
    const leave = form(onCancel);
    await userEvent.type(
      screen.getByLabelText(journalEn.titleLabel),
      "Lunch with Bo",
    );
    act(() => leave.current?.(then));
    expect(screen.getByText(journalEn.discardAsk)).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    expect(then).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: journalEn.discardYes }),
    );
    expect(onCancel).toHaveBeenCalledOnce();
    expect(then).toHaveBeenCalledOnce();
  });

  it("stays, with the text, on Keep writing", async () => {
    const onCancel = vi.fn();
    const then = vi.fn();
    const leave = form(onCancel);
    await userEvent.type(
      screen.getByLabelText(journalEn.titleLabel),
      "Lunch with Bo",
    );
    act(() => leave.current?.(then));
    await userEvent.click(
      screen.getByRole("button", { name: journalEn.keepWriting }),
    );
    expect(then).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByLabelText(journalEn.titleLabel)).toHaveValue(
      "Lunch with Bo",
    );
  });
});
