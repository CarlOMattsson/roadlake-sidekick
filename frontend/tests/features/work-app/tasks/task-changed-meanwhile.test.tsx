import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  workEn,
  workSv,
  type WorkLabels,
} from "@/features/work-app/shared/labels";
import { waitingLabelsFor } from "@/features/work-app/shared/waiting";
import {
  changedLabelsEn,
  changedLabelsFor,
  changedLabelsSv,
} from "@/features/work-app/tasks/task-changed-labels";
import {
  draftFromTask,
  follow,
  type DraftState,
} from "@/features/work-app/tasks/task-draft";
import type {
  WorkStep,
  WorkTask,
  WorkTaskChanges,
  WorkTransport,
} from "@/features/work-app/transport/transport";
import { WorkView } from "@/features/work-app/view/work-view";
import { transport } from "@tests/helpers/work-app-fixtures";

// A Task that Claude changed while its owner had it open: a refused write shows what changed, the Steps are read again
// before the Task can be marked done, and the owner chooses between two titles. Simulated host, not a real one.

const before: WorkTask = {
  id: "019f0000-0000-7000-8000-0000000000a1",
  title: "Jämför offerterna inför styrelsemötet",
  description: "Två offerter har kommit in.",
  status: "todo",
  priority: "normal",
  due_at: "2026-12-17T22:59:00Z",
  version: 1,
  steps_total: 3,
  steps_done: 1,
};
const after: WorkTask = {
  ...before,
  title: "Jämför offerterna före torsdagens möte",
  due_at: "2026-12-16T22:59:00Z",
  version: 2,
  steps_total: 4,
};
const step = (n: number, title: string, status = "todo"): WorkStep => ({
  id: `019f0000-0000-7000-8000-0000000000c${n}`,
  title,
  status,
  due_at: null,
  version: 1,
});
const steps = [
  step(1, "Hämta in båda offerterna", "completed"),
  step(2, "Jämför priserna post för post"),
  step(3, "Ring Anna om fast pris"),
];
const added = step(4, "Be Anna om skriftligt fast pris");
const mine = "Jämför offerterna och ring Anna";

/** A server where Claude's change lands with the first write, which it refuses. */
function changing(): WorkTransport {
  let task = before;
  let list = steps;
  return transport({
    getTask: vi.fn(() => Promise.resolve({ task })),
    listTaskSteps: vi.fn(() =>
      Promise.resolve({ items: list, next_cursor: null }),
    ),
    updateTask: vi.fn(
      (_id: string, version: number, changes: WorkTaskChanges) => {
        if (task === before) {
          task = after;
          list = [...steps, added];
        }
        if (version !== task.version)
          return Promise.reject(new HostToolError("conflict"));
        task = { ...task, ...changes, version: task.version + 1 } as WorkTask;
        return Promise.resolve({ task });
      },
    ),
  });
}

function open(work: WorkTransport, labels: WorkLabels) {
  render(
    <WorkView
      transport={work}
      initial={{ kind: "task", id: before.id }}
      labels={labels}
    />,
  );
}

const notice = async (words: typeof changedLabelsSv) =>
  (await screen.findByText(words.title)).closest<HTMLElement>(".sk-message")!;

describe.each([
  ["English", workEn, changedLabelsEn],
  ["Swedish", workSv, changedLabelsSv],
] as const)("a Task changed while it was open (%s)", (_name, t, words) => {
  it("does not mark it done on an old list: it reads the Steps again and says what changed", async () => {
    const user = userEvent.setup();
    const work = changing();
    open(work, t);
    await user.click(
      await screen.findByRole("button", { name: t.markDoneWithSteps(2) }),
    );

    const box = await notice(words);
    expect(box).toHaveTextContent(words.writeBody);
    expect(box).toHaveTextContent(words.changed.title(after.title));
    expect(box).toHaveTextContent(words.steps.added(added.title));
    expect(box).not.toHaveTextContent(steps[1]!.title);
    // The Task and every Step the press would complete are on screen, and the button counts them.
    expect(
      screen.getByRole("checkbox", { name: added.title }),
    ).toBeInTheDocument();
    const done = screen.getByRole("button", { name: t.markDoneWithSteps(3) });
    expect(done).toBeEnabled();
    // The owner meets the notice first.
    await waitFor(() => expect(box.parentElement).toHaveFocus());

    await user.click(done);
    expect(
      await screen.findByRole("button", { name: t.reopenTask }),
    ).toBeInTheDocument();
    expect(screen.queryByText(words.title)).toBeNull();
  });

  it("keeps what was written, and lets the owner take the saved title instead", async () => {
    const user = userEvent.setup();
    const work = changing();
    open(work, t);
    await user.click(
      await screen.findByRole("button", { name: t.moreActions }),
    );
    await user.click(await screen.findByRole("button", { name: t.edit }));
    const form = screen.getByRole("form", { name: t.edit });
    const title = within(form).getByLabelText(t.titleLabel);
    const description = within(form).getByLabelText(t.description);
    await user.clear(title);
    await user.type(title, mine);
    await user.type(description, " Fråga om priset.");
    await user.click(within(form).getByRole("button", { name: t.save }));

    const box = await notice(words);
    expect(box).toHaveTextContent(words.editBody);
    expect(title).toHaveValue(mine);
    expect(description).toHaveValue(`${before.description} Fråga om priset.`);
    // Only the title was written by both; the description and the date are combined without a question.
    expect(title).toHaveAccessibleDescription(
      new RegExp(after.title.slice(0, 20)),
    );
    expect(description).not.toHaveAccessibleDescription();
    await user.click(
      within(form).getByRole("button", { name: words.saved.title.use }),
    );
    expect(title).toHaveValue(after.title);
    expect(title).toHaveFocus();
    expect(title).not.toHaveAccessibleDescription();

    await user.click(within(form).getByRole("button", { name: t.save }));
    await waitFor(() => expect(work.updateTask).toHaveBeenCalledTimes(2));
    expect(vi.mocked(work.updateTask).mock.calls[1]!.slice(1, 3)).toEqual([
      2,
      { description: `${before.description} Fråga om priset.` },
    ]);
    await waitFor(() => expect(screen.queryByText(words.title)).toBeNull());
  });
});

it("lets the owner's own title stand when it is saved again", async () => {
  const user = userEvent.setup();
  const work = changing();
  open(work, workSv);
  await user.click(
    await screen.findByRole("button", { name: workSv.moreActions }),
  );
  await user.click(await screen.findByRole("button", { name: workSv.edit }));
  const title = screen.getByLabelText(workSv.titleLabel);
  await user.clear(title);
  await user.type(title, mine);
  await user.click(screen.getByRole("button", { name: workSv.save }));
  await notice(changedLabelsSv);
  await user.click(screen.getByRole("button", { name: workSv.save }));
  expect(
    await screen.findByRole("heading", { level: 2, name: mine }),
  ).toBeInTheDocument();
});

it.each([
  ["English", workEn, changedLabelsEn, waitingLabelsFor("en-GB")],
  ["Swedish", workSv, changedLabelsSv, waitingLabelsFor("sv-SE")],
] as const)(
  "lets the owner take the saved wait when both changed who the Task waits on (%s)",
  async (_name, t, words, wt) => {
    const user = userEvent.setup();
    const contact = (n: number) => `019f0000-0000-7000-8000-0000000000f${n}`;
    const names: Record<string, string> = {
      [contact(1)]: "Anna Berg",
      [contact(2)]: "Lena Holm",
    };
    const waitingOn = (n: number, version: number): WorkTask => ({
      ...before,
      waiting_since: "2026-11-13T09:00:00Z",
      follow_up_at: null,
      waiting_on_contact_id: contact(n),
      version,
    });
    let task = waitingOn(1, 1);
    const work = transport({
      getTask: vi.fn(() => Promise.resolve({ task })),
      getContactContext: vi.fn((id: string) =>
        Promise.resolve({
          contact: { id, display_name: names[id]! },
        } as Awaited<ReturnType<WorkTransport["getContactContext"]>>),
      ),
      updateTask: vi.fn(
        (_id: string, version: number, changes: WorkTaskChanges) => {
          // Claude chose another person just before the owner's first save.
          if (task.version === 1) task = waitingOn(2, 2);
          if (version !== task.version)
            return Promise.reject(new HostToolError("conflict"));
          task = { ...task, ...changes, version: version + 1 } as WorkTask;
          return Promise.resolve({ task });
        },
      ),
    });
    open(work, t);
    await user.click(
      await screen.findByRole("button", { name: t.moreActions }),
    );
    await user.click(await screen.findByRole("button", { name: t.edit }));
    const form = screen.getByRole("form", { name: t.edit });
    await user.click(within(form).getByRole("button", { name: wt.clearWho }));
    await user.click(within(form).getByRole("button", { name: t.save }));
    await notice(words);

    const use = await within(form).findByRole("button", {
      name: words.saved.waiting.use,
    });
    const who = within(form).getByRole("group", { name: wt.editWho });
    await waitFor(() => expect(who).toHaveAccessibleDescription(/Lena Holm/));
    await user.click(use);
    expect(who).toHaveTextContent("Lena Holm");
    expect(who).not.toHaveAccessibleDescription();
    expect(within(form).getByLabelText(wt.editSince)).toHaveFocus();
    expect(
      within(form).queryByRole("button", { name: words.saved.waiting.use }),
    ).toBeNull();
  },
);

it.each([
  ["English", workEn, changedLabelsEn],
  ["Swedish", workSv, changedLabelsSv],
] as const)(
  "lets the owner take the saved answer when both said whether the Task can be moved (%s)",
  async (_name, t, words) => {
    const user = userEvent.setup();
    let task: WorkTask = { ...before, flexible: null };
    const work = transport({
      getTask: vi.fn(() => Promise.resolve({ task })),
      updateTask: vi.fn(
        (_id: string, version: number, changes: WorkTaskChanges) => {
          // Claude marked the Task as fixed just before the owner's first save.
          if (task.version === 1)
            task = { ...task, flexible: false, version: 2 };
          if (version !== task.version)
            return Promise.reject(new HostToolError("conflict"));
          task = { ...task, ...changes, version: version + 1 } as WorkTask;
          return Promise.resolve({ task });
        },
      ),
    });
    open(work, t);
    await user.click(
      await screen.findByRole("button", { name: t.moreActions }),
    );
    await user.click(await screen.findByRole("button", { name: t.edit }));
    const form = screen.getByRole("form", { name: t.edit });
    const field = within(form).getByLabelText(t.flexible);
    await user.selectOptions(field, "yes");
    await user.click(within(form).getByRole("button", { name: t.save }));

    const { no, unknown } = t.flexibleChoice;
    expect(await notice(words)).toHaveTextContent(
      words.changed.flexible(no, unknown),
    );
    expect(field).toHaveValue("yes");
    expect(field).toHaveAccessibleDescription(
      new RegExp(words.saved.flexible.now(no).replaceAll(".", "\\.")),
    );
    await user.click(
      within(form).getByRole("button", { name: words.saved.flexible.use }),
    );
    expect(field).toHaveValue("no");
    expect(field).toHaveFocus();
  },
);

it("keeps the notice while the owner ticks a Step, and does not list the tick as a change", async () => {
  const user = userEvent.setup();
  const work = changing();
  work.completeTaskStep = vi.fn(() =>
    Promise.resolve({
      step: { ...steps[1]!, status: "completed", version: 2 },
    }),
  );
  open(work, workSv);
  await user.click(
    await screen.findByRole("button", { name: workSv.markDoneWithSteps(2) }),
  );
  const box = await notice(changedLabelsSv);
  const said = box.textContent;
  await user.click(screen.getByRole("checkbox", { name: steps[1]!.title }));
  expect(
    await screen.findByRole("button", { name: workSv.markDoneWithSteps(2) }),
  ).toBeInTheDocument();
  expect((await notice(changedLabelsSv)).textContent).toBe(said);
});

it("picks the words by locale and keeps both languages complete", () => {
  expect(changedLabelsFor("sv-SE")).toBe(changedLabelsSv);
  expect(changedLabelsFor("en-GB")).toBe(changedLabelsEn);
});

it("does not fill in a half-typed date or time from the saved Task", () => {
  const start = draftFromTask({ ...before, due_at: null });
  const typing: DraftState = {
    values: start,
    base: start,
    dueIncomplete: true,
  };
  expect(follow(typing, after).values.due).toBe("");
  expect(follow(typing, after).values.title).toBe(after.title);
  expect(
    follow({ ...typing, dueIncomplete: false, timeIncomplete: true }, after)
      .values.time,
  ).toBe("");
});
