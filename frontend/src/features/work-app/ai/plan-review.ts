import type { WorkAiPlan, WorkAiPlanStep } from "../transport/transport";
import { needsApproval } from "./ai-labels";
import { taskSessionStore } from "./task-session-store";

export type AiSpec = NonNullable<WorkAiPlanStep["ai_spec"]>;

/**
 * The parts of a Claude Step's instruction the owner reads, in the order the plan shows them; `other` is a change in
 * what the plan does not show (turns, context, effects, privacy, runner).
 */
export type SpecPart =
  "goal" | "doneWhen" | "tools" | "output" | "asks" | "budget" | "other";

/** One Step that differs between two versions of a plan. */
export type StepDiff = {
  id: string;
  /** The Step's place in the plan as it now is; for a removed Step, the place it had. */
  number: number;
  title: string;
  kind: "added" | "removed" | "changed";
  /** Claude does the Step: as it now is, or, for a removed Step, as it was. */
  ai: boolean;
  /** The title it had, when it was renamed. */
  renamedFrom?: string;
  /** Who does the Step changed. */
  performer?: true;
  /** The Step's own note, before and after, when it changed. */
  note?: { before: string; after: string };
  /** The instruction's parts that changed while Claude did the Step in both versions. */
  parts: SpecPart[];
  before: AiSpec | null;
  after: AiSpec | null;
  actions?: { before: string[]; after: string[] };
};

/**
 * What differs between the version the owner read or approved and the one now shown, in the parts the plan's digest
 * covers (the Task's title and description, and each Step's title, performer, instruction and Actions) plus the Task's
 * cost limit. `description` is a digest change nothing else explains: the plan record carries no description, so that
 * is what is left. `unchanged` counts the Steps in both versions with nothing changed.
 */
export type PlanDiff = {
  task?: { before: string; after: string };
  steps: StepDiff[];
  unchanged: number;
  cap?: { before: number; after: number };
  description: boolean;
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

const SHOWN_PARTS = [
  ["goal", (spec: AiSpec) => spec.goal],
  ["doneWhen", (spec: AiSpec) => spec.done_when],
  ["tools", (spec: AiSpec) => spec.capabilities],
  ["output", (spec: AiSpec) => spec.output],
  ["asks", (spec: AiSpec) => spec.stop_and_ask],
  ["budget", (spec: AiSpec) => spec.budget.max_usd],
] as const;

/** The parts of the instruction that differ, in reading order. */
function specParts(before: AiSpec, after: AiSpec): SpecPart[] {
  const parts: SpecPart[] = SHOWN_PARTS.filter(
    ([, read]) => !same(read(before), read(after)),
  ).map(([part]) => part);
  const rest = (spec: AiSpec) => ({
    ...spec,
    goal: "",
    done_when: [],
    capabilities: [],
    output: null,
    stop_and_ask: [],
    budget: { ...spec.budget, max_usd: 0 },
  });
  if (!same(rest(before), rest(after))) parts.push("other");
  return parts;
}

/** One Step present in both versions, or undefined when nothing of it changed. */
function stepDiff(
  before: WorkAiPlanStep,
  after: WorkAiPlanStep,
  number: number,
): StepDiff | undefined {
  const ai = after.step.performer === "ai";
  const diff: StepDiff = {
    id: after.step.id,
    number,
    title: after.step.title,
    kind: "changed",
    ai,
    parts:
      before.ai_spec && after.ai_spec
        ? specParts(before.ai_spec, after.ai_spec)
        : [],
    before: before.ai_spec,
    after: after.ai_spec,
  };
  if (before.step.title !== after.step.title)
    diff.renamedFrom = before.step.title;
  if (before.step.performer !== after.step.performer) diff.performer = true;
  const noteBefore = before.step.instruction ?? "";
  const noteAfter = after.step.instruction ?? "";
  if (noteBefore !== noteAfter)
    diff.note = { before: noteBefore, after: noteAfter };
  if (!same(before.action_titles, after.action_titles))
    diff.actions = { before: before.action_titles, after: after.action_titles };
  const changed =
    diff.renamedFrom !== undefined ||
    diff.performer ||
    diff.note ||
    diff.actions ||
    diff.parts.length > 0;
  return changed ? diff : undefined;
}

/** What differs from `before` to `after`; empty (`diffEmpty`) when the two are the same plan for the owner. */
export function planDiff(before: WorkAiPlan, after: WorkAiPlan): PlanDiff {
  const diff: PlanDiff = { steps: [], unchanged: 0, description: false };
  if (before.task_title !== after.task_title)
    diff.task = { before: before.task_title, after: after.task_title };
  const earlier = new Map(before.steps.map((entry) => [entry.step.id, entry]));
  const later = new Set(after.steps.map((entry) => entry.step.id));
  after.steps.forEach((entry, index) => {
    const was = earlier.get(entry.step.id);
    if (!was) {
      diff.steps.push({
        id: entry.step.id,
        number: index + 1,
        title: entry.step.title,
        kind: "added",
        ai: entry.step.performer === "ai",
        parts: [],
        before: null,
        after: entry.ai_spec,
      });
      return;
    }
    const changed = stepDiff(was, entry, index + 1);
    if (changed) diff.steps.push(changed);
    else diff.unchanged += 1;
  });
  before.steps.forEach((entry, index) => {
    if (!later.has(entry.step.id))
      diff.steps.push({
        id: entry.step.id,
        number: index + 1,
        title: entry.step.title,
        kind: "removed",
        ai: entry.step.performer === "ai",
        parts: [],
        before: entry.ai_spec,
        after: null,
      });
  });
  if (before.task_cap_usd !== after.task_cap_usd)
    diff.cap = { before: before.task_cap_usd, after: after.task_cap_usd };
  if (diffEmpty(diff) && before.digest !== after.digest)
    diff.description = true;
  return diff;
}

export const diffEmpty = (diff: PlanDiff) =>
  !diff.task && !diff.cap && !diff.description && diff.steps.length === 0;

/**
 * The owner's reading of the plan.
 * - `seen`: the version the owner last had in front of them.
 * - `changedFrom`: set when a version that waits for approval arrived with other content than `seen`; while it is set
 *   the plan cannot be approved until the owner has looked at the change (`acknowledgeChange`).
 * - `opened`: the version a change the owner looked at was measured from, so the change stays listed until the plan
 *   is approved or written again.
 * - `approved`: the last approved version the owner had in front of them, so a plan changed since its approval is
 *   compared with what was approved.
 */
export type PlanReview = {
  seen?: WorkAiPlan;
  changedFrom?: WorkAiPlan;
  opened?: WorkAiPlan;
  approved?: WorkAiPlan;
};

/** The approved version kept for `incoming`: its own approval, or the one it changed from. */
function approvedFor(
  review: PlanReview,
  incoming: WorkAiPlan,
): WorkAiPlan | undefined {
  if (incoming.state === "approved") return incoming;
  const kept = review.approved;
  return kept &&
    incoming.state === "changed_since_approval" &&
    kept.approved_at === incoming.approved_at
    ? kept
    : undefined;
}

const changedContent = (a: WorkAiPlan, b: WorkAiPlan) =>
  a.digest !== b.digest || a.task_cap_usd !== b.task_cap_usd;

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
  const approved = approvedFor(review, incoming);
  const keep = (next: PlanReview): PlanReview =>
    approved ? { ...next, approved } : next;
  if (own || !needsApproval(incoming)) return keep({ seen: incoming });
  // A Task with no plan yet (state "none") has nothing the owner could have read.
  const read = review.seen?.state === "none" ? undefined : review.seen;
  const base = review.changedFrom ?? read;
  const opened =
    review.opened && changedContent(review.opened, incoming)
      ? { opened: review.opened }
      : {};
  if (!base) return keep({ seen: incoming });
  return changedContent(base, incoming)
    ? keep({ seen: review.seen, changedFrom: base, ...opened })
    : keep({ seen: incoming, ...opened });
}

/** The owner has looked at the change: the plan now shown is the one they read, and it can be approved. */
export function acknowledgeChange(
  review: PlanReview,
  current: WorkAiPlan,
): PlanReview {
  // The earliest version still differing: every change since the owner first read the plan stays listed.
  const from = review.opened ?? review.changedFrom;
  return {
    seen: current,
    ...(from ? { opened: from } : {}),
    ...(review.approved ? { approved: review.approved } : {}),
  };
}

/**
 * The version the plan on screen is compared with, and whether the owner has yet to look at the change: an unread
 * change first, then, for a plan changed since its approval, the approved version, then a change already opened.
 * `unknown` is a plan changed since its approval with no approved version kept to compare with.
 */
export function comparisonFor(
  review: PlanReview,
  plan: WorkAiPlan,
): { from?: WorkAiPlan; unread: boolean; unknown: boolean } {
  if (review.changedFrom)
    return { from: review.changedFrom, unread: true, unknown: false };
  const sinceApproval = plan.state === "changed_since_approval";
  const from =
    (sinceApproval ? approvedFor(review, plan) : undefined) ?? review.opened;
  return { from, unread: false, unknown: sinceApproval && !from };
}

function isPlan(value: unknown): value is WorkAiPlan {
  const plan = value as Partial<WorkAiPlan> | null;
  return (
    typeof plan?.task_id === "string" &&
    typeof plan.digest === "string" &&
    typeof plan.state === "string" &&
    typeof plan.task_cap_usd === "number" &&
    Array.isArray(plan.steps) &&
    plan.steps.every((entry) => {
      const step = (entry as Partial<WorkAiPlanStep> | null)?.step;
      return (
        typeof step?.id === "string" &&
        typeof step.title === "string" &&
        Array.isArray(entry.action_titles)
      );
    })
  );
}

/**
 * Each Task's review, kept for the session (task-session-store.ts), so a plan changed while the owner was in another
 * room, in another view or away from the app is still compared with what they read and approved when they come back.
 */
const reviews = taskSessionStore<PlanReview>(
  "sidekick.work.aiPlanReview:",
  "plan-reviews",
  (value) => {
    if (typeof value !== "object" || value === null) return undefined;
    const kept: PlanReview = {};
    for (const key of ["seen", "changedFrom", "opened", "approved"] as const) {
      const plan = (value as Record<string, unknown>)[key];
      if (plan === undefined) continue;
      if (!isPlan(plan)) return undefined;
      kept[key] = plan;
    }
    return kept;
  },
);

/** The Task's review, when the owner has read its plan this session. */
export const planReview = (taskId: string | undefined): PlanReview =>
  reviews.get(taskId) ?? {};

/** Keeps the Task's review, or forgets it (`undefined`). */
export function keepPlanReview(taskId: string, review: PlanReview | undefined) {
  reviews.set(
    taskId,
    review && Object.keys(review).length > 0 ? review : undefined,
  );
}
