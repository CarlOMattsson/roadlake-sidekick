import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { UnsavedGuardContext } from "@/features/mcp-apps/unsaved-guard";
import { aiLabelsEn } from "@/features/work-app/ai/ai-labels";
import {
  draftStanding,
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
  aiPlanStep,
  aiTransport,
  noPlan,
  OWNER_STEP_ID,
  ownerPlanStep,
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
/** The line that names Steps updated since the draft was begun. */
const SINCE_STARTED = /since you started/;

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
    const rows = resumeRows(current, { base: planBase(current), rows: draft });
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
    const rows = resumeRows(done, { base: planBase(current), rows: draft });
    expect(rows.map((row) => [row.stepId, row.performer])).toEqual([
      [OWNER_STEP_ID, "owner"],
      [AI_STEP_ID, "ai"],
    ]);
  });

  it("takes a Step the draft left alone as the saved plan has it now", () => {
    const draft: PlanRow[] = [
      { ...current[0]!, performer: "ai", goal: "Ring och fråga" },
      current[1]!,
    ];
    const saved = rowsOf(
      plan({
        steps: [
          ownerPlanStep(),
          aiPlanStep({
            ai_spec: { ...aiPlanStep().ai_spec!, goal: "Find five prices" },
          }),
        ],
      }),
    );
    const rows = resumeRows(saved, { base: planBase(current), rows: draft });
    expect(rows.map((row) => [row.performer, row.goal])).toEqual([
      ["ai", "Ring och fråga"],
      ["ai", "Find five prices"],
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
  expect(within(form).queryByText(SINCE_STARTED)).toBeNull();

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
  expect(within(form).queryByText(SINCE_STARTED)).toBeNull();
});

it("names the Steps updated since the draft was begun and keeps the draft as it is", async () => {
  const user = userEvent.setup();
  const before = rowsOf(plan({ steps: plan().steps.slice(0, 1) }));
  keepPlanDraft(taskA.id, {
    base: planBase(before),
    rows: [{ ...before[0]!, performer: "ai", goal: "Ring och fråga" }],
  });
  render(rootTask(phone(aiTransport())));
  const notice = await screen.findByRole("group", { name: a.draftTag });
  const updated = a.draftOthers(a.stepsNamed([2]));
  expect(await within(notice).findByText(updated)).toBeInTheDocument();
  await user.click(within(notice).getByRole("button", { name: a.resumeDraft }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(within(form).getByText(updated)).toBeInTheDocument();
  // The Step the draft changed keeps the change; the Step added since stands as the server has it.
  expect(
    within(form).getByRole("textbox", { name: field(1, a.goalLabel) }),
  ).toHaveValue("Ring och fråga");
  expect(
    within(form).getByRole("textbox", { name: field(2, a.goalLabel) }),
  ).toHaveValue("Find three prices for the service");
});

it("takes up a draft without writing its old version over a Step it left alone that was changed since", async () => {
  const user = userEvent.setup();
  const begun = rowsOf(plan());
  keepPlanDraft(taskA.id, {
    base: planBase(begun),
    rows: [
      { ...begun[0]!, performer: "ai", goal: "Ring och fråga" },
      begun[1]!,
    ],
  });
  const saved = plan({
    steps: [
      ownerPlanStep(),
      aiPlanStep({
        ai_spec: { ...aiPlanStep().ai_spec!, goal: "Find five prices" },
      }),
    ],
  });
  render(
    rootTask(
      phone(
        aiTransport({ getAiPlan: vi.fn().mockResolvedValue({ plan: saved }) }),
      ),
    ),
  );
  const notice = await screen.findByRole("group", { name: a.draftTag });
  expect(
    await within(notice).findByText(a.draftOthers(a.stepsNamed([2]))),
  ).toBeInTheDocument();
  await user.click(within(notice).getByRole("button", { name: a.resumeDraft }));
  const form = await screen.findByRole("form", { name: a.writePlan });
  expect(
    within(form).getByRole("textbox", { name: field(1, a.goalLabel) }),
  ).toHaveValue("Ring och fråga");
  expect(
    within(form).getByRole("textbox", { name: field(2, a.goalLabel) }),
  ).toHaveValue("Find five prices");
});

it("when the same Step changed in the saved plan, keeps both versions: compares them, continues with the draft, or takes the saved one", async () => {
  const user = userEvent.setup();
  const begun = rowsOf(plan());
  keepPlanDraft(taskA.id, {
    base: planBase(begun),
    rows: [begun[0]!, { ...begun[1]!, goal: "Find two prices" }],
  });
  const saved = plan({
    steps: [
      ownerPlanStep(),
      aiPlanStep({
        ai_spec: { ...aiPlanStep().ai_spec!, goal: "Find five prices" },
      }),
    ],
  });
  render(
    rootTask(
      phone(
        aiTransport({ getAiPlan: vi.fn().mockResolvedValue({ plan: saved }) }),
      ),
    ),
  );
  const notice = await screen.findByRole("group", {
    name: a.draftConflictTitle,
  });
  expect(within(notice).getByText(a.draftConflictText)).toBeInTheDocument();
  const compare = within(notice).getByRole("button", {
    name: a.compareVersions,
  });
  await user.click(compare);
  expect(compare).toHaveAttribute("aria-expanded", "true");
  expect(within(notice).getByText("Find two prices")).toBeInTheDocument();
  expect(within(notice).getByText("Find five prices")).toBeInTheDocument();
  // Comparing loses nothing: the draft is still kept.
  expect(planDraft(taskA.id)?.rows[1]?.goal).toBe("Find two prices");

  await user.click(
    within(notice).getByRole("button", { name: a.continueMine }),
  );
  const form = await screen.findByRole("form", { name: a.writePlan });
  const goal = within(form).getByRole("textbox", {
    name: field(2, a.goalLabel),
  });
  expect(goal).toHaveValue("Find two prices");
  expect(within(form).getByText(a.draftOverwrites)).toBeInTheDocument();
  await user.click(within(form).getByRole("button", { name: a.useSaved }));
  expect(goal).toHaveValue("Find five prices");
  expect(within(form).queryByText(a.draftOverwrites)).toBeNull();
});

describe("draftStanding", () => {
  const begun = rowsOf(plan());
  const base = planBase(begun);
  const withGoal = (goal: string) =>
    rowsOf(
      plan({
        steps: [
          ownerPlanStep(),
          aiPlanStep({ ai_spec: { ...aiPlanStep().ai_spec!, goal } }),
        ],
      }),
    );

  it("is the same when nothing the draft began on moved", () => {
    const draft = { base, rows: [begun[0]!, { ...begun[1]!, goal: "Två" }] };
    expect(draftStanding(draft, begun)).toEqual({ kind: "same" });
  });

  it("names a Step the draft left alone that was updated", () => {
    const draft = {
      base,
      rows: [
        { ...begun[0]!, performer: "ai" as const, goal: "Ring" },
        begun[1]!,
      ],
    };
    expect(draftStanding(draft, withGoal("Find five prices"))).toEqual({
      kind: "others",
      updated: [{ stepId: AI_STEP_ID, number: 2, title: "Sök fram priser" }],
    });
  });

  it("is a conflict when the draft and the saved plan changed the same Step differently, or the Step is gone", () => {
    const draft = { base, rows: [begun[0]!, { ...begun[1]!, goal: "Två" }] };
    expect(draftStanding(draft, withGoal("Fem"))).toEqual({
      kind: "conflict",
      conflicts: [
        {
          stepId: AI_STEP_ID,
          number: 2,
          title: "Sök fram priser",
          mine: { performer: "ai", goal: "Två" },
          saved: { performer: "ai", goal: "Fem" },
        },
      ],
      updated: [],
    });
    const gone = draftStanding(draft, [begun[0]!]);
    expect(gone.kind === "conflict" && gone.conflicts[0]?.saved).toBe(
      undefined,
    );
  });

  it("is no conflict when the saved plan made the same change as the draft", () => {
    const draft = { base, rows: [begun[0]!, { ...begun[1]!, goal: "Fem" }] };
    expect(draftStanding(draft, withGoal("Fem")).kind).toBe("others");
  });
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
