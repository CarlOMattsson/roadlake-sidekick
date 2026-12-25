import { useSyncExternalStore } from "react";
import type { WorkAiPlan, WorkAiPlanItem } from "../transport/transport";
import { taskSessionStore } from "./task-session-store";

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
 * the plan the form started from (its items as one string), so a plan that changed meanwhile can be told apart. A draft
 * taken up again keeps the `base` it began on until it is saved or discarded.
 */
export type PlanDraft = { rows: PlanRow[]; base: string };

/** The plan a form starts from, as the string a draft keeps in `base`. */
export const planBase = (rows: readonly PlanRow[]): string =>
  JSON.stringify(itemsOf(rows));

/**
 * The Steps a draft changed (by id) against the plan it began on: who does them or their instruction differs. When
 * that plan cannot be read back, every Step of the draft counts as changed, so nothing the owner wrote is lost.
 */
function editedSteps(draft: PlanDraft): Map<string, PlanRow> {
  const began = baseItems(draft.base);
  const start = new Map(
    (began ?? []).flatMap((item) =>
      typeof item.step_id === "string" ? [[item.step_id, item] as const] : [],
    ),
  );
  return new Map(
    draft.rows.flatMap((row) => {
      if (!row.stepId) return [];
      const was = start.get(row.stepId);
      const edited =
        !began || !was || !sameIntent(rowIntent(row), intentOf(was));
      return edited ? [[row.stepId, row] as const] : [];
    }),
  );
}

/**
 * The draft taken up on the plan as it is now: a Step the draft changed keeps who does it and its instruction from the
 * draft (a completed Step stays as it is); every other Step is as the saved plan has it now, so a change saved since
 * to a Step the owner left alone is kept. A Step the Task no longer has is left out, and the draft's new Steps follow
 * at the end.
 */
export function resumeRows(
  current: readonly PlanRow[],
  draft: PlanDraft,
): PlanRow[] {
  const edits = editedSteps(draft);
  const kept = current
    .filter((row) => row.stepId)
    .map((row) => {
      const edit = row.stepId ? edits.get(row.stepId) : undefined;
      return edit && !row.done
        ? { ...row, performer: edit.performer, goal: edit.goal }
        : row;
    });
  const rows = [...kept, ...draft.rows.filter((row) => !row.stepId)];
  return (rows.length > 0 ? rows : current).map((row, key) => ({
    ...row,
    key,
  }));
}

/**
 * A Step named against a draft: by its place and title in the plan as it now is, or, for a Step no longer in the plan,
 * by its place and title in the draft.
 */
export type DraftStep = { stepId: string; number: number; title: string };

/** Who does a Step and, for Claude, the instruction: what the form edits. */
export type StepIntent = { performer: Performer; goal: string };

/**
 * A Step the draft changed that the saved plan changed too, in another way: what the draft holds and what is saved now
 * (`saved` is undefined when the Step is no longer in the plan).
 */
export type DraftConflict = DraftStep & {
  mine: StepIntent;
  saved?: StepIntent;
};

/**
 * How a draft stands against the plan as it now is: `same` when nothing the draft began on has moved; `others` when
 * only Steps the draft left alone were updated or added (the draft is taken up as it is, and those Steps are named);
 * `conflict` when a Step the draft changed was changed in the saved plan too, or removed from it. `conflicts` is empty
 * when the plan the draft began on cannot be read back.
 */
export type DraftStanding =
  | { kind: "same" }
  | { kind: "others"; updated: DraftStep[] }
  | { kind: "conflict"; conflicts: DraftConflict[]; updated: DraftStep[] };

type BaseItem = { step_id?: unknown; performer?: unknown; ai_spec?: unknown };

function baseItems(base: string): BaseItem[] | undefined {
  try {
    const items: unknown = JSON.parse(base);
    return Array.isArray(items) &&
      items.every((item) => typeof item === "object" && item !== null)
      ? (items as BaseItem[])
      : undefined;
  } catch {
    return undefined;
  }
}

function intentOf(item: BaseItem): StepIntent {
  if (item.performer !== "ai") return { performer: "owner", goal: "" };
  const goal = (item.ai_spec as { goal?: unknown } | null | undefined)?.goal;
  return { performer: "ai", goal: typeof goal === "string" ? goal.trim() : "" };
}

/** Who does the form's Step and, for Claude, its instruction as it would be saved. */
export const rowIntent = (row: PlanRow): StepIntent =>
  intentOf(itemsOf([row])[0] as BaseItem);

export const sameIntent = (a: StepIntent, b: StepIntent) =>
  a.performer === b.performer && a.goal === b.goal;

/** The draft against `current`, the form's Steps from the plan as it now is (`rowsOf`). */
export function draftStanding(
  draft: PlanDraft,
  current: readonly PlanRow[],
): DraftStanding {
  const began = baseItems(draft.base);
  if (!began) return { kind: "conflict", conflicts: [], updated: [] };
  const start = new Map(
    began.flatMap((item) =>
      typeof item.step_id === "string" ? [[item.step_id, item] as const] : [],
    ),
  );
  const items = itemsOf(current) as BaseItem[];
  const now = new Map(
    current.flatMap((row, index) =>
      row.stepId
        ? [[row.stepId, { item: items[index]!, row, number: index + 1 }]]
        : [],
    ),
  );
  const conflicts: DraftConflict[] = [];
  const updated: DraftStep[] = [];
  draft.rows.forEach((row, index) => {
    const was = row.stepId ? start.get(row.stepId) : undefined;
    if (!row.stepId || !was) return;
    const mine = rowIntent(row);
    const edited = !sameIntent(mine, intentOf(was));
    const saved = now.get(row.stepId);
    if (!saved) {
      if (edited)
        conflicts.push({
          stepId: row.stepId,
          number: index + 1,
          title: row.title,
          mine,
        });
      return;
    }
    const step = {
      stepId: row.stepId,
      number: saved.number,
      title: saved.row.title,
    };
    const savedIntent = intentOf(saved.item);
    if (
      edited &&
      !sameIntent(savedIntent, intentOf(was)) &&
      !sameIntent(savedIntent, mine)
    )
      conflicts.push({ ...step, mine, saved: savedIntent });
    else if (JSON.stringify(saved.item) !== JSON.stringify(was))
      updated.push(step);
  });
  // Steps the plan has gained since the draft was begun.
  for (const [stepId, { row, number }] of now)
    if (!start.has(stepId)) updated.push({ stepId, number, title: row.title });
  updated.sort((x, y) => x.number - y.number);
  if (conflicts.length > 0) return { kind: "conflict", conflicts, updated };
  return updated.length > 0 ? { kind: "others", updated } : { kind: "same" };
}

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

/** The drafts, by Task id, kept for the session (task-session-store.ts). Never sent to the server. */
const drafts = taskSessionStore<PlanDraft>(
  "sidekick.work.aiPlanDraft:",
  "plan-drafts",
  (value) => {
    const draft = value as Partial<PlanDraft> | null;
    return typeof draft?.base === "string" &&
      Array.isArray(draft.rows) &&
      draft.rows.every(isRow)
      ? { rows: draft.rows, base: draft.base }
      : undefined;
  },
);

/** The Task's draft, when the owner left one. */
export function planDraft(taskId: string | undefined): PlanDraft | undefined {
  return drafts.get(taskId);
}

/** How many Tasks have a draft, in memory or in `text`, what the phone kept. */
export const planDraftCount = (text: string | undefined) => drafts.count(text);

/** Keeps the Task's draft, or drops it (`undefined`: saved or discarded). */
export function keepPlanDraft(taskId: string, draft: PlanDraft | undefined) {
  drafts.set(taskId, draft);
}

/** The Task's draft, followed as it is kept or dropped. */
export function usePlanDraft(taskId: string | undefined) {
  return useSyncExternalStore(drafts.subscribe, () => planDraft(taskId));
}
