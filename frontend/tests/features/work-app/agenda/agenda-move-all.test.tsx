import { boardLabelsEn } from "@/features/work-app/board/board-labels";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { UNDO_MS } from "@/features/mcp-apps/ui/undo-hold";
import { workEn, workSv } from "@/features/work-app/shared/labels";
import type { WorkItemRecord } from "@/features/work-app/transport/transport";
import {
  makeTransport,
  receiptBar,
  renderAgenda,
  resetAgendaEnvironment,
} from "@tests/helpers/agenda-view-fixtures";

afterEach(resetAgendaEnvironment);

const overdue = (id: string, title: string, due: string): WorkItemRecord => ({
  kind: "task",
  id,
  title,
  status: "todo",
  due_at: due,
  version: 3,
  agenda_group: "overdue",
});
const ring = overdue("t-1", "Ring banken", "2026-10-20T09:00:00");
const pay = overdue("t-2", "Betala hyran", "2026-10-21T09:00:00");
const moveAllButton = () =>
  screen.getByRole("button", { name: workEn.moveAllOverdue(2) });

/** The transport answers a reschedule with each Task one version on, and the agenda read with no overdue left. */
function setup() {
  const { transport, mock } = makeTransport();
  const reschedule = vi.fn(() =>
    Promise.resolve({
      count: 2,
      tasks: [
        { id: "t-1", version: 4, due_at: "2026-10-29T23:59:00" },
        { id: "t-2", version: 4, due_at: "2026-10-29T23:59:00" },
      ],
    }),
  );
  const agenda = vi.fn(() => Promise.resolve({ items: [], next_cursor: null }));
  Object.assign(mock, { rescheduleTasks: reschedule, getWorkAgenda: agenda });
  renderAgenda([ring, pay], transport);
  return { mock, reschedule, agenda };
}

/** Taps the move-all button once; the tap writes at once. */
async function moveAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(moveAllButton());
}

it("a single tap writes at once: no question first, and no 'till imorgon?' or 'to tomorrow?' text appears", async () => {
  const user = userEvent.setup();
  const { reschedule } = setup();
  await user.click(moveAllButton());
  await waitFor(() => expect(reschedule).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/till imorgon\?|to tomorrow\?/)).toBeNull();
});

it("writes once on the tap, confirms the count with Undo in the receipt bar, and Undo writes each old due date back against the version the move left", async () => {
  const user = userEvent.setup();
  const { mock, reschedule, agenda } = setup();
  await moveAll(user);
  await waitFor(() => expect(reschedule).toHaveBeenCalledTimes(1));
  const message = await screen.findByText(workEn.moveAllDone(2));
  // The count is the bar's message, in a polite status region at the view's foot; no line of its own above the groups.
  const bar = receiptBar();
  expect(bar).toHaveAttribute("role", "status");
  expect(bar).toHaveAttribute("aria-live", "polite");
  expect(bar).toContainElement(message);
  await waitFor(() => expect(agenda).toHaveBeenCalledTimes(1));
  const undo = within(bar).getByRole("button", { name: workEn.agendaUndo });
  await waitFor(() => expect(undo).toBeEnabled());
  await user.click(undo);
  await waitFor(() => expect(mock.updateTask).toHaveBeenCalledTimes(2));
  const calls = mock.updateTask.mock.calls as unknown[][];
  expect(calls.map(([id, version, changes]) => [id, version, changes])).toEqual(
    [
      ["t-1", 4, { due_at: "2026-10-20T09:00:00" }],
      ["t-2", 4, { due_at: "2026-10-21T09:00:00" }],
    ],
  );
  expect(new Set(calls.map((call) => call[3])).size).toBe(2);
  await waitFor(() => expect(agenda).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(workEn.moveAllDone(2))).toBeNull();
  expect(reschedule).toHaveBeenCalledTimes(1);
});

it("the move's receipt runs for the family's Undo time and then goes, with its Undo", async () => {
  vi.useFakeTimers();
  setup();
  fireEvent.click(moveAllButton());
  // Lets the writes settle under fake timers; waitFor would hang here because it polls with timers.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByText(workEn.moveAllDone(2))).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(UNDO_MS - 1);
  });
  expect(screen.getByText(workEn.moveAllDone(2))).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByText(workEn.moveAllDone(2))).toBeNull();
  expect(
    screen.queryByRole("button", { name: workEn.agendaUndo }),
  ).not.toBeInTheDocument();
  expect(receiptBar()).toBeEmptyDOMElement();
});

it("the pointer over the move's receipt pauses its time, and it runs on with the time left when the pointer leaves", async () => {
  vi.useFakeTimers();
  setup();
  fireEvent.click(moveAllButton());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  const receipt = screen
    .getByRole("button", { name: workEn.agendaUndo })
    .closest(".sk-receipt") as HTMLElement;
  act(() => {
    vi.advanceTimersByTime(UNDO_MS - 4000);
  });
  fireEvent.pointerEnter(receipt);
  expect(receipt).toHaveAttribute("data-held");
  act(() => {
    vi.advanceTimersByTime(UNDO_MS * 3);
  });
  expect(screen.getByText(workEn.moveAllDone(2))).toBeInTheDocument();
  fireEvent.pointerLeave(receipt);
  expect(receipt).not.toHaveAttribute("data-held");
  act(() => {
    vi.advanceTimersByTime(3999);
  });
  expect(screen.getByText(workEn.moveAllDone(2))).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(screen.queryByText(workEn.moveAllDone(2))).toBeNull();
});

it("a failed move says so in its own words and Try again moves again", async () => {
  const user = userEvent.setup();
  const { reschedule } = setup();
  reschedule.mockRejectedValueOnce(new Error("network"));
  await moveAll(user);
  expect(await screen.findByText(workEn.moveAllFailed)).toBeInTheDocument();
  expect(screen.queryByText(boardLabelsEn.moveFailed)).toBeNull();
  // A failed change is the family's write error row, not the refresh row of a failed read.
  expect(screen.getByRole("alert")).toHaveClass("sk-error--row");
  await user.click(screen.getByRole("button", { name: workEn.retry }));
  await waitFor(() => expect(reschedule).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(workEn.moveAllDone(2))).toBeInTheDocument();
});

it("a failed Undo says the same and Try again writes back only what is not back yet", async () => {
  const user = userEvent.setup();
  const { mock } = setup();
  mock.updateTask
    .mockResolvedValueOnce({ task: { id: "t-1", version: 5 } })
    .mockRejectedValueOnce(new Error("network"));
  await moveAll(user);
  const undo = await screen.findByRole("button", { name: workEn.agendaUndo });
  await waitFor(() => expect(undo).toBeEnabled());
  await user.click(undo);
  expect(await screen.findByText(workEn.moveAllFailed)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: workEn.retry }));
  await waitFor(() => expect(mock.updateTask).toHaveBeenCalledTimes(3));
  expect((mock.updateTask.mock.calls as unknown[][])[2]?.[0]).toBe("t-2");
});

it("words the done line and the failure in Swedish and English", () => {
  expect(workSv.moveAllDone(3)).toBe("3 uppgifter flyttades till imorgon.");
  expect(workSv.moveAllDone(1)).toBe("1 uppgift flyttades till imorgon.");
  expect(workEn.moveAllDone(3)).toBe("3 tasks were moved to tomorrow.");
  expect(workEn.moveAllDone(1)).toBe("1 task was moved to tomorrow.");
  expect(workSv.moveAllFailed).toBe("Det gick inte att flytta de försenade.");
  expect(workEn.moveAllFailed).toBe("Couldn’t move the overdue tasks.");
});

const waitingTask = (
  id: string,
  title: string,
  due: string,
  follow: string,
): WorkItemRecord => ({
  ...overdue(id, title, due),
  waiting: true,
  waiting_since: "2026-10-15T09:00:00",
  follow_up_at: follow,
  follow_up_due: true,
});

it("moves the follow-up that has come too, only the follow-up of a Task that is overdue by it alone, and Undo writes both dates back", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  const both = waitingTask(
    "t-1",
    "Svar från banken",
    "2026-10-20T09:00:00",
    "2026-10-22T09:00:00",
  );
  // Its due date is in the future: only its follow-up put it in Overdue.
  const followOnly = waitingTask(
    "t-2",
    "Svar från hyresvärden",
    "2099-01-01T09:00:00",
    "2026-10-22T09:00:00",
  );
  const plain = overdue("t-3", "Betala hyran", "2026-10-21T09:00:00");
  const reschedule = vi.fn((items: { taskId: string }[]) =>
    Promise.resolve({
      count: items.length,
      tasks: items.map((item) => ({
        id: item.taskId,
        version: 4,
        due_at: "2026-10-29T23:59:00",
      })),
    }),
  );
  Object.assign(mock, {
    rescheduleTasks: reschedule,
    getWorkAgenda: vi.fn(() =>
      Promise.resolve({ items: [], next_cursor: null }),
    ),
  });
  renderAgenda([both, followOnly, plain], transport);
  // The button says which date moves for how many: two due dates, one follow-up.
  const button = screen.getByRole("button", {
    name: new RegExp(`^${workEn.moveAllOverdue(3)}`),
  });
  expect(button).toHaveTextContent(workEn.moveAllWhich(2, 1));
  await user.click(button);
  await waitFor(() => expect(mock.updateTask).toHaveBeenCalledTimes(2));
  // The due date moves for the Tasks that are overdue by it, and for no other.
  expect(
    (reschedule.mock.calls[0]![0] as { taskId: string }[]).map((r) => r.taskId),
  ).toEqual(["t-1", "t-3"]);
  const moves = mock.updateTask.mock.calls as [
    string,
    number,
    { follow_up_at: string },
    string,
  ][];
  // The follow-up moves to 09:00 tomorrow, against the version the reschedule left (the read one when it did not run).
  expect(moves.map(([id, version]) => [id, version])).toEqual([
    ["t-1", 4],
    ["t-2", 3],
  ]);
  for (const [, , changes] of moves) {
    const at = new Date(changes.follow_up_at);
    expect(at.getTime()).toBeGreaterThan(Date.now());
    expect(at.getHours()).toBe(9);
  }
  expect(new Set(moves.map((call) => call[3])).size).toBe(2);
  const undo = await screen.findByRole("button", { name: workEn.agendaUndo });
  await waitFor(() => expect(undo).toBeEnabled());
  mock.updateTask.mockClear();
  await user.click(undo);
  await waitFor(() => expect(mock.updateTask).toHaveBeenCalledTimes(3));
  const back = (mock.updateTask.mock.calls as unknown[][]).map(
    ([id, , changes]) => [id, changes],
  );
  expect(back).toEqual([
    [
      "t-1",
      {
        due_at: "2026-10-20T09:00:00",
        follow_up_at: "2026-10-22T09:00:00",
      },
    ],
    ["t-3", { due_at: "2026-10-21T09:00:00" }],
    ["t-2", { follow_up_at: "2026-10-22T09:00:00" }],
  ]);
});

it("a move cut off after its first 20 offers Ångra for what moved, names what is left, and Try again moves only those", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  const many = Array.from({ length: 22 }, (_, n) =>
    overdue(
      `t-${n + 1}`,
      `Uppgift ${n + 1}`,
      `2026-10-${String(n + 1).padStart(2, "0")}T0${n % 10}:30:00`,
    ),
  );
  // The first chunk lands; the second fails before it commits (each chunk is one transaction).
  const reschedule = vi.fn((items: { taskId: string; version: number }[]) =>
    Promise.resolve({
      count: items.length,
      tasks: items.map((item) => ({
        id: item.taskId,
        version: item.version + 1,
        due_at: "2026-10-29T23:59:00",
      })),
    }),
  );
  reschedule
    .mockImplementationOnce((items) =>
      Promise.resolve({
        count: items.length,
        tasks: items.map((item) => ({
          id: item.taskId,
          version: 4,
          due_at: "2026-10-29T23:59:00",
        })),
      }),
    )
    .mockRejectedValueOnce(new Error("network"));
  const left = many.slice(20);
  const agenda = vi.fn(() =>
    Promise.resolve({ items: left, next_cursor: null }),
  );
  Object.assign(mock, { rescheduleTasks: reschedule, getWorkAgenda: agenda });
  renderAgenda(many, transport);
  await user.click(
    screen.getByRole("button", { name: workEn.moveAllOverdue(22) }),
  );
  expect(
    await screen.findByText(workEn.moveAllPartial(20, 22)),
  ).toBeInTheDocument();
  expect(screen.getByText(workEn.moveAllLeft(2))).toBeInTheDocument();
  // Read again, so the two that did not move stand in Overdue (the view shows the read through onChange).
  expect(agenda).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: workEn.retry }));
  await waitFor(() => expect(reschedule).toHaveBeenCalledTimes(3));
  expect(
    (reschedule.mock.calls[2]![0] as { taskId: string }[]).map((r) => r.taskId),
  ).toEqual(["t-21", "t-22"]);
  // The retry lands: one whole move of all 22, whose Ångra puts back every one of them (with the first 20).
  await within(receiptBar()).findByText(workEn.moveAllDone(22));
});

it("Ångra of a move cut off halfway writes back each of the moved Tasks' own date and time", async () => {
  const user = userEvent.setup();
  const { transport, mock } = makeTransport();
  const many = Array.from({ length: 21 }, (_, n) =>
    overdue(
      `t-${n + 1}`,
      `Uppgift ${n + 1}`,
      `2026-10-${String(n + 1).padStart(2, "0")}T0${n % 10}:30:00`,
    ),
  );
  const reschedule = vi
    .fn()
    .mockImplementationOnce((items: { taskId: string }[]) =>
      Promise.resolve({
        count: items.length,
        tasks: items.map((item) => ({
          id: item.taskId,
          version: 4,
          due_at: "2026-10-29T23:59:00",
        })),
      }),
    )
    .mockRejectedValueOnce(new Error("network"));
  Object.assign(mock, {
    rescheduleTasks: reschedule,
    getWorkAgenda: vi.fn(() =>
      Promise.resolve({ items: many.slice(20), next_cursor: null }),
    ),
  });
  renderAgenda(many, transport);
  await user.click(
    screen.getByRole("button", { name: workEn.moveAllOverdue(21) }),
  );
  // One result in the Overdue group, not a receipt with a tick: how many moved, which did not, Try again and Ångra.
  await screen.findByText(workEn.moveAllPartial(20, 21));
  expect(
    screen.getByText(workEn.moveAllLeftOne("Uppgift 21", false)),
  ).toBeInTheDocument();
  expect(receiptBar()).not.toHaveTextContent(workEn.moveAllPartial(20, 21));
  expect(
    screen.queryByRole("button", { name: workEn.moveAllOverdue(1) }),
  ).toBeNull();
  const undo = screen.getByRole("button", { name: workEn.moveAllUndo(20) });
  await waitFor(() => expect(undo).toBeEnabled());
  await user.click(undo);
  await waitFor(() => expect(mock.updateTask).toHaveBeenCalledTimes(20));
  // The bar then says how many moves were undone.
  await within(receiptBar()).findByText(workEn.moveAllRestored(20));
  const back = (mock.updateTask.mock.calls as unknown[][]).map(
    ([id, version, changes]) => [id, version, changes],
  );
  expect(back).toEqual(
    many.slice(0, 20).map((task) => [task.id, 4, { due_at: task.due_at }]),
  );
});

it("words the button with all of the group, and a move cut off halfway, in Swedish and English", () => {
  expect(workSv.moveAllOverdue(5)).toBe("Flytta alla 5 till imorgon");
  expect(workSv.moveAllOverdue(1)).toBe("Flytta 1 försenad till imorgon");
  expect(workEn.moveAllOverdue(5)).toBe("Move all 5 to tomorrow");
  expect(workEn.moveAllOverdue(1)).toBe("Move 1 overdue task to tomorrow");
  expect(workSv.moveAllPartial(3, 5)).toBe("3 av 5 flyttades till imorgon.");
  expect(workEn.moveAllPartial(3, 5)).toBe(
    "3 of 5 tasks were moved to tomorrow.",
  );
  expect(workSv.moveAllLeft(2)).toBe("2 uppgifter kunde inte flyttas.");
  expect(workSv.moveAllLeft(1)).toBe("1 uppgift kunde inte flyttas.");
  expect(workEn.moveAllLeft(1)).toBe("1 task couldn’t be moved.");
  expect(workSv.moveAllUndo(5)).toBe("Ångra 5 flyttar");
  expect(workSv.moveAllFollowUps(1)).toBe("Flytta uppföljningen till imorgon");
  expect(workSv.moveAllLeftOne("Svar om nycklarna", true)).toBe(
    "Uppföljningen för ”Svar om nycklarna” kunde inte flyttas.",
  );
});
