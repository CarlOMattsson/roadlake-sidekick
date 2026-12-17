import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { taskA, transport } from "@tests/helpers/work-app-fixtures";
import { workSv } from "@/features/work-app/shared/labels";
import type {
  WorkStep,
  WorkTask,
  WorkTransport,
} from "@/features/work-app/transport/transport";
import { WorkView } from "@/features/work-app/view/work-view";

// A Task opened again to go on with its Steps: the Steps come under the date and the done button, the rows with their
// usual values under the Steps; a running wait stays up top. Simulated-host tests (the view with a fake transport),
// not tests in a real Claude or Android host.

const steps: WorkStep[] = [1, 2].map((n) => ({
  id: `019f0000-0000-7000-8000-0000000000c${n}`,
  title: `Steg ${n}`,
  status: "todo",
  due_at: null,
  version: 1,
}));

function work(task: Partial<WorkTask>, listed: WorkStep[]): WorkTransport {
  return transport({
    getTask: vi.fn().mockResolvedValue({ task: { ...taskA, ...task } }),
    listTaskSteps: vi
      .fn()
      .mockResolvedValue({ items: listed, next_cursor: null }),
  });
}

const before = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

function open(task: Partial<WorkTask>, listed: WorkStep[]) {
  render(
    <WorkView
      transport={work(task, listed)}
      initial={{ kind: "task", id: taskA.id }}
      labels={workSv}
    />,
  );
}

describe("where a Task's property rows stand", () => {
  it("puts the Steps above the place and the wait when the Task has Steps", async () => {
    open({ steps_total: 2, steps_done: 0 }, steps);
    const step = await screen.findByText("Steg 1");
    expect(before(step, screen.getByText("Plats"))).toBe(true);
    expect(before(step, screen.getByText("Väntar på"))).toBe(true);
  });

  it("keeps a running wait above the Steps", async () => {
    open(
      {
        steps_total: 2,
        steps_done: 0,
        waiting_since: "2026-11-13T09:00:00+01:00",
      },
      steps,
    );
    const step = await screen.findByText("Steg 1");
    expect(before(screen.getByText("Väntar på"), step)).toBe(true);
    expect(before(step, screen.getByText("Plats"))).toBe(true);
  });

  it("keeps the rows under the date when the Task has no Steps", async () => {
    open({ steps_total: 0, steps_done: 0 }, []);
    const add = await screen.findByRole("button", { name: "Lägg till steg" });
    expect(before(screen.getByText("Plats"), add)).toBe(true);
  });
});
