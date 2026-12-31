import {
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { aiLabelsEn, aiLabelsSv } from "@/features/work-app/ai/ai-labels";
import { keepPlanReview } from "@/features/work-app/ai/plan-review";
import { useAiPlan } from "@/features/work-app/ai/use-ai-plan";
import type { WorkTask } from "@/features/work-app/transport/transport";
import { RoomMessageContext } from "@/features/mcp-apps/ui/room-context";
import { workEn } from "@/features/work-app/shared/labels";
import {
  aiStep,
  aiTask,
  aiTransport,
  DIGEST,
  NEW_DIGEST,
  noPlan,
  ownerStep,
  plan,
} from "@tests/helpers/ai-plan-fixtures";
import {
  KEY,
  keyOf,
  projectA,
  projectTask,
  rootProject,
  rootTask,
  taskA,
  transport,
} from "@tests/helpers/work-app-fixtures";

/*
 * The AI plan of a Task in the Work room: the mark in the menu and on the row, the plan card, its approval and the
 * Step marks. The views run in jsdom with a simulated host; this is not a real Claude or Android host.
 */

const a = aiLabelsEn;

// Each test reads the plan afresh: what an earlier test read is not what this one compares with.
afterEach(() => keepPlanReview(taskA.id, undefined));

function withSend(
  send = vi.fn().mockResolvedValue(true),
  work = aiTransport(),
) {
  return {
    send,
    work,
    ui: (
      <RoomMessageContext.Provider value={send}>
        {rootTask(work)}
      </RoomMessageContext.Provider>
    ),
  };
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: workEn.moreActions }),
  );
}

/* 1. The mark */

it("marks the Task as possible with AI from the ⋯ menu", async () => {
  const user = userEvent.setup();
  const updateTask = vi
    .fn()
    .mockResolvedValue({ task: { ...taskA, ai_possible: true, version: 2 } });
  render(
    rootTask(
      transport({
        updateTask,
        getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
      }),
    ),
  );
  await openMenu(user);
  const entry = screen.getByRole("button", { name: a.possible });
  expect(entry).toHaveAttribute("aria-pressed", "false");
  await user.click(entry);
  await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
  expect(updateTask).toHaveBeenCalledWith(
    taskA.id,
    1,
    { ai_possible: true },
    expect.stringMatching(KEY),
  );
});

it("shows the menu entry pressed and clears the mark when the Task is marked", async () => {
  const user = userEvent.setup();
  const updateTask = vi
    .fn()
    .mockResolvedValue({ task: { ...aiTask, ai_possible: false, version: 2 } });
  render(
    rootTask(
      aiTransport({
        updateTask,
        getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
      }),
    ),
  );
  await openMenu(user);
  const entry = screen.getByRole("button", { name: a.possible });
  expect(entry).toHaveAttribute("aria-pressed", "true");
  await user.click(entry);
  await waitFor(() => expect(updateTask).toHaveBeenCalledTimes(1));
  expect(updateTask).toHaveBeenCalledWith(
    taskA.id,
    1,
    { ai_possible: false },
    expect.stringMatching(KEY),
  );
});

it("offers the mark only when the host answers update_task with ai_possible", async () => {
  const user = userEvent.setup();
  render(
    rootTask(
      transport({
        supportsCall: (name: string, args: object) =>
          !(
            name === "update_task" &&
            "changes" in args &&
            JSON.stringify(args.changes).includes("ai_possible")
          ),
      }),
    ),
  );
  await openMenu(user);
  expect(screen.queryByRole("button", { name: a.possible })).toBeNull();
});

it("draws the AI mark on a Task's row in a Project when the Task is marked", async () => {
  const work = transport({
    listProjectTasks: vi.fn().mockResolvedValue({
      items: [
        {
          id: projectTask.id,
          title: projectTask.title,
          status: projectTask.status,
          due_at: null,
          ai_possible: true,
        },
        {
          id: taskA.id,
          title: taskA.title,
          status: "todo",
          due_at: null,
        },
      ],
      next_cursor: null,
    }),
  });
  render(rootProject(work, projectA.id));
  await screen.findByText(projectTask.title);
  expect(screen.getAllByRole("img", { name: a.possible })).toHaveLength(1);
});

it("reads the plan again when a Step is changed in the Task's own list", async () => {
  const user = userEvent.setup();
  const getAiPlan = vi.fn().mockResolvedValue({ plan: plan() });
  const completeTaskStep = vi.fn().mockResolvedValue({
    step: { ...ownerStep, status: "completed", version: 2 },
  });
  render(rootTask(aiTransport({ getAiPlan, completeTaskStep })));
  const box = await screen.findByRole("checkbox", { name: ownerStep.title });
  await waitFor(() => expect(getAiPlan).toHaveBeenCalledTimes(1));
  await user.click(box);
  await waitFor(() => expect(getAiPlan).toHaveBeenCalledTimes(2));
});

/* 2. No plan */

it("says there is no plan and asks Claude to plan with the title and the id", async () => {
  const user = userEvent.setup();
  const { send, ui } = withSend(
    undefined,
    aiTransport({ getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }) }),
  );
  render(ui);
  expect(await screen.findByText(a.none)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: a.askPlan }));
  expect(send).toHaveBeenCalledTimes(1);
  const text = send.mock.calls[0]?.[0] as string;
  expect(text).toContain(taskA.title);
  expect(text).toContain(taskA.id);
});

it("draws no ask button without the host's messages", async () => {
  render(
    rootTask(
      aiTransport({ getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }) }),
    ),
  );
  expect(await screen.findByText(a.none)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.askPlan })).toBeNull();
});

it("reads no plan for a Task that is not marked", async () => {
  const work = transport();
  render(rootTask(work));
  await screen.findByRole("heading", { name: taskA.title });
  expect(work.getAiPlan).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading", { name: a.heading })).toBeNull();
});

/* 3. A draft */

it("sums up the draft before its button: what Claude does with its whole instruction, the owner's share, the cost", async () => {
  render(rootTask(aiTransport()));
  const card = (await screen.findByRole("heading", { name: a.heading }))
    .parentElement as HTMLElement;
  expect(await within(card).findByText(a.draft)).toBeInTheDocument();
  expect(within(card).getByText(a.claudeDoes(1, 2))).toBeInTheDocument();
  // Claude's Step by its place in the Task, its instruction open: nothing of what is approved is folded away.
  expect(within(card).getByText(a.stepNumber(2))).toBeInTheDocument();
  expect(within(card).getByText(aiStep.title)).toBeInTheDocument();
  expect(within(card).queryByText(ownerStep.title)).toBeNull();
  expect(within(card).getByText(a.ownerDoes(1))).toBeInTheDocument();
  expect(
    within(card).getByText("Find three prices for the service"),
  ).toBeInTheDocument();
  expect(
    within(card).getByText(a.doneWhen(["three prices are found"])),
  ).toBeInTheDocument();
  expect(
    within(card).getByText(a.tools(["web search", "the task’s text"])),
  ).toBeInTheDocument();
  expect(
    within(card).getByText(a.output("checklist", "4,000")),
  ).toBeInTheDocument();
  expect(
    within(card).getByText("Asks you about the budget."),
  ).toBeInTheDocument();
  expect(within(card).getByText(a.stepBudget("0.50 USD"))).toBeInTheDocument();
  expect(
    within(card).getByText(/^Step \d+, at most per attempt$/).nextSibling,
  ).toHaveTextContent("0.50 USD");
  expect(within(card).getByText(a.costTask).nextSibling).toHaveTextContent(
    "2.00 USD",
  );
  // The consequence comes before the button, which is the last thing of the decision.
  const consequence = within(card).getByText(a.approveLead);
  // What Claude may do in this plan stands with the decision, not only in the editor.
  expect(consequence.parentElement).toHaveTextContent(a.approveBounds);
  const button = within(card).getByRole("button", { name: a.approve });
  expect(
    consequence.compareDocumentPosition(button) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("approves exactly the digest it read, then shows the approval time and drops the button", async () => {
  const user = userEvent.setup();
  const approvedAt = new Date().toISOString();
  const approveAiPlan = vi.fn().mockResolvedValue({
    plan: plan({ state: "approved", approved_at: approvedAt }),
  });
  const work = aiTransport({ approveAiPlan });
  render(rootTask(work));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  expect(approveAiPlan).toHaveBeenCalledWith(
    taskA.id,
    DIGEST,
    plan().task_cap_usd,
    expect.stringMatching(KEY),
  );
  expect(await screen.findByText(/^Approved \d{2}:\d{2}$/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.approve })).toBeNull();
  expect(screen.getByText(a.approvedNext)).toBeInTheDocument();
});

it("sends the task cap it read, as it was read, with the approval", async () => {
  const user = userEvent.setup();
  const approveAiPlan = vi.fn().mockResolvedValue({
    plan: plan({
      state: "approved",
      approved_at: new Date().toISOString(),
      task_cap_usd: 2.35,
    }),
  });
  render(
    rootTask(
      aiTransport({
        getAiPlan: vi
          .fn()
          .mockResolvedValue({ plan: plan({ task_cap_usd: 2.35 }) }),
        approveAiPlan,
      }),
    ),
  );
  await user.click(await screen.findByRole("button", { name: a.approve }));
  await waitFor(() => expect(approveAiPlan).toHaveBeenCalledTimes(1));
  expect(approveAiPlan.mock.calls[0]?.[2]).toBe(2.35);
});

it("shows the plan-changed notice when the cap moved, and approves again with the cap it reads next, under a new key", async () => {
  const user = userEvent.setup();
  const getAiPlan = vi
    .fn()
    .mockResolvedValueOnce({ plan: plan({ task_cap_usd: 2 }) })
    .mockResolvedValue({ plan: plan({ task_cap_usd: 5 }) });
  const approveAiPlan = vi
    .fn()
    .mockRejectedValueOnce(new HostToolError("conflict", "plan_changed"))
    .mockResolvedValue({
      plan: plan({
        state: "approved",
        approved_at: new Date().toISOString(),
        task_cap_usd: 5,
      }),
    });
  render(rootTask(aiTransport({ getAiPlan, approveAiPlan })));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(a.approveConflict);
  // Nothing was approved, and the plan is read again by itself: the new cap is listed before it can be approved.
  await user.click(await screen.findByRole("button", { name: a.showChange }));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  await waitFor(() => expect(approveAiPlan).toHaveBeenCalledTimes(2));
  expect(approveAiPlan.mock.calls[0]?.[2]).toBe(2);
  expect(approveAiPlan.mock.calls[1]?.[2]).toBe(5);
  expect(keyOf(approveAiPlan, 1)).not.toBe(keyOf(approveAiPlan, 0));
});

it("retries a failed approval with the same key", async () => {
  const user = userEvent.setup();
  const approveAiPlan = vi
    .fn()
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue({
      plan: plan({ state: "approved", approved_at: new Date().toISOString() }),
    });
  render(rootTask(aiTransport({ approveAiPlan })));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  expect(await screen.findByText(a.approveFailed)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /try again/i }));
  expect(await screen.findByText(/^Approved \d{2}:\d{2}$/)).toBeInTheDocument();
  expect(approveAiPlan).toHaveBeenCalledTimes(2);
  expect(keyOf(approveAiPlan, 1)).toBe(keyOf(approveAiPlan, 0));
});

it("offers no approval when the host does not answer approve_ai_plan", async () => {
  render(
    rootTask(
      aiTransport({
        supportsTool: (name: string) => name !== "approve_ai_plan",
      }),
    ),
  );
  expect(await screen.findByText(a.draft)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.approve })).toBeNull();
});

it("says a plan is approved on one line with where Claude's Steps stand, and unfolds the plan", async () => {
  const user = userEvent.setup();
  render(
    rootTask(
      aiTransport({
        getAiPlan: vi.fn().mockResolvedValue({
          plan: plan({
            state: "approved",
            approved_at: new Date().toISOString(),
          }),
        }),
      }),
    ),
  );
  const fold = await screen.findByRole("button", { name: a.showPlan });
  expect(
    screen.getByText(`${a.claudeDoes(1, 2)} · ${a.progress.review(1)}`),
  ).toBeInTheDocument();
  expect(screen.queryByText(a.costTask)).toBeNull();
  await user.click(fold);
  expect(screen.getByText(a.costTask)).toBeInTheDocument();
  expect(screen.getByText("Find three prices for the service")).toBeVisible();
  expect(screen.getByRole("button", { name: a.hidePlan })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

it("asks Claude to change the plan", async () => {
  const user = userEvent.setup();
  const { send, ui } = withSend();
  render(ui);
  await user.click(await screen.findByRole("button", { name: a.change }));
  const text = send.mock.calls[0]?.[0] as string;
  expect(text).toContain(taskA.title);
  expect(text).toContain(taskA.id);
});

/* 4. A plan changed after its approval */

it("asks for a new approval when the plan changed since the approval", async () => {
  render(
    rootTask(
      aiTransport({
        getAiPlan: vi.fn().mockResolvedValue({
          plan: plan({
            state: "changed_since_approval",
            approved_at: "2026-11-15T08:00:00Z",
          }),
        }),
      }),
    ),
  );
  // No approved version on this device to compare with: the whole plan is to be read again.
  expect(await screen.findByText(a.changedUnknown)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: a.approve })).toBeEnabled();
});

it("after the view is left and opened again, shows step by step what changed since the approval", async () => {
  const user = userEvent.setup();
  const approved = plan({
    state: "approved",
    approved_at: "2026-11-15T08:00:00Z",
  });
  const spec = approved.steps[1]!.ai_spec!;
  const changed = plan({
    state: "changed_since_approval",
    approved_at: "2026-11-15T08:00:00Z",
    digest: NEW_DIGEST,
    steps: [
      approved.steps[0]!,
      {
        ...approved.steps[1]!,
        ai_spec: {
          ...spec,
          goal: "Find five prices",
          budget: { ...spec.budget, max_usd: 0.75 },
        },
      },
    ],
  });
  const getAiPlan = vi
    .fn()
    .mockResolvedValueOnce({ plan: approved })
    .mockResolvedValue({ plan: changed });
  const work = aiTransport({ getAiPlan });
  const first = render(rootTask(work));
  expect(await screen.findByText(/Approved/)).toBeInTheDocument();
  first.unmount();

  render(rootTask(work));
  const box = await screen.findByRole("group", {
    name: a.changedSinceApproval,
  });
  expect(within(box).getByText(a.diff.part.goal)).toBeInTheDocument();
  expect(within(box).getByText("Find five prices")).toBeInTheDocument();
  expect(within(box).getByText("0.75 USD")).toBeInTheDocument();
  expect(within(box).getByText(a.diff.othersSame)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.approve })).toBeNull();
  await user.click(within(box).getByRole("button", { name: a.showChange }));
  // Seen: the same list stays, calm, and the plan can be approved.
  expect(screen.getByText(a.changesSinceApproval)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: a.approve })).toBeEnabled();
});

it("does not take a plan that changed while the phone asked for its lock as approved in silence", async () => {
  const user = userEvent.setup();
  const approveAiPlan = vi.fn().mockResolvedValue({
    plan: plan({
      state: "approved",
      approved_at: new Date().toISOString(),
      task_cap_usd: 3,
    }),
  });
  render(rootTask(aiTransport({ approveAiPlan })));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  expect(await screen.findByText(a.movedApproved)).toBeInTheDocument();
  expect(screen.getByText(a.diff.cap)).toBeInTheDocument();
  expect(screen.getByText("3.00 USD")).toBeInTheDocument();
});

it("reads the plan again by itself after a conflicting approval, shows the change first, and approves the new digest", async () => {
  const user = userEvent.setup();
  const getAiPlan = vi
    .fn()
    .mockResolvedValueOnce({ plan: plan() })
    .mockResolvedValue({ plan: plan({ digest: NEW_DIGEST }) });
  const approveAiPlan = vi
    .fn()
    .mockRejectedValueOnce(new HostToolError("conflict"))
    .mockResolvedValue({
      plan: plan({ state: "approved", approved_at: new Date().toISOString() }),
    });
  render(rootTask(aiTransport({ getAiPlan, approveAiPlan })));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(a.approveConflict);
  expect(within(alert).queryByRole("button")).toBeNull();
  await waitFor(() => expect(getAiPlan).toHaveBeenCalledTimes(2));
  // The plan came back with other content: what changed is shown, and no approve button until it is seen.
  const show = await screen.findByRole("button", { name: a.showChange });
  expect(screen.getByText(a.changedSinceRead)).toBeInTheDocument();
  expect(screen.getByText(a.diff.description)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.approve })).toBeNull();
  await user.click(show);
  expect(screen.getByText(a.changesHeading)).toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: a.approve }));
  await waitFor(() => expect(approveAiPlan).toHaveBeenCalledTimes(2));
  expect(approveAiPlan.mock.calls[1]?.[1]).toBe(NEW_DIGEST);
  // A new click starts over with a new key.
  expect(keyOf(approveAiPlan, 1)).not.toBe(keyOf(approveAiPlan, 0));
});

it("says nothing from the backend when the approval is forbidden", async () => {
  const user = userEvent.setup();
  const approveAiPlan = vi
    .fn()
    .mockRejectedValue(new HostToolError("forbidden"));
  render(rootTask(aiTransport({ approveAiPlan })));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  expect(await screen.findByText(a.approveForbidden)).toBeInTheDocument();
});

it("shows a general failure with Try again when the server refused a call without the app's mark", async () => {
  const user = userEvent.setup();
  const approveAiPlan = vi
    .fn()
    .mockRejectedValueOnce(new HostToolError("forbidden", "app_only"))
    .mockResolvedValue({
      plan: plan({ state: "approved", approved_at: new Date().toISOString() }),
    });
  render(rootTask(aiTransport({ approveAiPlan })));
  await user.click(await screen.findByRole("button", { name: a.approve }));
  expect(await screen.findByText(a.approveFailed)).toBeInTheDocument();
  expect(screen.queryByText(a.approveForbidden)).toBeNull();
  await user.click(screen.getByRole("button", { name: /try again/i }));
  await waitFor(() => expect(approveAiPlan).toHaveBeenCalledTimes(2));
});

it("offers Try again when the plan cannot be read", async () => {
  const user = userEvent.setup();
  const getAiPlan = vi
    .fn()
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue({ plan: plan() });
  render(rootTask(aiTransport({ getAiPlan })));
  await user.click(await screen.findByRole("button", { name: /try again/i }));
  expect(await screen.findByText(a.draft)).toBeInTheDocument();
  expect(getAiPlan).toHaveBeenCalledTimes(2);
});

/* 7. Language parity */

it("keeps the Swedish and English words in step, nested objects included", () => {
  const shape = (value: unknown): unknown =>
    typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value).map(([key, inner]) => [key, shape(inner)]),
        )
      : typeof value;
  expect(Object.keys(aiLabelsSv)).toEqual(Object.keys(aiLabelsEn));
  expect(shape(aiLabelsSv)).toEqual(shape(aiLabelsEn));
  for (const key of ["capability", "reviewed", "openRun"] as const)
    expect(Object.keys(aiLabelsSv[key])).toEqual(Object.keys(aiLabelsEn[key]));
  // Swedish is not a copy of the English words.
  expect(aiLabelsSv.possible).not.toBe(aiLabelsEn.possible);
});

/* 8. The Step mark */

it("marks a Claude Step in a Task with an AI Step, and where it stands; an owner Step goes unmarked", async () => {
  render(rootTask(aiTransport()));
  const row = await screen.findByText(
    (_, node) =>
      node?.tagName === "SPAN" &&
      node.textContent?.startsWith(aiStep.title) === true,
    { selector: ".work-steps span" },
  );
  const list = row.closest("ul") as HTMLElement;
  expect(
    within(list).getByRole("img", {
      name: "Performed by Claude, review the result",
    }),
  ).toBeInTheDocument();
  expect(
    within(list).queryByRole("img", { name: "Performed by you" }),
  ).toBeNull();
});

it("draws no Step marks in a Task without an AI Step", async () => {
  const work = transport({
    listTaskSteps: vi.fn().mockResolvedValue({
      items: [ownerStep, { ...ownerStep, id: "other", title: "Skriv" }],
      next_cursor: null,
    }),
  });
  render(rootTask(work));
  await screen.findByText(ownerStep.title);
  expect(screen.queryByRole("img", { name: /Performed by/ })).toBeNull();
});

it("on the phone, says by the approval that the screen lock confirms it; in Claude it says nothing of it", async () => {
  render(rootTask(aiTransport({ confirmsOnPhone: true })));
  const card = (await screen.findByRole("heading", { name: a.heading }))
    .parentElement as HTMLElement;
  const lock = await within(card).findByText(a.confirmOnPhone);
  const button = within(card).getByRole("button", { name: a.approve });
  expect(
    lock.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(aiLabelsSv.confirmOnPhone).toBe("Bekräftas med telefonens skärmlås.");
});

it("in Claude the approval has no screen-lock line", async () => {
  render(rootTask(aiTransport()));
  const card = (await screen.findByRole("heading", { name: a.heading }))
    .parentElement as HTMLElement;
  await within(card).findByRole("button", { name: a.approve });
  expect(within(card).queryByText(a.confirmOnPhone)).toBeNull();
});

/* 5. A plan changed while the owner was away */

it("holds a plan that changed since the owner left the Task, also when the Task arrives late", async () => {
  const away = { ...aiTask, id: "019f0000-0000-7000-8000-0000000000a7" };
  const read = (digest: string) =>
    aiTransport({
      getAiPlan: vi.fn().mockResolvedValue({ plan: plan({ digest }) }),
    });
  const first = renderHook(
    ({ task }: { task: WorkTask | undefined }) => useAiPlan(read(DIGEST), task),
    { initialProps: { task: away } },
  );
  await waitFor(() => expect(first.result.current.phase).toBe("ready"));
  expect(first.result.current.changed).toBe(false);
  first.unmount();

  // The frame mounts before the Task is read, so the id is not known at first.
  const work = read(NEW_DIGEST);
  const back = renderHook(
    ({ task }: { task: WorkTask | undefined }) => useAiPlan(work, task),
    { initialProps: { task: undefined as WorkTask | undefined } },
  );
  back.rerender({ task: away });
  await waitFor(() => expect(back.result.current.phase).toBe("ready"));
  expect(back.result.current.changed).toBe(true);
});
