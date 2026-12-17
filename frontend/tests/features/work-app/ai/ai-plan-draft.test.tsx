import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { UnsavedGuardContext } from "@/features/mcp-apps/unsaved-guard";
import { aiLabelsEn } from "@/features/work-app/ai/ai-labels";
import {
  keepPlanDraft,
  planBase,
  planDraft,
  resumeRows,
  rowsOf,
  type PlanRow,
} from "@/features/work-app/ai/plan-draft";
import type { WorkTransport } from "@/features/work-app/transport/transport";
import {
  AI_STEP_ID,
  aiTransport,
  noPlan,
  OWNER_STEP_ID,
  plan,
} from "@tests/helpers/ai-plan-fixtures";
import { rootTask, taskA } from "@tests/helpers/work-app-fixtures";

/*
 * A plan form left with changes on the phone (a room change, Back, the app put away) stays as a draft for the session:
 * kept apart from the saved plan, taken up again, discarded only when asked. The views run in jsdom with a simulated
 * host; this is not a real Android host.
 */

const a = aiLabelsEn;
const field = (n: number, label: string) => `${a.stepNumber(n)} ${label}`;

function phone(work: WorkTransport): WorkTransport {
  return {
    ...work,
    supportsCall: (name: string, args: object) =>
      !(name === "update_task" && JSON.stringify(args).includes("ai_possible")),
  };
}

afterEach(() => keepPlanDraft(taskA.id, undefined));

describe("resumeRows", () => {
  const current = rowsOf(plan());
  it("takes who does each Step and its instruction from the draft, and its new Steps at the end", () => {
    const draft: PlanRow[] = [
      { ...current[0]!, performer: "ai", goal: "Ring och fråga" },
      { ...current[1]!, goal: "Hitta två priser" },
      { key: 5, title: "Sammanfatta", performer: "ai", goal: "Kort" },
    ];
    const rows = resumeRows(current, draft);
    expect(rows.map((row) => [row.stepId, row.performer, row.goal])).toEqual([
      [OWNER_STEP_ID, "ai", "Ring och fråga"],
      [AI_STEP_ID, "ai", "Hitta två priser"],
      [undefined, "ai", "Kort"],
    ]);
    expect(rows.map((row) => row.key)).toEqual([0, 1, 2]);
    // The server's instruction for the AI Step stays; only its goal comes from the draft.
    expect(rows[1]!.spec?.done_when).toEqual(["three prices are found"]);
  });

  it("leaves out a Step the Task no longer has and keeps a completed Step as it is", () => {
    const done = current.map((row, index) =>
      index === 0 ? { ...row, done: true } : row,
    );
    const draft: PlanRow[] = [
      { ...current[0]!, performer: "ai", goal: "x" },
      { key: 1, stepId: "gone", title: "Borta", performer: "ai", goal: "y" },
    ];
    const rows = resumeRows(done, draft);
    expect(rows.map((row) => [row.stepId, row.performer])).toEqual([
      [OWNER_STEP_ID, "owner"],
      [AI_STEP_ID, "ai"],
    ]);
  });
});

describe("the draft store", () => {
  it("keeps a draft in the session's storage and drops it again", () => {
    const draft = { rows: rowsOf(plan()), base: "[]" };
    keepPlanDraft("t-store", draft);
    expect(planDraft("t-store")).toEqual(draft);
    expect(
      JSON.parse(
        sessionStorage.getItem("sidekick.work.aiPlanDraft:t-store") ?? "",
      ),
    ).toEqual(draft);
    keepPlanDraft("t-store", undefined);
    expect(planDraft("t-store")).toBeUndefined();
    expect(sessionStorage.getItem("sidekick.work.aiPlanDraft:t-store")).toBe(
      null,
    );
  });

  it("ignores what in the storage is not a draft", () => {
    sessionStorage.setItem(
      "sidekick.work.aiPlanDraft:t-bad",
      JSON.stringify({ rows: [{ title: 1 }], base: "" }),
    );
    expect(planDraft("t-bad")).toBeUndefined();
  });
});

/** Writes an instruction for the AI Step of the plan form, so the form holds changes. */
async function changeGoal(user: ReturnType<typeof userEvent.setup>) {
  const form = await screen.findByRole("form", { name: a.writePlan });
  const goal = within(form).getByRole("textbox", {
    name: field(2, a.goalLabel),
  });
  await user.clear(goal);
  await user.type(goal, "Find two prices");
  return form;
}

it("keeps a form left with changes as a draft apart from the saved plan, takes it up again, and drops it once it is saved", async () => {
  const user = userEvent.setup();
  const setAiPlan = vi.fn().mockResolvedValue({ plan: plan() });
  const work = phone(aiTransport({ setAiPlan }));
  const first = render(rootTask(work));
  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  await changeGoal(user);
  // Changed: the heading says so.
  expect(
    screen.getByRole("heading", { name: `AI plan ${a.draftTag}` }),
  ).toBeInTheDocument();

  // Left (Back, a room change that drops the view): the form goes, the draft stays.
  first.unmount();
  render(rootTask(work));
  const notice = await screen.findByRole("group", { name: a.draftTag });
  expect(await within(notice).findByText(a.draftChange)).toBeInTheDocument();
  // The saved plan is still the one shown and approved; the draft's own way back replaces "Edit the plan".
  expect(screen.getByRole("button", { name: a.approve })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: a.editPlan })).toBeNull();

  await user.click(within(notice).getByRole("button", { name: a.resumeDraft }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(
    within(form).getByRole("textbox", { name: field(2, a.goalLabel) }),
  ).toHaveValue("Find two prices");
  expect(within(form).queryByText(a.draftMoved)).toBeNull();

  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  await waitFor(() => expect(setAiPlan).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(planDraft(taskA.id)).toBeUndefined());
  expect(screen.queryByRole("group", { name: a.draftTag })).toBeNull();
});

it("keeps the draft through a failed save", async () => {
  const user = userEvent.setup();
  const setAiPlan = vi.fn().mockRejectedValue(new HostToolError("down"));
  render(rootTask(phone(aiTransport({ setAiPlan }))));
  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  const form = await changeGoal(user);
  await user.click(within(form).getByRole("button", { name: a.savePlan }));
  expect(await within(form).findByRole("alert")).toBeInTheDocument();
  expect(planDraft(taskA.id)?.rows[1]?.goal).toBe("Find two prices");
});

it("asks before the draft is discarded: Keep keeps it, Discard drops it", async () => {
  const user = userEvent.setup();
  const work = phone(aiTransport());
  const first = render(rootTask(work));
  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  await changeGoal(user);
  first.unmount();
  render(rootTask(work));

  const notice = await screen.findByRole("group", { name: a.draftTag });
  await user.click(
    within(notice).getByRole("button", { name: a.discardDraft }),
  );
  expect(within(notice).getByText(a.discardDraftQuestion)).toBeInTheDocument();
  expect(
    within(notice).getByRole("button", { name: a.keepDraft }),
  ).toHaveFocus();
  await user.click(within(notice).getByRole("button", { name: a.keepDraft }));
  expect(planDraft(taskA.id)).toBeDefined();

  await user.click(
    within(notice).getByRole("button", { name: a.discardDraft }),
  );
  await user.click(
    within(notice).getByRole("button", { name: a.discardDraft }),
  );
  expect(planDraft(taskA.id)).toBeUndefined();
  expect(screen.queryByRole("group", { name: a.draftTag })).toBeNull();
  expect(screen.getByRole("button", { name: a.editPlan })).toBeInTheDocument();
});

it("Cancel and Discard changes in the form drop the draft; a form back where it started leaves none", async () => {
  const user = userEvent.setup();
  render(rootTask(phone(aiTransport())));
  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  const form = await changeGoal(user);
  expect(planDraft(taskA.id)).toBeDefined();
  await user.click(within(form).getByRole("button", { name: a.cancel }));
  await user.click(within(form).getByRole("button", { name: a.discard }));
  expect(planDraft(taskA.id)).toBeUndefined();

  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  const again = await changeGoal(user);
  const goal = within(again).getByRole("textbox", {
    name: field(2, a.goalLabel),
  });
  await user.clear(goal);
  await user.type(goal, "Find three prices for the service");
  expect(planDraft(taskA.id)).toBeUndefined();
});

it("takes a draft of a Task not marked up again on its card", async () => {
  const user = userEvent.setup();
  // A draft begun on a plan with no Steps: one new Step for Claude.
  keepPlanDraft(taskA.id, {
    base: planBase(rowsOf(noPlan())),
    rows: [{ key: 0, title: "Sök priser", performer: "ai", goal: "Två" }],
  });
  render(
    rootTask(
      phone(
        aiTransport({
          getTask: vi.fn().mockResolvedValue({ task: taskA }),
          getAiPlan: vi.fn().mockResolvedValue({ plan: noPlan() }),
        }),
      ),
    ),
  );
  const notice = await screen.findByRole("group", { name: a.draftTag });
  expect(await within(notice).findByText(a.draftNew)).toBeInTheDocument();
  await user.click(within(notice).getByRole("button", { name: a.resumeDraft }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(
    within(form).getByRole("textbox", { name: field(1, a.titleLabel) }),
  ).toHaveValue("Sök priser");
  expect(within(form).queryByText(a.draftMoved)).toBeNull();
});

it("says when the plan changed since the draft was begun", async () => {
  const user = userEvent.setup();
  const before = rowsOf(plan({ steps: plan().steps.slice(0, 1) }));
  keepPlanDraft(taskA.id, {
    base: planBase(before),
    rows: [{ ...before[0]!, performer: "ai", goal: "Ring och fråga" }],
  });
  render(rootTask(phone(aiTransport())));
  const notice = await screen.findByRole("group", { name: a.draftTag });
  await user.click(within(notice).getByRole("button", { name: a.resumeDraft }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(within(form).getByText(a.draftMoved)).toBeInTheDocument();
  // The Step the draft changed keeps the change; the Step added since stands as the server has it.
  expect(
    within(form).getByRole("textbox", { name: field(1, a.goalLabel) }),
  ).toHaveValue("Ring och fråga");
  expect(
    within(form).getByRole("textbox", { name: field(2, a.goalLabel) }),
  ).toHaveValue("Find three prices for the service");
});

it("takes neither the system Back nor the shell's unsaved question while the form holds a draft, so Back on the phone does what the Back row does", async () => {
  const user = userEvent.setup();
  const set = vi.fn();
  const claimBack = vi.fn();
  render(
    <UnsavedGuardContext.Provider value={{ layer: "l1", set, claimBack }}>
      {rootTask(phone(aiTransport()))}
    </UnsavedGuardContext.Provider>,
  );
  await user.click(await screen.findByRole("button", { name: a.editPlan }));
  await changeGoal(user);
  expect(planDraft(taskA.id)).toBeDefined();
  expect(set).not.toHaveBeenCalledWith("l1", expect.anything(), true);
  expect(claimBack).not.toHaveBeenCalledWith(
    "l1",
    expect.anything(),
    expect.any(Function),
  );
});
