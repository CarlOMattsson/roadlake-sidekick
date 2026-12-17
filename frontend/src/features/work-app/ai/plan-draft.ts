import { useSyncExternalStore } from "react";
import type { WorkAiPlan, WorkAiPlanItem } from "../transport/transport";

export type Performer = "owner" | "ai";

/** One Step of the plan form: a Step the Task already has (by id) or a new one the owner is adding. */
export type PlanRow = {
  key: number;
  stepId?: string;
  title: string;
  /** A Step the Task has already completed: listed in its place, its performer kept and not offered. */
  done?: boolean;
  performer: Performer;
  goal: string;
  /** The instruction an existing AI Step already has; only its goal is edited here, the rest is sent back as it is. */
  spec?: NonNullable<WorkAiPlan["steps"][number]["ai_spec"]>;
};

/**
 * The form's Steps: every Step the Task has, in its order (the plan lists them all, state "none" included), each for
 * the owner unless the plan says Claude. A Task without Steps starts with one new Step for Claude to write; a new plan
 * Step is for Claude too, the reason to add one here.
 */
export function rowsOf(plan: WorkAiPlan | undefined): PlanRow[] {
  const rows = (plan?.steps ?? []).map((entry, index): PlanRow => ({
    key: index,
    stepId: entry.step.id,
    title: entry.step.title,
    done: entry.step.status === "completed",
    performer: entry.step.performer === "ai" ? "ai" : "owner",
    goal: entry.ai_spec?.goal ?? "",
    ...(entry.ai_spec ? { spec: entry.ai_spec } : {}),
  }));
  return rows.length > 0
    ? rows
    : [{ key: 0, title: "", performer: "ai", goal: "" }];
}

/** What set_ai_plan takes for the form: the Steps in order, each for the owner or for Claude with its instruction. */
export function itemsOf(rows: readonly PlanRow[]): WorkAiPlanItem[] {
  return rows.map((row): WorkAiPlanItem => {
    const aiSpec =
      row.performer === "ai"
        ? { ...(row.spec ?? {}), goal: row.goal.trim() }
        : null;
    return row.stepId
      ? { step_id: row.stepId, performer: row.performer, ai_spec: aiSpec }
      : {
          title: row.title.trim(),
          performer: row.performer,
          ai_spec: aiSpec,
        };
  });
}

/**
 * A plan the owner began writing and left without saving or discarding it: the form's Steps as they were, and `base`,
 * the plan the form started from (its items as one string), so a plan that changed meanwhile can be told apart.
 */
export type PlanDraft = { rows: PlanRow[]; base: string };

/** The plan a form starts from, as the string a draft keeps in `base`. */
export const planBase = (rows: readonly PlanRow[]): string =>
  JSON.stringify(itemsOf(rows));

/**
 * The draft taken up on the plan as it is now: each of the Task's Steps keeps who does it and its instruction from the
 * draft (a completed Step stays as it is), a Step the Task no longer has is left out, and the draft's new Steps follow
 * at the end.
 */
export function resumeRows(
  current: readonly PlanRow[],
  draft: readonly PlanRow[],
): PlanRow[] {
  const edits = new Map(
    draft.flatMap((row) => (row.stepId ? [[row.stepId, row] as const] : [])),
  );
  const kept = current
    .filter((row) => row.stepId)
    .map((row) => {
      const edit = row.stepId ? edits.get(row.stepId) : undefined;
      return edit && !row.done
        ? { ...row, performer: edit.performer, goal: edit.goal }
        : row;
    });
  const rows = [...kept, ...draft.filter((row) => !row.stepId)];
  return (rows.length > 0 ? rows : current).map((row, key) => ({
    ...row,
    key,
  }));
}

/*
 * The drafts, by Task id. They live in the document for the session, so a form left by a room change, a Back or a new
 * view is there to take up again, and in the frame's session storage where the host allows it, so a reload of the
 * frame (the phone's app brought back) keeps them too. Never sent to the server.
 */
const STORAGE_KEY = "sidekick.work.aiPlanDraft:";
const drafts = new Map<string, PlanDraft | null>();
const listeners = new Set<() => void>();

function isRow(value: unknown): value is PlanRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.key === "number" &&
    typeof row.title === "string" &&
    typeof row.goal === "string" &&
    (row.performer === "owner" || row.performer === "ai") &&
    (row.stepId === undefined || typeof row.stepId === "string")
  );
}

function stored(taskId: string): PlanDraft | undefined {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY + taskId);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<PlanDraft>;
    return typeof value.base === "string" &&
      Array.isArray(value.rows) &&
      value.rows.every(isRow)
      ? { rows: value.rows, base: value.base }
      : undefined;
  } catch {
    return undefined;
  }
}

/** The Task's draft, when the owner left one. */
export function planDraft(taskId: string | undefined): PlanDraft | undefined {
  if (!taskId) return undefined;
  if (!drafts.has(taskId)) drafts.set(taskId, stored(taskId) ?? null);
  return drafts.get(taskId) ?? undefined;
}

/** Keeps the Task's draft, or drops it (`undefined`: saved or discarded). */
export function keepPlanDraft(taskId: string, draft: PlanDraft | undefined) {
  const before = planDraft(taskId);
  if (JSON.stringify(before) === JSON.stringify(draft)) return;
  drafts.set(taskId, draft ?? null);
  try {
    if (draft)
      sessionStorage.setItem(STORAGE_KEY + taskId, JSON.stringify(draft));
    else sessionStorage.removeItem(STORAGE_KEY + taskId);
  } catch {
    // A frame without storage keeps the draft in the document only.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The Task's draft, followed as it is kept or dropped. */
export function usePlanDraft(taskId: string | undefined) {
  return useSyncExternalStore(subscribe, () => planDraft(taskId));
}
