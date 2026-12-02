import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import type {
  WorkFrame,
  WorkTransport,
} from "@/features/work-app/transport/transport";
import { WorkView } from "@/features/work-app/view/work-view";
import {
  anna,
  projectA,
  taskA,
  transport as fakeTransport,
} from "@tests/helpers/work-app-fixtures";

/*
 * The shortcut into the priorities card (issue #62): the ⋯ of a Project, a Contact, a Process and a Task holds "Gör till
 * prioritering" ("Lyft till prioritering" for a Task). It is offered where the host answers set_priorities and the view
 * can route to another room, and choosing it hands the shell a target for the Start room's priorities view carrying the
 * record as the new entry's link. A simulated host in jsdom, not a real Claude or Android host.
 */

afterEach(cleanup);

const PROCESS_ID = "019f0000-0000-7000-8000-0000000000e1";
const processRecord = {
  id: PROCESS_ID,
  domain_id: null,
  name: "Fakturering",
  description: null,
  status: "active",
  cadence: null,
  tags: [],
  version: 1,
};

const withoutPriorities = (name: string) => name !== "set_priorities";

function work(overrides: Partial<WorkTransport> = {}): WorkTransport {
  return fakeTransport({
    getProcess: vi.fn().mockResolvedValue({ process: processRecord }),
    listProcessTasks: vi
      .fn()
      .mockResolvedValue({ items: [], next_cursor: null }),
    ...overrides,
  });
}

const ambitionTask = vi.fn().mockResolvedValue({
  task: { ...taskA, ambition: true },
});

const cases: {
  name: string;
  frame: WorkFrame;
  link: { kind: string; id: string; label: string };
  title?: string;
  menu: { sv: string; en: string };
  heading: string;
  /** Changes the transport so the record is one the entry is offered for (an ambition, for a Task). */
  transport?: () => WorkTransport;
}[] = [
  {
    name: "a Project",
    frame: { kind: "project", id: projectA.id },
    link: { kind: "project", id: projectA.id, label: projectA.title },
    menu: { sv: "Gör till prioritering", en: "Make it a priority" },
    heading: projectA.title,
  },
  {
    name: "a Contact",
    frame: { kind: "contact", id: anna.id },
    link: { kind: "contact", id: anna.id, label: anna.display_name },
    menu: { sv: "Gör till prioritering", en: "Make it a priority" },
    heading: anna.display_name,
  },
  {
    name: "a Process",
    frame: { kind: "process", id: PROCESS_ID },
    link: { kind: "process", id: PROCESS_ID, label: processRecord.name },
    menu: { sv: "Gör till prioritering", en: "Make it a priority" },
    heading: processRecord.name,
  },
  {
    name: "an ambition",
    transport: () => work({ getTask: ambitionTask }),
    frame: { kind: "task", id: taskA.id },
    link: { kind: "task", id: taskA.id, label: taskA.title },
    title: taskA.title,
    menu: { sv: "Lyft till prioritering", en: "Raise to a priority" },
    heading: taskA.title,
  },
];

function renderFrame(
  frame: WorkFrame,
  transport: WorkTransport,
  labels: WorkLabels,
  onRoute?: (target: unknown) => void,
) {
  return render(
    <WorkView
      transport={transport}
      initial={frame}
      labels={labels}
      onRoute={onRoute}
    />,
  );
}

describe.each(cases)("the priorities shortcut on $name", (kase) => {
  it("is in the ⋯ menu, in Swedish, and opens the card's add flow with the record as the link", async () => {
    const user = userEvent.setup();
    const onRoute = vi.fn();
    renderFrame(kase.frame, (kase.transport ?? work)(), workSv, onRoute);
    await screen.findByRole("heading", { name: kase.heading });
    await user.click(
      await screen.findByRole("button", { name: workSv.moreActions }),
    );
    await user.click(await screen.findByRole("button", { name: kase.menu.sv }));
    expect(onRoute).toHaveBeenCalledTimes(1);
    const target = onRoute.mock.calls[0]?.[0] as {
      room: string;
      view: string;
      data: { priority_prefill: { link: unknown; title?: string } };
    };
    expect(target.room).toBe("start");
    expect(target.view).toBe("priorities");
    expect(target.data.priority_prefill.link).toEqual(kase.link);
    expect(target.data.priority_prefill.title).toBe(kase.title);
    // The menu is closed before the shell moves on.
    expect(screen.queryByRole("button", { name: kase.menu.sv })).toBeNull();
  });

  it("is worded in English", async () => {
    const user = userEvent.setup();
    renderFrame(kase.frame, (kase.transport ?? work)(), workEn, vi.fn());
    await screen.findByRole("heading", { name: kase.heading });
    await user.click(
      await screen.findByRole("button", { name: workEn.moreActions }),
    );
    expect(
      await screen.findByRole("button", { name: kase.menu.en }),
    ).toBeInTheDocument();
  });

  it("is left out where the host does not answer set_priorities", async () => {
    const user = userEvent.setup();
    renderFrame(
      kase.frame,
      work({ supportsTool: withoutPriorities, getTask: ambitionTask }),
      workEn,
      vi.fn(),
    );
    await screen.findByRole("heading", { name: kase.heading });
    const more = screen.queryByRole("button", { name: workEn.moreActions });
    if (more) {
      await user.click(more);
      expect(screen.queryByRole("button", { name: kase.menu.en })).toBeNull();
    }
  });

  it("is left out where the view cannot route to another room", async () => {
    const user = userEvent.setup();
    renderFrame(kase.frame, (kase.transport ?? work)(), workEn);
    await screen.findByRole("heading", { name: kase.heading });
    const more = screen.queryByRole("button", { name: workEn.moreActions });
    if (more) {
      await user.click(more);
      expect(screen.queryByRole("button", { name: kase.menu.en })).toBeNull();
    }
  });
});

describe("the priorities shortcut on a plain Task", () => {
  it("is not offered: only an ambition is lifted to a priority", async () => {
    renderFrame({ kind: "task", id: taskA.id }, work(), workSv, vi.fn());
    await screen.findByRole("heading", { name: taskA.title });
    const more = screen.queryByRole("button", { name: workSv.moreActions });
    if (more) {
      await userEvent.setup().click(more);
      expect(
        screen.queryByRole("button", { name: "Lyft till prioritering" }),
      ).toBeNull();
    }
  });

  it("is not offered when an older server sends no ambition flag", async () => {
    renderFrame(
      { kind: "task", id: taskA.id },
      work({
        getTask: vi.fn().mockResolvedValue({ task: { ...taskA } }),
      }),
      workEn,
      vi.fn(),
    );
    await screen.findByRole("heading", { name: taskA.title });
    expect(
      screen.queryByRole("button", { name: "Raise to a priority" }),
    ).toBeNull();
  });
});

describe("the Process page's ⋯", () => {
  it("is drawn only when the shortcut is offered", async () => {
    renderFrame(
      { kind: "process", id: PROCESS_ID },
      work({ supportsTool: withoutPriorities }),
      workEn,
      vi.fn(),
    );
    await screen.findByRole("heading", { name: processRecord.name });
    expect(
      screen.queryByRole("button", { name: workEn.moreActions }),
    ).toBeNull();
  });
});
