import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { receiptText } from "@tests/helpers/receipt-bar";
import {
  KEY,
  agendaTask,
  taskA,
  transport,
} from "@tests/helpers/work-app-fixtures";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import type {
  WorkStep,
  WorkTask,
  WorkTaskChanges,
  WorkTransport,
} from "@/features/work-app/transport/transport";
import { WorkView } from "@/features/work-app/view/work-view";

// "Markera klar" completes the Task's open Steps with it (the server does it, and opens exactly those again when the
// status is written back). The control names that before the press and the receipt after it (astra review, point 6).
// Simulated-host tests (the view with a fake transport), not tests in a real Claude or Android host.

const step = (n: number, status: string): WorkStep => ({
  id: `019f0000-0000-7000-8000-0000000000b${n}`,
  title: `Steg ${n}`,
  status,
  due_at: null,
  version: 1,
});

function work(steps: WorkStep[]): WorkTransport {
  const done = steps.filter((entry) => entry.status === "completed").length;
  return transport({
    getTask: vi.fn().mockResolvedValue({
      task: { ...taskA, steps_total: steps.length, steps_done: done },
    }),
    listTaskSteps: vi
      .fn()
      .mockResolvedValue({ items: steps, next_cursor: null }),
    updateTask: vi
      .fn()
      .mockImplementation(
        (_id: string, version: number, changes: WorkTaskChanges) =>
          Promise.resolve({
            task: { ...taskA, ...changes, version: version + 1 } as WorkTask,
          }),
      ),
  });
}

describe.each([
  ["English", workEn],
  ["Swedish", workSv],
] as const)(
  "Mark as done with open Steps (%s)",
  (_name, labels: WorkLabels) => {
    const twoOpen = [
      step(1, "completed"),
      step(2, "todo"),
      step(3, "in_progress"),
    ];

    it("names the two open Steps on the button before the press", async () => {
      render(
        <WorkView
          transport={work(twoOpen)}
          initial={{ kind: "task", id: taskA.id }}
          labels={labels}
        />,
      );
      // The Task's own count (get_task) is the first answer; the Steps list then confirms it.
      expect(
        await screen.findByRole("button", {
          name: labels.markDoneWithSteps(2),
        }),
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: labels.markDone }),
      ).toBeNull();
    });

    it("says in the bar that the Task and its Steps are done, and Ångra writes the earlier status back once", async () => {
      const host = work(twoOpen);
      render(
        <WorkView
          transport={host}
          initial={{ kind: "task", id: taskA.id }}
          labels={labels}
        />,
      );
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", {
          name: labels.markDoneWithSteps(2),
        }),
      );
      await waitFor(() => expect(receiptText()).toBe(labels.doneWithSteps(2)));
      expect(host.updateTask).toHaveBeenCalledWith(
        taskA.id,
        1,
        { status: "completed" },
        expect.stringMatching(KEY),
      );
      await user.click(
        within(
          document.querySelector(".sk-receipt-slot") as HTMLElement,
        ).getByRole("button", { name: labels.agendaUndo }),
      );
      await waitFor(() => expect(host.updateTask).toHaveBeenCalledTimes(2));
      expect(host.updateTask).toHaveBeenNthCalledWith(
        2,
        taskA.id,
        2,
        { status: "todo" },
        expect.any(String),
      );
    });

    it("keeps the plain button and the plain receipt when no Step is open", async () => {
      const host = work([step(1, "completed")]);
      render(
        <WorkView
          transport={host}
          initial={{ kind: "task", id: taskA.id }}
          labels={labels}
        />,
      );
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: labels.markDone }),
      );
      await waitFor(() =>
        expect(receiptText()).toBe(
          `${labels.taskStatus.completed}: ${taskA.title}`,
        ),
      );
    });

    it("hands the count to the agenda, whose receipt says the Task and its Steps are done", async () => {
      const host = work(twoOpen);
      render(
        <WorkView
          transport={host}
          initial={{
            kind: "agenda",
            filters: {},
            page: { items: [agendaTask], next_cursor: null },
          }}
          labels={labels}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: agendaTask.title }));
      await user.click(
        await screen.findByRole("button", {
          name: labels.markDoneWithSteps(2),
        }),
      );
      expect(
        await screen.findByRole("heading", { level: 2, name: labels.agenda }),
      ).toBeInTheDocument();
      await waitFor(() => expect(receiptText()).toBe(labels.doneWithSteps(2)));
    });
  },
);

it("words the button and the receipt in Swedish and English", () => {
  expect(workSv.markDoneWithSteps(2)).toBe("Markera klar (och 2 steg)");
  expect(workSv.doneWithSteps(2)).toBe("Uppgiften och 2 steg är klara.");
  expect(workEn.markDoneWithSteps(1)).toBe("Mark as done (and 1 step)");
  expect(workEn.doneWithSteps(2)).toBe("The task and 2 steps are done.");
});
