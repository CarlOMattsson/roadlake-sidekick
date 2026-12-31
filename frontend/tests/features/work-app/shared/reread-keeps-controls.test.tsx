import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { AgendaView } from "@/features/work-app/agenda/agenda";
import { BoardView } from "@/features/work-app/board/board";
import { workEn } from "@/features/work-app/shared/labels";
import type {
  WorkAgendaFrame,
  WorkBoardFrame,
  WorkItemRecord,
  WorkTransport,
} from "@/features/work-app/transport/transport";
import { deferred } from "@tests/helpers/deferred";

// A browser drops the focus of a control that is disabled (jsdom does not, which is why the attribute is what is asked
// for here; the specs in tests/e2e ask for the focus itself). A list that reads again holds its controls off instead.

const task: WorkItemRecord = {
  kind: "task",
  id: "019f0000-0000-7000-8000-0000000000a1",
  title: "Send the quote",
  status: "todo",
  due_at: null,
  version: 1,
  agenda_group: "today",
};
const agendaPage = { items: [task], next_cursor: null };
const boardPage = {
  columns: {
    todo: [task],
    in_progress: [],
    completed: [],
    active: [],
    paused: [],
  },
  next_cursor: null,
};

function Agenda(props: {
  transport: WorkTransport;
  refreshKey: number;
  onOpen: () => void;
}) {
  const [frame, setFrame] = useState<WorkAgendaFrame>({
    kind: "agenda",
    filters: {},
    page: agendaPage,
  });
  return (
    <AgendaView
      {...props}
      frame={frame}
      onChange={setFrame}
      labels={workEn}
      moves={0}
    />
  );
}

function Board({
  layout,
  ...props
}: {
  transport: WorkTransport;
  refreshKey: number;
  onOpen: () => void;
  layout: "single" | "columns";
}) {
  const [frame, setFrame] = useState<WorkBoardFrame>({
    kind: "board",
    filters: {},
    page: boardPage,
  });
  return (
    <BoardView
      {...props}
      frame={frame}
      onChange={setFrame}
      labels={workEn}
      moves={0}
      layout={layout}
    />
  );
}

type Drawn = {
  transport: WorkTransport;
  refreshKey: number;
  onOpen: () => void;
};
const lists: [
  string,
  (props: Drawn) => ReactNode,
  typeof agendaPage | typeof boardPage,
][] = [
  ["the agenda", (props) => <Agenda {...props} />, agendaPage],
  [
    "the board as a list",
    (props) => <Board {...props} layout="single" />,
    boardPage,
  ],
  [
    "the board in columns",
    (props) => <Board {...props} layout="columns" />,
    boardPage,
  ],
];

it.each(lists)(
  "%s holds its controls off while it reads again, and disables none of them",
  async (_name, draw, page) => {
    const answer = deferred<typeof page>();
    const read = vi.fn().mockReturnValue(answer.promise);
    const updateTask = vi.fn();
    const transport = {
      getWorkAgenda: read,
      getWorkBoard: read,
      updateTask,
    } as unknown as WorkTransport;
    const onOpen = vi.fn();
    const { container, rerender } = render(
      draw({ transport, refreshKey: 0, onOpen }),
    );
    const enabled = container.querySelectorAll("button:not(:disabled)").length;
    const title = () => screen.getByRole("button", { name: task.title });

    rerender(draw({ transport, refreshKey: 1, onOpen }));
    expect(read).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("button:not(:disabled)")).toHaveLength(
      enabled,
    );
    expect(title()).toHaveAttribute("aria-disabled", "true");
    // A press meanwhile does nothing, on any of them.
    for (const held of container.querySelectorAll("[aria-disabled=true]"))
      fireEvent.click(held);
    expect(onOpen).not.toHaveBeenCalled();
    expect(updateTask).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer.resolve(page);
      await answer.promise;
    });
    expect(title()).not.toHaveAttribute("aria-disabled");
    fireEvent.click(title());
    expect(onOpen).toHaveBeenCalledTimes(1);
  },
);
