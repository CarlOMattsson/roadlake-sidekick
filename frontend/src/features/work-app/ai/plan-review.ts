import type { WorkAiPlan, WorkAiPlanStep } from "../transport/transport";
import { needsApproval } from "./ai-labels";

/**
 * What changed in a Task's AI plan between the version the owner read and the one now shown, in the parts the plan's
 * digest covers (the Task's title and description, and each Step's title, performer, instruction, spec and Actions)
 * plus the Task's cost limit. `description` stands for a digest change none of the other parts explains: the plan
 * record carries no description, so that is what is left.
 */
export type PlanChange =
  | { kind: "task"; title: string }
  | { kind: "description" }
  | { kind: "added"; title: string; ai: boolean }
  | { kind: "removed"; title: string }
  | { kind: "renamed"; from: string; to: string }
  | { kind: "performer"; title: string; ai: boolean }
  | { kind: "instruction"; title: string }
  | { kind: "terms"; title: string }
  | { kind: "actions"; title: string }
  | { kind: "cap"; usd: number };

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The changes of one Step present in both versions, in the order the owner reads a Step. */
function stepChanges(
  before: WorkAiPlanStep,
  after: WorkAiPlanStep,
): PlanChange[] {
  const title = after.step.title;
  const changes: PlanChange[] = [];
  if (before.step.title !== title)
    changes.push({ kind: "renamed", from: before.step.title, to: title });
  if (before.step.performer !== after.step.performer)
    changes.push({
      kind: "performer",
      title,
      ai: after.step.performer === "ai",
    });
  const goalBefore = before.ai_spec?.goal ?? "";
  const goalAfter = after.ai_spec?.goal ?? "";
  if (
    goalBefore !== goalAfter ||
    (before.step.instruction ?? "") !== (after.step.instruction ?? "")
  )
    changes.push({ kind: "instruction", title });
  else if (
    !same(
      before.ai_spec ? { ...before.ai_spec, goal: "" } : null,
      after.ai_spec ? { ...after.ai_spec, goal: "" } : null,
    )
  )
    changes.push({ kind: "terms", title });
  if (!same(before.action_titles, after.action_titles))
    changes.push({ kind: "actions", title });
  return changes;
}

/** The changes from `before` to `after`, empty when the two are the same plan for the owner. */
export function planChanges(
  before: WorkAiPlan,
  after: WorkAiPlan,
): PlanChange[] {
  const changes: PlanChange[] = [];
  if (before.task_title !== after.task_title)
    changes.push({ kind: "task", title: after.task_title });
  const earlier = new Map(before.steps.map((entry) => [entry.step.id, entry]));
  const later = new Set(after.steps.map((entry) => entry.step.id));
  for (const entry of after.steps) {
    const was = earlier.get(entry.step.id);
    if (!was)
      changes.push({
        kind: "added",
        title: entry.step.title,
        ai: entry.step.performer === "ai",
      });
    else changes.push(...stepChanges(was, entry));
  }
  for (const entry of before.steps)
    if (!later.has(entry.step.id))
      changes.push({ kind: "removed", title: entry.step.title });
  if (before.task_cap_usd !== after.task_cap_usd)
    changes.push({ kind: "cap", usd: after.task_cap_usd });
  if (changes.length === 0 && before.digest !== after.digest)
    changes.push({ kind: "description" });
  return changes;
}

/**
 * The owner's reading of the plan: `seen`, the version the owner last had in front of them, and `changedFrom`, set
 * when a version that waits for approval arrived with other content than `seen`. While `changedFrom` is set the plan
 * cannot be approved until the owner has looked at the change (`acknowledgeChange`).
 */
export type PlanReview = { seen?: WorkAiPlan; changedFrom?: WorkAiPlan };

/**
 * The review after a plan arrives. `own` is a plan the owner made themselves (their saved form, their approval): it is
 * what they read. A plan that needs no approval resets the review. A plan read with other content than the one the
 * owner read keeps the earliest unread version as `changedFrom`, so every change since is shown; one that is back to
 * that version needs nothing more.
 */
export function reviewAfter(
  review: PlanReview,
  incoming: WorkAiPlan,
  own: boolean,
): PlanReview {
  if (own || !needsApproval(incoming)) return { seen: incoming };
  // A Task with no plan yet (state "none") has nothing the owner could have read.
  const read = review.seen?.state === "none" ? undefined : review.seen;
  const base = review.changedFrom ?? read;
  if (!base) return { seen: incoming };
  const changed =
    base.digest !== incoming.digest ||
    base.task_cap_usd !== incoming.task_cap_usd;
  return changed
    ? { seen: review.seen, changedFrom: base }
    : { seen: incoming };
}

/** The owner has looked at the change: the plan now shown is the one they read, and it can be approved. */
export function acknowledgeChange(current: WorkAiPlan): PlanReview {
  return { seen: current };
}
