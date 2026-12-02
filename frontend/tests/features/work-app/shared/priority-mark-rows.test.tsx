import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgendaView } from "@/features/work-app/agenda/agenda";
import { BoardCard } from "@/features/work-app/board/board-card";
import { workEn, workSv } from "@/features/work-app/shared/labels";
import { TaskSummaryList } from "@/features/work-app/tasks/task-summary-list";
import type {
  WorkAgendaFrame,
  WorkItemRecord,
  WorkTaskSummary,
} from "@/features/work-app/transport/transport";
import { makeTransport } from "@tests/helpers/agenda-view-fixtures";

/*
 * The top-priority mark (issue #62): a small filled dot before the title of a Task row whose `priority_tier` is "top",
 * with a hidden word for a screen reader ("Viktigast" / "Top"). It sits inside the title's own element, so the title's
 * ellipsis and line clamp still apply to it, and no other tier draws anything. A simulated host only (jsdom has no
 * layout, so the row heights are not measured here).
 */

type Tier = "top" | "important" | "not_now" | null | undefined;

const record = (tier: Tier): WorkItemRecord => ({
  kind: "task",
  id: "019f0000-0000-7000-8000-0000000000c1",
  title: "Skicka offert",
  status: "todo",
  due_at: null,
  version: 1,
  agenda_group: "today",
  ...(tier === undefined ? {} : { priority_tier: tier }),
});

const summary = (tier: Tier): WorkTaskSummary => ({
  id: "019f0000-0000-7000-8000-0000000000c2",
  title: "Skicka offert",
  status: "todo",
  due_at: null,
  ...(tier === undefined ? {} : { priority_tier: tier }),
});

const surfaces: {
  name: string;
  draw: (tier: Tier, labels: typeof workSv) => void;
}[] = [
  {
    name: "the agenda row",
    draw: (tier, labels) => {
      const frame: WorkAgendaFrame = {
        kind: "agenda",
        filters: {},
        page: { items: [record(tier)], next_cursor: null },
      };
      render(
        <AgendaView
          frame={frame}
          onChange={vi.fn()}
          transport={makeTransport().transport}
          labels={labels}
          moves={0}
          onOpen={vi.fn()}
        />,
      );
    },
  },
  {
    name: "the board card",
    draw: (tier, labels) => {
      render(
        <ul>
          <BoardCard
            item={record(tier)}
            labels={labels}
            disabled={false}
            dragging={false}
            onOpen={vi.fn()}
            onMove={vi.fn()}
          />
        </ul>,
      );
    },
  },
  {
    name: "a Task row of a Project's or Process's list",
    draw: (tier, labels) => {
      render(
        <TaskSummaryList
          tasks={[summary(tier)]}
          labels={labels}
          empty="-"
          onOpen={vi.fn()}
        />,
      );
    },
  },
];

/** The element that holds the title text: the title button (or the plain title of a row that opens nothing). */
function titleElement(): HTMLElement {
  const text = screen.getByText("Skicka offert");
  return text.closest<HTMLElement>("button, p") ?? text;
}

describe.each(surfaces)("$name", ({ draw }) => {
  it.each([
    ["Swedish", workSv, "Viktigast"],
    ["English", workEn, "Top"],
  ] as const)("marks a top-tier Task in %s", (_name, labels, word) => {
    draw("top", labels);
    const mark = screen.getByText(word);
    // The word is for a screen reader; the dot is what is seen.
    expect(mark.closest(".sk-prio-mark")).not.toBeNull();
    expect(
      mark.closest(".sk-prio-mark")?.querySelector(".sk-prio-mark__dot"),
    ).not.toBeNull();
    // The mark sits inside the title's own element, before the title text.
    const title = titleElement();
    expect(title.contains(mark)).toBe(true);
    expect(title.textContent).toBe(`${word}Skicka offert`);
  });

  it.each([["important"], ["not_now"], [null], [undefined]] as const)(
    "marks nothing for tier %s",
    (tier) => {
      draw(tier, workSv);
      expect(screen.getByText("Skicka offert")).toBeTruthy();
      expect(document.querySelector(".sk-prio-mark")).toBeNull();
      expect(screen.queryByText("Viktigast")).toBeNull();
    },
  );
});
