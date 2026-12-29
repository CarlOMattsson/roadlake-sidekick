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
// status is written back). The control names that before the press and the receipt after it.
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
        // The count the button named: the server refuses to close a Step added since.
        2,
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
  expect(workSv.markDoneWithSteps(2)).toBe(
    "Markera uppgiften och 2 steg som klara",
  );
  expect(workSv.doneWithSteps(2)).toBe(
    "Uppgiften markerades som klar. Två steg markerades samtidigt som klara.",
  );
  expect(workSv.doneWithSteps(1)).toBe(
    "Uppgiften markerades som klar. Ett steg markerades samtidigt som klart.",
  );
  expect(workSv.doneWithSteps(14)).toBe(
    "Uppgiften markerades som klar. 14 steg markerades samtidigt som klara.",
  );
  expect(workEn.markDoneWithSteps(1)).toBe("Mark the task and 1 step as done");
  expect(workEn.doneWithSteps(2)).toBe(
    "The task was marked as done. Two steps were marked as done at the same time.",
  );
  expect(workSv.doneWithStepsShort(2)).toBe(
    "Uppgiften och två steg markerades som klara.",
  );
  expect(workEn.doneWithStepsShort(1)).toBe(
    "The task and one step were marked as done.",
  );
  expect(workSv.stepsAddedAfter(1)).toBe("Det nya steget påverkas inte.");
  expect(workEn.stepsAddedAfter(2)).toBe("The 2 new steps are not affected.");
});

it("a Step added after the marking is named in the bar before Ångra, and Ångra leaves it open", async () => {
  // The server's side: completing closes the open Steps at the Task's completion time; writing the status back opens
  // the Steps done at that time again. A Step done before, or added after, keeps what it has.
  const at = "2026-11-04T10:00:00Z";
  type Kept = WorkStep & { doneAt?: string };
  let steps: Kept[] = [
    { ...step(1, "completed"), doneAt: "2026-11-01T08:00:00Z" },
    step(2, "todo"),
    step(3, "in_progress"),
  ];
  const added: WorkStep = { ...step(4, "todo"), title: "Steg 4" };
  const host = transport({
    getTask: vi.fn(() =>
      Promise.resolve({
        task: {
          ...taskA,
          steps_total: steps.length,
          steps_done: steps.filter((entry) => entry.status === "completed")
            .length,
        },
      }),
    ),
    listTaskSteps: vi.fn(() =>
      Promise.resolve({
        items: steps.map((entry): WorkStep => ({
          id: entry.id,
          title: entry.title,
          status: entry.status,
          due_at: entry.due_at,
          version: entry.version,
        })),
        next_cursor: null,
      }),
    ),
    createTaskStep: vi.fn(() => {
      steps = [...steps, added];
      return Promise.resolve({ step: added });
    }),
    updateTask: vi.fn(
      (_id: string, version: number, changes: WorkTaskChanges) => {
        steps =
          changes.status === "completed"
            ? steps.map((entry) =>
                entry.status === "completed"
                  ? entry
                  : { ...entry, status: "completed", doneAt: at },
              )
            : steps.map((entry) =>
                entry.doneAt === at
                  ? { ...entry, status: "todo", doneAt: undefined }
                  : entry,
              );
        return Promise.resolve({
          task: { ...taskA, ...changes, version: version + 1 } as WorkTask,
        });
      },
    ),
  });
  render(
    <WorkView
      transport={host}
      initial={{ kind: "task", id: taskA.id }}
      labels={workSv}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: workSv.markDoneWithSteps(2) }),
  );
  await waitFor(() => expect(receiptText()).toBe(workSv.doneWithSteps(2)));
  await user.click(screen.getByRole("button", { name: workSv.addStep }));
  await user.type(
    screen.getByRole("textbox", { name: workSv.stepTitle }),
    "Steg 4{Enter}",
  );
  // Before Ångra: the bar says the new Step is not part of it, and names the marking Ångra undoes.
  await waitFor(() =>
    expect(receiptText()).toBe(
      `${workSv.doneWithStepsShort(2)} ${workSv.stepsAddedAfter(1)}`,
    ),
  );
  await user.click(
    within(document.querySelector(".sk-receipt-slot") as HTMLElement).getByRole(
      "button",
      { name: workSv.undoDoneMarking },
    ),
  );
  await waitFor(() => expect(host.updateTask).toHaveBeenCalledTimes(2));
  // Ångra writes the status alone; the list read again shows the two Steps the marking closed open, the one done
  // before still done, and the new one open as it was.
  expect(host.updateTask).toHaveBeenLastCalledWith(
    taskA.id,
    2,
    { status: "todo" },
    expect.any(String),
  );
  expect(
    await screen.findByRole("heading", { name: workSv.stepsProgress(1, 4) }),
  ).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Steg 1" })).toBeChecked();
  for (const name of ["Steg 2", "Steg 3", "Steg 4"])
    expect(screen.getByRole("checkbox", { name })).not.toBeChecked();
});

it("after Ångra of a Task done with three Steps, exactly the Step that was done before is done again", async () => {
  // The server's side, as migration 134 keeps it: completing the Task completes its open Steps and remembers what each
  // was; writing the status back opens those Steps with what they had.
  let steps: WorkStep[] = [
    step(1, "completed"),
    step(2, "todo"),
    step(3, "in_progress"),
  ];
  let before: WorkStep[] = [];
  const host = transport({
    getTask: vi.fn(() =>
      Promise.resolve({
        task: {
          ...taskA,
          steps_total: steps.length,
          steps_done: steps.filter((entry) => entry.status === "completed")
            .length,
        },
      }),
    ),
    listTaskSteps: vi.fn(() =>
      Promise.resolve({ items: steps, next_cursor: null }),
    ),
    updateTask: vi.fn(
      (_id: string, version: number, changes: WorkTaskChanges) => {
        if (changes.status === "completed") {
          before = steps;
          steps = steps.map((entry) => ({
            ...entry,
            status: "completed",
            version: entry.version + 1,
          }));
        } else if (changes.status) {
          steps = before.map((entry) => ({ ...entry, version: 3 }));
        }
        return Promise.resolve({
          task: { ...taskA, ...changes, version: version + 1 } as WorkTask,
        });
      },
    ),
  });
  render(
    <WorkView
      transport={host}
      initial={{ kind: "task", id: taskA.id }}
      labels={workEn}
    />,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", {
      name: workEn.markDoneWithSteps(2),
    }),
  );
  // The list is read again after the write and shows all three done.
  expect(
    await screen.findByRole("heading", { name: workEn.stepsProgress(3, 3) }),
  ).toBeInTheDocument();
  await user.click(
    within(document.querySelector(".sk-receipt-slot") as HTMLElement).getByRole(
      "button",
      { name: workEn.agendaUndo },
    ),
  );
  // Read again after Ångra: one of three done, and it is the first.
  expect(
    await screen.findByRole("heading", { name: workEn.stepsProgress(1, 3) }),
  ).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Steg 1" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Steg 2" })).not.toBeChecked();
  // Step 3 is in progress again, and says so in its name.
  expect(
    screen.getByRole("checkbox", {
      name: new RegExp(`^Steg 3,\\s*${workEn.taskStatus.in_progress}$`),
    }),
  ).not.toBeChecked();
  expect(host.listTaskSteps).toHaveBeenCalledTimes(3);
});

describe("the Steps a Task's done answer lists", () => {
  const twoOpen = [
    step(1, "completed"),
    step(2, "todo"),
    step(3, "in_progress"),
  ];

  /** A host whose update_task answer lists these Steps as closed by the write. */
  function listing(closed: string[]) {
    const host = work(twoOpen);
    vi.mocked(host.updateTask).mockImplementation(
      (_id: string, version: number, changes: WorkTaskChanges) =>
        Promise.resolve({
          task: { ...taskA, ...changes, version: version + 1 } as WorkTask,
          steps_closed: closed,
          steps_reopened: [],
        }),
    );
    return host;
  }

  async function markDone(host: WorkTransport) {
    render(
      <WorkView
        transport={host}
        initial={{ kind: "task", id: taskA.id }}
        labels={workEn}
      />,
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", {
        name: workEn.markDoneWithSteps(2),
      }),
    );
  }

  it("counts the Steps the answer lists in the receipt", async () => {
    await markDone(listing(["a", "b", "c"]));
    await waitFor(() => expect(receiptText()).toBe(workEn.doneWithSteps(3)));
  });

  it("counts the Steps open at the press when the answer lists none, as on a replay", async () => {
    await markDone(listing([]));
    await waitFor(() => expect(receiptText()).toBe(workEn.doneWithSteps(2)));
  });
});
