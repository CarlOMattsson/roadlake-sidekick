import { afterEach, describe, expect, it } from "vitest";
import {
  acknowledgeChange,
  comparisonFor,
  diffEmpty,
  keepPlanReview,
  planDiff,
  planReview,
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
import { taskA } from "@tests/helpers/work-app-fixtures";

// The owner's reading of an AI plan: a plan that waits for approval and comes back with other content than the owner
// read cannot be approved until the change has been seen, and what changed is told step by step. Pure state, no host.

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
const spec = aiPlanStep().ai_spec!;

/** Whether the plan can be approved in this review: nothing changed that the owner has not seen. */
const approvable = (review: PlanReview) => review.changedFrom === undefined;

afterEach(() => keepPlanReview(taskA.id, undefined));

describe("reviewAfter", () => {
  it("takes the first plan as read, and the same plan again changes nothing", () => {
    const first = reviewAfter({}, read, false);
    expect(first).toEqual({ seen: read });
    expect(reviewAfter(first, plan(), false)).toEqual({ seen: plan() });
  });

  it("holds the approval when a waiting plan comes back with a new step, until the change is seen, and keeps it listed", () => {
    const first = reviewAfter({}, read, false);
    const changed = reviewAfter(first, withNewStep, false);
    expect(approvable(changed)).toBe(false);
    expect(changed.changedFrom).toBe(read);
    const seen = acknowledgeChange(changed, withNewStep);
    expect(approvable(seen)).toBe(true);
    expect(seen.seen).toBe(withNewStep);
    // The change stays listed against the version first read, and a read of the same plan keeps it.
    expect(seen.opened).toBe(read);
    expect(reviewAfter(seen, withNewStep, false).opened).toBe(read);
    expect(comparisonFor(seen, withNewStep)).toEqual({
      from: read,
      unread: false,
      unknown: false,
    });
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

  it("compares a plan changed since its approval with the approved version, also after the change was seen", () => {
    const approved = plan({ state: "approved", approved_at: "2026-11-04" });
    const changed = plan({
      state: "changed_since_approval",
      approved_at: "2026-11-04",
      digest: NEW_DIGEST,
      task_cap_usd: 3,
    });
    const review = reviewAfter(
      reviewAfter({}, approved, false),
      changed,
      false,
    );
    expect(review.changedFrom).toBe(approved);
    expect(review.approved).toBe(approved);
    const seen = acknowledgeChange(review, changed);
    expect(comparisonFor(seen, changed)).toEqual({
      from: approved,
      unread: false,
      unknown: false,
    });
  });

  it("says the whole plan is to be read again when it changed since an approval this device never saw", () => {
    const changed = plan({
      state: "changed_since_approval",
      approved_at: "2026-11-04",
    });
    const review = reviewAfter({}, changed, false);
    expect(comparisonFor(review, changed)).toEqual({
      from: undefined,
      unread: false,
      unknown: true,
    });
  });

  it("the owner's own save or approval is what they read, and is never held", () => {
    const first = reviewAfter({}, read, false);
    expect(approvable(reviewAfter(first, withNewStep, true))).toBe(true);
  });
});

describe("the review store", () => {
  it("keeps the review for the session's storage, so a reload compares with what was read", () => {
    const review = reviewAfter({}, read, false);
    keepPlanReview(taskA.id, review);
    expect(
      sessionStorage.getItem(`sidekick.work.aiPlanReview:${taskA.id}`),
    ).not.toBeNull();
    expect(planReview(taskA.id)).toEqual(review);
    keepPlanReview(taskA.id, undefined);
    expect(planReview(taskA.id)).toEqual({});
    expect(
      sessionStorage.getItem(`sidekick.work.aiPlanReview:${taskA.id}`),
    ).toBeNull();
  });
});

describe("planDiff", () => {
  it("tells a new instruction and a new cost per attempt before and after, on the step, and the rest as unchanged", () => {
    const changed = aiPlanStep({
      ai_spec: {
        ...spec,
        goal: "Find five prices",
        budget: { ...spec.budget, max_usd: 0.75 },
      },
    });
    const diff = planDiff(
      read,
      plan({ digest: NEW_DIGEST, steps: [ownerPlanStep(), changed] }),
    );
    expect(diff.steps).toHaveLength(1);
    expect(diff.steps[0]).toMatchObject({
      number: 2,
      title: changed.step.title,
      kind: "changed",
      parts: ["goal", "budget"],
      before: { goal: spec.goal },
      after: { goal: "Find five prices" },
    });
    expect(diff.unchanged).toBe(1);
    expect(diff.description).toBe(false);
  });

  it("names a new step, a removed step, the sources and a new cap for the task", () => {
    const sources = aiPlanStep({
      ai_spec: { ...spec, capabilities: ["web_fetch"] },
    });
    const diff = planDiff(
      read,
      plan({
        digest: NEW_DIGEST,
        steps: [sources, newStep],
        task_cap_usd: 3,
      }),
    );
    expect(
      diff.steps.map((step) => [step.kind, step.number, step.parts]),
    ).toEqual([
      ["changed", 1, ["tools"]],
      ["added", 2, []],
      ["removed", 1, []],
    ]);
    expect(diff.cap).toEqual({ before: 2, after: 3 });
    expect(diff.unchanged).toBe(0);
  });

  it("names a step handed to Claude and a renamed step", () => {
    const handed = {
      ...ownerPlanStep(),
      step: {
        ...ownerPlanStep().step,
        performer: "ai" as const,
        title: "Ring Anna i dag",
      },
      ai_spec: spec,
    };
    const [step] = planDiff(
      read,
      plan({ digest: NEW_DIGEST, steps: [handed, aiPlanStep()] }),
    ).steps;
    expect(step).toMatchObject({
      performer: true,
      ai: true,
      renamedFrom: "Ring Anna",
      parts: [],
    });
  });

  it("a part the plan does not show is told as other terms", () => {
    const turns = aiPlanStep({
      ai_spec: { ...spec, budget: { ...spec.budget, max_turns: 20 } },
    });
    expect(
      planDiff(read, plan({ steps: [ownerPlanStep(), turns] })).steps[0]?.parts,
    ).toEqual(["other"]);
  });

  it("a digest change with nothing else to show is the Task's description, and the same plan is no change", () => {
    expect(planDiff(read, plan({ digest: NEW_DIGEST })).description).toBe(true);
    expect(diffEmpty(planDiff(read, plan()))).toBe(true);
  });
});

it("words the changed plan in Swedish and English", () => {
  expect(aiLabelsSv.changedSinceApproval).toBe(
    "Planen har ändrats sedan du godkände den",
  );
  expect(aiLabelsSv.changedUnknown).toBe(
    "Planen har ändrats. Granska hela planen igen.",
  );
  expect(aiLabelsSv.diff.othersSame).toBe("Övriga steg är oförändrade.");
  expect(aiLabelsEn.diff.before).toBe("Before");
  expect(aiLabelsSv.stepsNamed([1, 3])).toBe("Steg 1 och 3");
  expect(aiLabelsEn.stepsNamed([3])).toBe("Step 3");
});
