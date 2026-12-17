import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { taskA, transport } from "@tests/helpers/work-app-fixtures";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import type { WorkStep } from "@/features/work-app/transport/transport";
import { WorkView } from "@/features/work-app/view/work-view";

// The square of every open Step is the same, so "Pågår" and "Blockerad" stand on a muted line under the title and in the
// check's name. Simulated-host tests (the view with a fake transport), not a real Claude or Android host.

const step = (n: number, status: string): WorkStep => ({
  id: `019f0000-0000-7000-8000-0000000000c${n}`,
  title: `Steg ${n}`,
  status,
  due_at: null,
  version: 1,
});

describe.each([
  ["English", workEn],
  ["Swedish", workSv],
] as const)("A Step's state under its title (%s)", (_name, t: WorkLabels) => {
  it("names in progress and blocked, and nothing for a Step to do or done", async () => {
    const steps = [
      step(1, "completed"),
      step(2, "todo"),
      step(3, "in_progress"),
      step(4, "blocked"),
    ];
    const { container } = render(
      <WorkView
        transport={transport({
          getTask: vi.fn().mockResolvedValue({
            task: { ...taskA, steps_total: 4, steps_done: 1 },
          }),
          listTaskSteps: vi
            .fn()
            .mockResolvedValue({ items: steps, next_cursor: null }),
        })}
        initial={{ kind: "task", id: taskA.id }}
        labels={t}
      />,
    );
    const inProgress = await screen.findByRole("checkbox", {
      name: new RegExp(`^Steg 3,\\s*${t.taskStatus.in_progress}$`),
    });
    expect(inProgress).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", {
        name: new RegExp(`^Steg 4,\\s*${t.taskStatus.blocked}$`),
      }),
    ).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Steg 2" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Steg 1" })).toBeChecked();
    expect(
      [...container.querySelectorAll(".work-step-state")].map(
        (node) => node.textContent,
      ),
    ).toEqual([t.taskStatus.in_progress, t.taskStatus.blocked]);
  });
});
