import { agendaLabelsEn } from "@/features/work-app/agenda/agenda-labels";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { AgendaView } from "@/features/work-app/agenda/agenda";
import { workEn } from "@/features/work-app/shared/labels";
import type {
  WorkAgendaFrame,
  WorkItemRecord,
  WorkTransport,
} from "@/features/work-app/transport/transport";

/* The Utan datum group: the open Tasks without a date, last, folded until opened. */

function task(id: string, title: string, due: boolean): WorkItemRecord {
  return {
    kind: "task",
    id: `019f0000-0000-7000-8000-0000000000${id}`,
    title,
    status: "todo",
    due_at: due ? "2099-01-01T09:00:00" : null,
    version: 1,
    agenda_group: due ? "today" : "upcoming",
  };
}

const dated = task("c1", "Skicka offert", true);
const undated = task("c2", "Fundera på semester", false);
const another = task("c3", "Sortera garaget", false);
const noDate = agendaLabelsEn.group.undated;
/** The fold's accessible name: the count sits in its own span, so the space before "(" is not part of the name. */
const countedName = (count: number | string) =>
  new RegExp(`^${noDate}\\s*\\(${String(count).replace("+", "\\+")}\\)$`);

function Harness({
  transport,
  initial,
}: {
  transport: WorkTransport;
  initial: WorkAgendaFrame;
}) {
  const [frame, setFrame] = useState(initial);
  return (
    <AgendaView
      frame={frame}
      onChange={setFrame}
      transport={transport}
      labels={workEn}
      moves={0}
      onOpen={vi.fn()}
    />
  );
}

it("folds the undated Tasks under 'No date (1)' until the fold is pressed", async () => {
  const user = userEvent.setup();
  const transport = { getWorkAgenda: vi.fn() } as unknown as WorkTransport;
  render(
    <Harness
      transport={transport}
      initial={{
        kind: "agenda",
        filters: {},
        undated: true,
        page: { items: [dated, undated], next_cursor: null },
      }}
    />,
  );
  const fold = screen.getByRole("button", { name: countedName(1) });
  expect(fold).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText(undated.title)).toBeNull();
  expect(screen.getByText(dated.title)).toBeInTheDocument();

  await user.click(fold);

  expect(fold).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(undated.title)).toBeInTheDocument();
});

it("counts 'n+' while more pages follow, and reads them with include_undated", async () => {
  const user = userEvent.setup();
  const getWorkAgenda = vi
    .fn()
    .mockResolvedValue({ items: [another], next_cursor: null });
  const transport = { getWorkAgenda } as unknown as WorkTransport;
  render(
    <Harness
      transport={transport}
      initial={{
        kind: "agenda",
        filters: {},
        undated: true,
        page: { items: [dated, undated], next_cursor: "page-2" },
      }}
    />,
  );
  expect(
    screen.getByRole("button", { name: countedName("1+") }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: workEn.more }));

  expect(getWorkAgenda).toHaveBeenCalledWith({}, "page-2", { undated: true });
  expect(
    await screen.findByRole("button", { name: countedName(2) }),
  ).toBeInTheDocument();
});

it("reads again with include_undated and keeps the fold as it was left", async () => {
  const user = userEvent.setup();
  const getWorkAgenda = vi
    .fn()
    .mockResolvedValue({ items: [dated, undated], next_cursor: null });
  const transport = { getWorkAgenda } as unknown as WorkTransport;
  render(
    <Harness
      transport={transport}
      initial={{
        kind: "agenda",
        filters: {},
        undated: true,
        page: { items: [dated, undated], next_cursor: null },
      }}
    />,
  );
  await user.click(screen.getByRole("button", { name: countedName(1) }));

  await user.click(screen.getByRole("button", { name: workEn.refresh }));

  await waitFor(() =>
    expect(getWorkAgenda).toHaveBeenCalledWith({}, undefined, {
      undated: true,
    }),
  );
  expect(screen.getByText(undated.title)).toBeInTheDocument();
});

it("keeps a frame that was not read with the undated Tasks as it was: a plain group, no options", async () => {
  const user = userEvent.setup();
  const getWorkAgenda = vi
    .fn()
    .mockResolvedValue({ items: [dated, undated], next_cursor: null });
  const transport = { getWorkAgenda } as unknown as WorkTransport;
  render(
    <Harness
      transport={transport}
      initial={{
        kind: "agenda",
        filters: {},
        page: { items: [dated, undated], next_cursor: null },
      }}
    />,
  );
  expect(screen.getByText(undated.title)).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 3, name: noDate }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: workEn.refresh }));

  await waitFor(() => expect(getWorkAgenda).toHaveBeenCalledWith({}));
});
