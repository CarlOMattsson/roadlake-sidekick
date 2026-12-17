import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { RoomMessageContext } from "@/features/mcp-apps/ui/room-context";
import { aiLabelsEn } from "@/features/work-app/ai/ai-labels";
import { keepPlanDraft } from "@/features/work-app/ai/plan-draft";
import { workEn } from "@/features/work-app/shared/labels";
import type { WorkTransport } from "@/features/work-app/transport/transport";
import {
  AI_STEP_ID,
  aiTask,
  aiTransport,
  noPlan,
  OWNER_STEP_ID,
  ownerPlanStep,
  plan,
} from "@tests/helpers/ai-plan-fixtures";
import {
  KEY,
  keyOf,
  rootTask,
  taskA,
  transport,
} from "@tests/helpers/work-app-fixtures";

/*
 * Writing a Task's plan for AI steps by hand, for a host with no Claude to ask (the phone): the form, what it sends, and
 * what it does not offer. The views run in jsdom with a simulated host; this is not a real Android host.
 */

const a = aiLabelsEn;

// A form left with changes stays as the Task's draft for the session; every test starts without one.
afterEach(() => keepPlanDraft(taskA.id, undefined));

/** A phone's host: it answers the plan tools but not the mark (update_task with ai_possible), as the real one does. */
function phone(work: WorkTransport): WorkTransport {
  return {
    ...work,
    supportsCall: (name: string, args: object) =>
      !(name === "update_task" && JSON.stringify(args).includes("ai_possible")),
  };
}

/** A field of Step `n`, named by its place and its label ("Step 2 What needs doing?"). */
const field = (n: number, label: string) => `${a.stepNumber(n)} ${label}`;

const saved = (overrides = {}) =>
  vi.fn().mockResolvedValue({
    plan: plan({ task_version: 2, ...overrides }),
  });

it("starts a plan from the ⋯ menu of a Task that is not marked: it lists the Task's Steps, adds a plan Step at the end, and reads the Task again once it is saved", async () => {
  const user = userEvent.setup();
  const setAiPlan = saved();
  const getTask = vi
    .fn()
    .mockResolvedValueOnce({ task: taskA })
    .mockResolvedValue({ task: { ...aiTask, version: 2 } });
  // A Task not yet marked: the server's plan has state "none" and lists its one Step, the owner's.
  const getAiPlan = vi
    .fn()
    .mockResolvedValueOnce({
      plan: plan({ state: "none", digest: "", steps: [ownerPlanStep()] }),
    })
    .mockResolvedValue({ plan: plan({ task_version: 2 }) });
  const work = phone(transport({ getTask, setAiPlan, getAiPlan }));
  render(rootTask(work));
  await user.click(
    await screen.findByRole("button", { name: workEn.moreActions }),
  );
  expect(screen.queryByRole("button", { name: a.possible })).toBeNull();
  await user.click(screen.getByRole("button", { name: a.writePlanMenu }));

  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(getAiPlan).toHaveBeenCalledWith(taskA.id);
  // The Task's Step stands first, by its place and title, the owner's until it is handed to Claude.
  expect(within(form).getByText(a.editIntro)).toBeInTheDocument();
  expect(within(form).getByText("Ring Anna")).toBeInTheDocument();
  expect(
    within(
      within(form).getByRole("group", {
        name: a.performerFor("step 1, Ring Anna"),
      }),
    ).getByRole("button", { name: a.performer.owner }),
  ).toHaveAttribute("aria-pressed", "true");
  // The Task's own Step list (and its "Add a step") steps aside while the form lists the Steps.
  expect(screen.queryByRole("button", { name: workEn.addStep })).toBeNull();

  await user.click(within(form).getByRole("button", { name: a.addPlanStep }));
  await user.type(
    within(form).getByRole("textbox", { name: field(2, a.titleLabel) }),
    "Sök fram priser",
  );
  // A new plan Step is for Claude: its instruction is asked for at once.
  await user.type(
    within(form).getByRole("textbox", { name: field(2, a.goalLabel) }),
    "Find three prices",
  );
  await user.click(within(form).getByRole("button", { name: a.savePlan }));

  await waitFor(() => expect(setAiPlan).toHaveBeenCalledTimes(1));
  expect(setAiPlan).toHaveBeenCalledWith(
    taskA.id,
    taskA.version,
    [
      { step_id: OWNER_STEP_ID, performer: "owner", ai_spec: null },
      {
        title: "Sök fram priser",
        performer: "ai",
        ai_spec: { goal: "Find three prices" },
      },
    ],
    expect.stringMatching(KEY),
  );
  // The plan marks the Task, so the Task is read again and its plan card stands where the form was.
  expect(await screen.findByText(a.planSaved)).toBeInTheDocument();
  expect(getTask).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("form", { name: a.writePlan })).toBeNull();
});

it("changes a plan: the Steps keep their id, an AI Step keeps the rest of its instruction, an owner Step sends no instruction", async () => {
  const user = userEvent.setup();
  const setAiPlan = saved();
  render(rootTask(phone(aiTransport({ setAiPlan }))));
  await user.click(await screen.findByRole("button", { name: a.editPlan }));

  const form = await screen.findByRole("form", { name: a.writePlan });
  // The Steps the Task has are listed by title, with no field for it.
  expect(within(form).getByText("Ring Anna")).toBeInTheDocument();
  const goal = within(form).getByRole("textbox", {
    name: field(2, a.goalLabel),
  });
  await user.clear(goal);
  await user.type(goal, "Find two prices");
  await user.click(within(form).getByRole("button", { name: a.savePlan }));

  await waitFor(() => expect(setAiPlan).toHaveBeenCalledTimes(1));
  const [, version, steps] = setAiPlan.mock.calls[0] as [
    string,
    number,
    unknown[],
  ];
  expect(version).toBe(aiTask.version);
  expect(steps[0]).toEqual({
    step_id: OWNER_STEP_ID,
    performer: "owner",
    ai_spec: null,
  });
  expect(steps[1]).toMatchObject({
    step_id: AI_STEP_ID,
    performer: "ai",
    ai_spec: {
      goal: "Find two prices",
      done_when: ["three prices are found"],
      capabilities: ["web_search", "read_task_context"],
    },
  });
  expect(steps).toHaveLength(2);
});

it("will not save a new Step without a title or an AI Step without what it will do, and sends nothing", async () => {
  const user = userEvent.setup();
  const setAiPlan = saved();
  render(
    rootTask(
      phone(
        aiTransport({
          setAiPlan,
          getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
        }),
      ),
    ),
  );
  await user.click(await screen.findByRole("button", { name: a.writePlan }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  expect(await within(form).findByRole("alert")).toHaveTextContent(
    a.planTitleRequired,
  );

  await user.type(
    within(form).getByRole("textbox", { name: field(1, a.titleLabel) }),
    "Sök fram priser",
  );
  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  expect(await within(form).findByRole("alert")).toHaveTextContent(
    a.planGoalRequired,
  );
  expect(setAiPlan).not.toHaveBeenCalled();
});

it("says why a save failed, keeps the form, and reads the Task again when it moved on; a retry of the same plan keeps its key", async () => {
  const user = userEvent.setup();
  const setAiPlan = vi
    .fn()
    .mockRejectedValueOnce(new Error("down"))
    .mockRejectedValueOnce(new HostToolError("conflict"))
    .mockResolvedValue({ plan: plan() });
  const work = phone(
    aiTransport({
      setAiPlan,
      getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
    }),
  );
  render(rootTask(work));
  await user.click(await screen.findByRole("button", { name: a.writePlan }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  await user.type(
    within(form).getByRole("textbox", { name: field(1, a.titleLabel) }),
    "Ring Anna",
  );
  await user.click(
    within(
      within(form).getByRole("group", { name: a.performerFor("step 1") }),
    ).getByRole("button", { name: a.performer.owner }),
  );
  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  expect(await within(form).findByText(a.planSaveFailed)).toBeInTheDocument();
  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  expect(await within(form).findByText(a.planConflict)).toBeInTheDocument();
  // The same plan again: the key stays through a failure that settled nothing, and the conflict took a new one.
  expect(keyOf(setAiPlan, 1)).toBe(keyOf(setAiPlan, 0));
  expect(work.getTask).toHaveBeenCalledTimes(2);
  expect(
    within(form).getByRole("textbox", { name: field(1, a.titleLabel) }),
  ).toHaveValue("Ring Anna");
  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  await waitFor(() => expect(setAiPlan).toHaveBeenCalledTimes(3));
  expect(keyOf(setAiPlan, 2)).not.toBe(keyOf(setAiPlan, 1));
});

it("cancels without writing", async () => {
  const user = userEvent.setup();
  const setAiPlan = saved();
  render(
    rootTask(
      phone(
        aiTransport({
          setAiPlan,
          getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
        }),
      ),
    ),
  );
  await user.click(await screen.findByRole("button", { name: a.writePlan }));
  await user.click(await screen.findByRole("button", { name: a.cancel }));
  expect(screen.queryByRole("form", { name: a.writePlan })).toBeNull();
  expect(setAiPlan).not.toHaveBeenCalled();
});

it("asks before Cancel throws away what was written, and keeps it on Keep editing", async () => {
  const user = userEvent.setup();
  const setAiPlan = saved();
  render(
    rootTask(
      phone(
        aiTransport({
          setAiPlan,
          getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
        }),
      ),
    ),
  );
  await user.click(await screen.findByRole("button", { name: a.writePlan }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  const title = within(form).getByRole("textbox", {
    name: field(1, a.titleLabel),
  });
  await user.type(title, "Ring Anna");
  await user.click(within(form).getByRole("button", { name: a.cancel }));
  expect(within(form).getByText(a.discardQuestion)).toBeInTheDocument();
  await user.click(within(form).getByRole("button", { name: a.keepEditing }));
  expect(title).toHaveValue("Ring Anna");
  await user.click(within(form).getByRole("button", { name: a.cancel }));
  await user.click(within(form).getByRole("button", { name: a.discard }));
  expect(screen.queryByRole("form", { name: a.writePlan })).toBeNull();
  expect(setAiPlan).not.toHaveBeenCalled();
});

it("says over Save that nothing runs, and that a changed approved plan is approved again", async () => {
  const user = userEvent.setup();
  render(
    rootTask(
      phone(
        aiTransport({
          getAiPlan: vi.fn().mockResolvedValue({
            plan: plan({
              state: "approved",
              approved_at: new Date().toISOString(),
            }),
          }),
        }),
      ),
    ),
  );
  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(within(form).getByText(a.approveLead)).toBeInTheDocument();
  expect(within(form).getByText(a.saveNoteApproved)).toBeInTheDocument();
});

it("offers no form where Claude can be asked, and none where the host does not answer set_ai_plan", async () => {
  const send = vi.fn().mockResolvedValue(true);
  const { unmount } = render(
    <RoomMessageContext.Provider value={send}>
      {rootTask(
        phone(
          aiTransport({
            getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
          }),
        ),
      )}
    </RoomMessageContext.Provider>,
  );
  expect(await screen.findByText(a.none)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: a.askPlan })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.writePlan })).toBeNull();
  unmount();

  render(
    rootTask({
      ...aiTransport({
        getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
      }),
      supportsTool: (name: string) => name !== "set_ai_plan",
    }),
  );
  expect(await screen.findByText(a.none)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.writePlan })).toBeNull();
});
