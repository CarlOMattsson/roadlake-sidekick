import { describe, expect, it } from "vitest";
import {
  acknowledgeChange,
  planChanges,
  reviewAfter,
  type PlanReview,
} from "@/features/work-app/ai/plan-review";
import { aiLabelsEn, aiLabelsSv } from "@/features/work-app/ai/ai-labels";
import {
  NEW_DIGEST,
  aiPlanStep,
  ownerPlanStep,
  plan,
  stepRecord,
} from "@tests/helpers/ai-plan-fixtures";

// The owner's reading of an AI plan: a plan that waits for approval and comes back with other content than the owner
// read cannot be approved until the change has been opened. Pure state, no host.

const read = plan();
const newStep = aiPlanStep({
  step: {
    ...stepRecord({
      id: "019f0000-0000-7000-8000-0000000000ba",
      title: "Skriv ett utkast till Anna",
      status: "todo",
      due_at: null,
      version: 1,
      performer: "ai",
      ai_status: null,
    }),
  },
});
const withNewStep = plan({
  digest: NEW_DIGEST,
  steps: [...read.steps, newStep],
});

/** Whether the plan can be approved in this review: nothing changed that the owner has not opened. */
const approvable = (review: PlanReview) => review.changedFrom === undefined;

describe("reviewAfter", () => {
  it("takes the first plan as read, and the same plan again changes nothing", () => {
    const first = reviewAfter({}, read, false);
    expect(first).toEqual({ seen: read });
    expect(reviewAfter(first, plan(), false)).toEqual({ seen: plan() });
  });

  it("holds the approval when a waiting plan comes back with a new step, until the change is opened", () => {
    const first = reviewAfter({}, read, false);
    const changed = reviewAfter(first, withNewStep, false);
    expect(approvable(changed)).toBe(false);
    expect(changed.changedFrom).toBe(read);
    // Opening the change makes the plan as it now is the one read.
    const opened = acknowledgeChange(withNewStep);
    expect(approvable(opened)).toBe(true);
    expect(opened.seen).toBe(withNewStep);
  });

  it("a changed cost limit holds the approval too, though the digest is the same", () => {
    const first = reviewAfter({}, read, false);
    expect(
      approvable(reviewAfter(first, plan({ task_cap_usd: 5 }), false)),
    ).toBe(false);
  });

  it("keeps the earliest unread version through further changes, and lets go when the plan is back to it", () => {
    let review = reviewAfter({}, read, false);
    review = reviewAfter(review, withNewStep, false);
    review = reviewAfter(
      review,
      plan({ digest: "third", steps: [ownerPlanStep()] }),
      false,
    );
    expect(review.changedFrom).toBe(read);
    review = reviewAfter(review, plan(), false);
    expect(approvable(review)).toBe(true);
  });

  it("a plan approved since the owner read it, and then changed, is held against the approved one", () => {
    const approved = plan({ state: "approved", approved_at: "2026-11-04" });
    const review = reviewAfter(
      reviewAfter({}, approved, false),
      plan({ state: "changed_since_approval", digest: NEW_DIGEST }),
      false,
    );
    expect(review.changedFrom).toBe(approved);
  });

  it("the owner's own save or approval is what they read, and is never held", () => {
    const first = reviewAfter({}, read, false);
    expect(approvable(reviewAfter(first, withNewStep, true))).toBe(true);
  });
});

describe("planChanges", () => {
  it("names a new step, a removed step, a new instruction and a new cost limit", () => {
    const instruction = aiPlanStep({
      ai_spec: { ...aiPlanStep().ai_spec!, goal: "Find five prices" },
    });
    expect(
      planChanges(
        read,
        plan({
          digest: NEW_DIGEST,
          steps: [instruction, newStep],
          task_cap_usd: 3,
        }),
      ),
    ).toEqual([
      { kind: "instruction", title: instruction.step.title },
      { kind: "added", title: newStep.step.title, ai: true },
      { kind: "removed", title: ownerPlanStep().step.title },
      { kind: "cap", usd: 3 },
    ]);
  });

  it("names changed terms when the instruction is the same, and a step handed to Claude", () => {
    const terms = aiPlanStep({
      ai_spec: { ...aiPlanStep().ai_spec!, capabilities: ["web_fetch"] },
    });
    const handed = {
      ...ownerPlanStep(),
      step: { ...ownerPlanStep().step, performer: "ai" as const },
    };
    expect(
      planChanges(read, plan({ digest: NEW_DIGEST, steps: [handed, terms] })),
    ).toEqual([
      { kind: "performer", title: handed.step.title, ai: true },
      { kind: "terms", title: terms.step.title },
    ]);
  });

  it("a digest change with nothing else to show is the Task's description", () => {
    expect(planChanges(read, plan({ digest: NEW_DIGEST }))).toEqual([
      { kind: "description" },
    ]);
  });
});

it("words the changed plan in Swedish and English", () => {
  expect(aiLabelsSv.planChangedTitle).toBe("Innehållet har ändrats");
  expect(aiLabelsSv.showChange).toBe("Visa ändringen");
  expect(aiLabelsEn.showChange).toBe("Show the change");
  expect(aiLabelsSv.planChange.added("Skriv utkast", true)).toBe(
    "Nytt steg för Claude: ”Skriv utkast”",
  );
});
