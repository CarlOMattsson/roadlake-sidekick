import { useEffect, useId, useRef, useState } from "react";
import { onEnterKey, preventSubmit } from "../../mcp-apps/ui/enter-key";
import { CloseIcon, PlusIcon } from "../../mcp-apps/ui/icons";
import type { WorkAiPlan, WorkAiPlanItem } from "../transport/transport";
import type { AiLabels } from "./ai-labels";
import type { AiPlanWrite } from "./use-ai-plan-write";

/** The most Steps a plan lists (set_ai_plan). */
const MAX_STEPS = 12;
const TITLE_MAX = 200;
const GOAL_MAX = 500;

/** One line of the form: a Step the Task already has (by id) or a new one the owner is adding. */
type Row = {
  key: number;
  stepId?: string;
  title: string;
  performer: "owner" | "ai";
  goal: string;
  /** The instruction an existing AI Step already has; only its goal is edited here, the rest is sent back as it is. */
  spec?: NonNullable<WorkAiPlan["steps"][number]["ai_spec"]>;
};

function rowsOf(plan: WorkAiPlan | undefined): Row[] {
  const rows = (plan?.steps ?? []).map((entry, index): Row => ({
    key: index,
    stepId: entry.step.id,
    title: entry.step.title,
    performer: entry.step.performer === "ai" ? "ai" : "owner",
    goal: entry.ai_spec?.goal ?? "",
    ...(entry.ai_spec ? { spec: entry.ai_spec } : {}),
  }));
  return rows.length > 0
    ? rows
    : [{ key: 0, title: "", performer: "owner", goal: "" }];
}

/** What set_ai_plan takes for the form: the Steps in order, each for the owner or for AI with its instruction. */
function itemsOf(rows: readonly Row[]): WorkAiPlanItem[] {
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

/** The first line the form cannot send yet: a new Step without a title, or an AI Step without what it will do. */
function problemOf(rows: readonly Row[]): "title" | "goal" | undefined {
  if (rows.some((row) => !row.stepId && !row.title.trim())) return "title";
  if (rows.some((row) => row.performer === "ai" && !row.goal.trim()))
    return "goal";
  return undefined;
}

/**
 * The form where the owner writes or changes a Task's plan for AI steps, for a host with no Claude to ask (the phone).
 * Each Step is for the owner (Du) or for AI, which also needs what it will do; the Steps the Task already has keep their
 * title and place, and new ones are added at the end. Saving proposes the plan: the owner approves it afterwards, from the
 * plan card. Enter in a title saves; the buttons are as big as a fingertip.
 */
export function AiPlanEditor({
  plan,
  labels: a,
  status,
  onSave,
  onCancel,
}: {
  plan: WorkAiPlan | undefined;
  labels: AiLabels;
  status: AiPlanWrite;
  onSave: (steps: WorkAiPlanItem[]) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(plan));
  const [shownProblem, setShownProblem] = useState<"title" | "goal">();
  const nextKey = useRef(rows.length);
  const newField = useRef<HTMLInputElement>(null);
  const focusNew = useRef(false);
  const formId = useId();
  const busy = status === "busy";
  useEffect(() => {
    if (!focusNew.current) return;
    focusNew.current = false;
    newField.current?.focus();
  }, [rows]);

  function change(key: number, changes: Partial<Row>) {
    setShownProblem(undefined);
    setRows((all) =>
      all.map((row) => (row.key === key ? { ...row, ...changes } : row)),
    );
  }
  function add() {
    focusNew.current = true;
    setRows((all) => [
      ...all,
      { key: nextKey.current++, title: "", performer: "owner", goal: "" },
    ]);
  }
  function submit() {
    if (busy) return;
    const problem = problemOf(rows);
    setShownProblem(problem);
    if (!problem) onSave(itemsOf(rows));
  }

  // The new Steps are numbered among themselves, so a screen reader hears "Nytt steg 2" however far the list is.
  let added = 0;
  const lastNew = rows.findLast((row) => !row.stepId)?.key;
  return (
    <form
      className="work-edit work-ai-edit"
      aria-label={a.writePlan}
      onSubmit={preventSubmit}
      noValidate
    >
      <ol className="work-ai-edit-steps">
        {rows.map((row) => {
          const name = row.stepId ? row.title : a.newStepNumber(++added);
          const fieldId = `${formId}-${row.key}`;
          return (
            <li key={row.key} className="work-ai-edit-step">
              <div className="work-ai-edit-line">
                {row.stepId ? (
                  <span className="work-ai-step-title">{row.title}</span>
                ) : (
                  <input
                    id={fieldId}
                    ref={row.key === lastNew ? newField : undefined}
                    type="text"
                    aria-label={name}
                    maxLength={TITLE_MAX}
                    value={row.title}
                    disabled={busy}
                    aria-invalid={
                      shownProblem === "title" && !row.title.trim()
                        ? true
                        : undefined
                    }
                    onChange={(event) =>
                      change(row.key, { title: event.target.value })
                    }
                    onKeyDown={(event) => onEnterKey(event, submit)}
                  />
                )}
                <select
                  aria-label={a.performerFor(name)}
                  value={row.performer}
                  disabled={busy}
                  onChange={(event) =>
                    change(row.key, {
                      performer: event.target.value === "ai" ? "ai" : "owner",
                    })
                  }
                >
                  <option value="owner">{a.performer.owner}</option>
                  <option value="ai">{a.performer.ai}</option>
                </select>
                {!row.stepId && (
                  <button
                    type="button"
                    className="sk-iconbtn"
                    aria-label={a.removePlanStep(name)}
                    disabled={busy}
                    onClick={() =>
                      setRows((all) => all.filter((r) => r.key !== row.key))
                    }
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>
              {row.performer === "ai" && (
                <textarea
                  aria-label={a.goalFor(name)}
                  rows={3}
                  maxLength={GOAL_MAX}
                  value={row.goal}
                  disabled={busy}
                  aria-invalid={
                    shownProblem === "goal" && !row.goal.trim()
                      ? true
                      : undefined
                  }
                  onChange={(event) =>
                    change(row.key, { goal: event.target.value })
                  }
                />
              )}
            </li>
          );
        })}
      </ol>
      {shownProblem && (
        <p role="alert">
          {shownProblem === "title" ? a.planTitleRequired : a.planGoalRequired}
        </p>
      )}
      <WriteNotice status={status} labels={a} />
      <div className="work-ai-actions">
        <button
          type="button"
          className="sk-btn--primary sk-btn--compact"
          disabled={busy}
          onClick={submit}
        >
          {a.savePlan}
        </button>
        {rows.length < MAX_STEPS && (
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact"
            disabled={busy}
            onClick={add}
          >
            <PlusIcon />
            {a.addPlanStep}
          </button>
        )}
        <button
          type="button"
          className="sk-btn--quiet sk-btn--compact"
          disabled={busy}
          onClick={onCancel}
        >
          {a.cancel}
        </button>
      </div>
    </form>
  );
}

/** Why the last save did not go through, in one line; nothing while it is idle, busy or done. */
function WriteNotice({
  status,
  labels: a,
}: {
  status: AiPlanWrite;
  labels: AiLabels;
}) {
  if (status === "idle" || status === "busy" || status === "saved") return null;
  const text =
    status === "conflict"
      ? a.planConflict
      : status === "forbidden"
        ? a.planForbidden
        : status === "invalid"
          ? a.planInvalid
          : a.planSaveFailed;
  return <p role="alert">{text}</p>;
}
