import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { fillLabel } from "@/features/work-app/agenda/agenda-undo";
import { workEn } from "@/features/work-app/shared/labels";
import type { WorkItemRecord } from "@/features/work-app/transport/transport";
import {
  TASK_ID,
  makeTransport,
  receiptBar,
  renderAgenda,
  resetAgendaEnvironment,
  rowOf,
  task,
} from "@tests/helpers/agenda-view-fixtures";

// An open Task with open Steps says so in its meta line ("2 steps left", after the Project), and its ring names them
// ("Mark … and its 2 remaining steps as done"), so the ticking is known to close the Steps too. The receipt after the
// tick names the Steps it marked, and Ångra writes the Task's earlier status back (the server opens those Steps again).

afterEach(resetAgendaEnvironment);

/** The open-Steps part of a row's meta line, or null when the row has none. */
function stepsPartOf(title: string): string | null {
  return rowOf(title).querySelector(".work-card-steps")?.textContent ?? null;
}

it("an open Task with open Steps shows them after its Project, and its ring names them", () => {
  const { transport } = makeTransport();
  const withSteps: WorkItemRecord = {
    ...task,
    project_title: "Kök",
    open_steps: 2,
  };
  renderAgenda([withSteps], transport);
  expect(stepsPartOf(task.title)).toBe(workEn.stepsLeft(2));
  expect(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaCompleteWithSteps(2), {
        title: task.title,
      }),
    }),
  ).toBeInTheDocument();
});

it("a Task with open Steps and no other meta says the count alone", () => {
  const { transport } = makeTransport();
  renderAgenda([{ ...task, open_steps: 1 }], transport);
  expect(stepsPartOf(task.title)).toBe(workEn.stepsLeft(1));
  expect(workEn.stepsLeft(1)).toBe("1 step left");
});

it("ticking a Task with open Steps names the Steps in the receipt, and Ångra writes the earlier status back", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  renderAgenda([{ ...task, status: "in_progress", open_steps: 2 }], transport);
  await user.click(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaCompleteWithSteps(2), {
        title: task.title,
      }),
    }),
  );
  const bar = receiptBar();
  await waitFor(() => expect(bar).toHaveTextContent(workEn.doneWithSteps(2)));
  await user.click(within(bar).getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(mock.updateTask).toHaveBeenLastCalledWith(
      TASK_ID,
      2,
      { status: "in_progress" },
      expect.any(String),
    ),
  );
});

it("no open Steps, or none counted, means no steps part and the plain ring name", () => {
  const { transport } = makeTransport();
  renderAgenda([{ ...task, project_title: "Kök", open_steps: 0 }], transport);
  expect(stepsPartOf(task.title)).toBeNull();
  expect(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaComplete, { title: task.title }),
    }),
  ).toBeInTheDocument();
});

it("after Ångra of a tick the row counts the open Steps as the server holds them now", async () => {
  // The marking closed two Steps; a third was added to the Task before Ångra. The server opens the two again and
  // leaves the new one open, so get_task counts three open of four.
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.getTask.mockResolvedValue({
    task: { ...task, steps_total: 4, steps_done: 1 },
  });
  renderAgenda([{ ...task, open_steps: 2 }], transport);
  await user.click(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaCompleteWithSteps(2), {
        title: task.title,
      }),
    }),
  );
  const bar = receiptBar();
  await waitFor(() => expect(bar).toHaveTextContent(workEn.doneWithSteps(2)));
  expect(mock.getTask).not.toHaveBeenCalled();
  await user.click(within(bar).getByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(stepsPartOf(task.title)).toBe(workEn.stepsLeft(3)),
  );
  expect(mock.getTask).toHaveBeenCalledWith(TASK_ID);
});

it("after Ångra of a tick a failed count read leaves the row's count as it was read", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.getTask.mockRejectedValue(new Error("offline"));
  renderAgenda([{ ...task, open_steps: 2 }], transport);
  await user.click(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaCompleteWithSteps(2), {
        title: task.title,
      }),
    }),
  );
  const bar = receiptBar();
  await user.click(await within(bar).findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(mock.getTask).toHaveBeenCalled());
  expect(stepsPartOf(task.title)).toBe(workEn.stepsLeft(2));
});

// The server's answer to the tick lists the Steps it closed, and the answer to Ångra the ones it opened again
// (`steps_closed`, `steps_reopened`); the receipt and the row count them from that list. A replay of the same key lists
// none, and a host that sends no lists leaves them out: the count the row held at the press stands in, never "0 steps".

/** The answer of a status write: the Task at the next version, with the Steps the write itself moved. */
function answerWith(moved: string[]) {
  return (id: string, version: number, changes: { status: string }) =>
    Promise.resolve({
      task: {
        id,
        title: "",
        status: changes.status,
        due_at: null,
        version: version + 1,
      },
      steps_closed: changes.status === "completed" ? moved : [],
      steps_reopened: changes.status === "completed" ? [] : moved,
    });
}

async function tick(user: ReturnType<typeof userEvent.setup>, steps: number) {
  await user.click(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaCompleteWithSteps(steps), {
        title: task.title,
      }),
    }),
  );
}

it("the receipt counts the Steps the answer lists, not the count the row held", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.updateTask.mockImplementation(answerWith(["s1", "s2", "s3"]));
  renderAgenda([{ ...task, open_steps: 2 }], transport);
  await tick(user, 2);
  await waitFor(() =>
    expect(receiptBar()).toHaveTextContent(workEn.doneWithSteps(3)),
  );
});

it("a replay that lists no Steps falls back to the count the row held", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.updateTask.mockImplementation(answerWith([]));
  renderAgenda([{ ...task, open_steps: 2 }], transport);
  await tick(user, 2);
  await waitFor(() =>
    expect(receiptBar()).toHaveTextContent(workEn.doneWithSteps(2)),
  );
});

it("a tick with no counted and no listed Steps keeps the plain receipt, never '0 steps'", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.updateTask.mockImplementation(answerWith([]));
  renderAgenda([{ ...task, open_steps: 0 }], transport);
  await user.click(
    screen.getByRole("button", {
      name: fillLabel(workEn.agendaComplete, { title: task.title }),
    }),
  );
  await waitFor(() =>
    expect(receiptBar()).toHaveTextContent(`Done: ${task.title}`),
  );
  expect(receiptBar().textContent).not.toMatch(/0 steps|No steps/);
});

it("Ångra counts the Steps the answer says it opened, without reading the Task again", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.updateTask.mockImplementation(answerWith(["s1", "s2"]));
  renderAgenda([{ ...task, open_steps: 2 }], transport);
  await tick(user, 2);
  const bar = receiptBar();
  await user.click(await within(bar).findByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(stepsPartOf(task.title)).toBe(workEn.stepsLeft(2)),
  );
  expect(mock.getTask).not.toHaveBeenCalled();
});

it("Ångra whose answer lists no Steps (a replay) reads the Task for the count, as before", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  mock.updateTask.mockImplementation(answerWith([]));
  mock.getTask.mockResolvedValue({
    task: { ...task, steps_total: 4, steps_done: 1 },
  });
  renderAgenda([{ ...task, open_steps: 2 }], transport);
  await tick(user, 2);
  const bar = receiptBar();
  await user.click(await within(bar).findByRole("button", { name: "Undo" }));
  await waitFor(() =>
    expect(stepsPartOf(task.title)).toBe(workEn.stepsLeft(3)),
  );
  expect(mock.getTask).toHaveBeenCalledWith(TASK_ID);
});
