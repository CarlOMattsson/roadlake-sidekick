import { act, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UNDO_MS } from "@/features/mcp-apps/ui/undo-hold";
import { TAP_SETTLE_MS } from "@/features/mcp-apps/tap-guard";
import { fillLabel } from "@/features/work-app/agenda/agenda-undo";
import { AgendaView } from "@/features/work-app/agenda/agenda";
import { workEn } from "@/features/work-app/shared/labels";
import type {
  WorkAgendaFrame,
  WorkItemRecord,
  WorkTransport,
} from "@/features/work-app/transport/transport";
import {
  OTHER_ID,
  NOW,
  makeTransport,
  overdue,
  renderAgenda,
  rowOf,
} from "@tests/helpers/agenda-triage-fixtures";

// A row that folds away moves the next row under the thumb: the tap that is still on its way (or the second half of a
// double tap) must not tick or open that row (astra review, point 6). Simulated host (the view with a fake
// transport), not a real phone.

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const first: WorkItemRecord = { ...overdue, title: "Ring Anna" };
const second: WorkItemRecord = {
  ...overdue,
  id: OTHER_ID,
  title: "Skicka offerten",
  version: 1,
};

const ringOf = (title: string) =>
  within(rowOf(title)).getByRole("button", {
    name: fillLabel(workEn.agendaComplete, { title }),
  });

function renderWithOpen(transport: WorkTransport, onOpen: () => void) {
  const frame: WorkAgendaFrame = {
    kind: "agenda",
    filters: {},
    page: { items: [first, second], next_cursor: null },
  };
  return render(
    <AgendaView
      frame={frame}
      onChange={vi.fn()}
      transport={transport}
      labels={workEn}
      moves={0}
      onOpen={onOpen}
      now={NOW}
    />,
  );
}

/** Marks the first row done, waits out its Ångra, and lets it fold away (reduced motion: at once). */
async function foldFirstAway(onOpen = vi.fn()) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
  const { transport, updateTask } = makeTransport();
  renderWithOpen(transport, onOpen);
  fireEvent.click(ringOf(first.title));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(updateTask).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(UNDO_MS);
  });
  expect(document.querySelector(`[data-agenda-key$="${first.id}"]`)).toBeNull();
  return updateTask;
}

it("ignores a tap on the ring of the row that slid up, until the rows have settled", async () => {
  vi.useFakeTimers();
  const updateTask = await foldFirstAway();
  fireEvent.click(ringOf(second.title));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(updateTask).toHaveBeenCalledTimes(1);

  act(() => {
    vi.advanceTimersByTime(TAP_SETTLE_MS);
  });
  fireEvent.click(ringOf(second.title));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(updateTask).toHaveBeenCalledTimes(2);
});

it("ignores a tap that would open the row that slid up, until the rows have settled", async () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  await foldFirstAway(onOpen);
  const open = () =>
    within(rowOf(second.title)).getByRole("button", { name: second.title });
  fireEvent.click(open());
  expect(onOpen).not.toHaveBeenCalled();
  act(() => {
    vi.advanceTimersByTime(TAP_SETTLE_MS);
  });
  fireEvent.click(open());
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it("lets two taps on the same ring through when nothing moved between them (done, then open again)", async () => {
  vi.useFakeTimers();
  const { transport, updateTask } = makeTransport();
  renderAgenda([first, second], transport);
  fireEvent.click(ringOf(second.title));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  fireEvent.click(
    within(rowOf(second.title)).getByRole("button", {
      name: fillLabel(workEn.agendaReopen, { title: second.title }),
    }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(updateTask).toHaveBeenCalledTimes(2);
});
