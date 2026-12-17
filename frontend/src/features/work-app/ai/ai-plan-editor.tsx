import { useEffect, useId, useRef, useState } from "react";
import { onEnterKey, preventSubmit } from "../../mcp-apps/ui/enter-key";
import { PlusIcon } from "../../mcp-apps/ui/icons";
import { Segmented } from "../../mcp-apps/ui/segmented";
import type { WorkAiPlan, WorkAiPlanItem } from "../transport/transport";
import type { AiLabels } from "./ai-labels";
import {
  draftStanding,
  itemsOf,
  planBase,
  resumeRows,
  rowIntent,
  rowsOf,
  sameIntent,
  type Performer,
  type PlanDraft,
  type PlanRow as Row,
  type StepIntent,
} from "./plan-draft";
import type { AiPlanWrite } from "./use-ai-plan-write";

/** The most Steps a plan lists (set_ai_plan). */
const MAX_STEPS = 12;
const TITLE_MAX = 200;
const GOAL_MAX = 500;

/** The first line the form cannot send yet: a new Step without a title, or a Claude Step without its instruction. */
function problemOf(rows: readonly Row[]): "title" | "goal" | undefined {
  if (rows.some((row) => !row.stepId && !row.title.trim())) return "title";
  if (rows.some((row) => row.performer === "ai" && !row.goal.trim()))
    return "goal";
  return undefined;
}

/**
 * The form where the owner writes or changes a Task's AI plan, for a host with no Claude to ask (the phone). It lists
 * the Task's own Steps, numbered, each with "Vem gör steget?" (Du or Claude); a Claude Step has its "Instruktion till
 * Claude" under it. New plan Steps are added at the end, with a labelled title and a named "Ta bort". Over "Spara
 * planen" the form says that nothing runs and that the plan is approved afterwards (again, when it was approved). A
 * changed form asks before "Avbryt" throws the changes away. Enter in a title saves; every control is a fingertip big.
 *
 * A changed form is kept as a draft (`onDraft`) as it is written, so leaving it any other way (another room, Back, the
 * app put away) loses nothing; `draft` takes such a draft up again on the plan as it is now, and says so when the plan
 * changed since the draft was begun.
 */
export function AiPlanEditor({
  plan,
  labels: a,
  status,
  onSave,
  onCancel,
  draft,
  onDraft,
}: {
  plan: WorkAiPlan | undefined;
  labels: AiLabels;
  status: AiPlanWrite;
  onSave: (steps: WorkAiPlanItem[]) => void;
  onCancel: () => void;
  draft?: PlanDraft;
  onDraft?: (draft: PlanDraft | undefined) => void;
}) {
  const [start] = useState<Row[]>(() => rowsOf(plan));
  // A draft taken up keeps the plan it began on, so a Step changed in the saved plan meanwhile is still told apart
  // when the form is left again.
  const [base] = useState(() => draft?.base ?? planBase(start));
  const [resumed] = useState(() =>
    draft
      ? {
          rows: resumeRows(start, draft),
          standing: draftStanding(draft, start),
        }
      : undefined,
  );
  // The saved version of each Step the draft and the saved plan both changed, offered under that Step.
  const [savedOf] = useState(
    () =>
      new Map(
        resumed?.standing.kind === "conflict"
          ? resumed.standing.conflicts.flatMap((step) =>
              step.saved ? [[step.stepId, step.saved] as const] : [],
            )
          : [],
      ),
  );
  const [rows, setRows] = useState<Row[]>(resumed?.rows ?? start);
  const [shownProblem, setShownProblem] = useState<"title" | "goal">();
  const [asking, setAsking] = useState(false);
  const nextKey = useRef(rows.length);
  const newField = useRef<HTMLTextAreaElement>(null);
  const focusNew = useRef(false);
  const formId = useId();
  const busy = status === "busy";
  const changed =
    JSON.stringify(itemsOf(rows)) !== JSON.stringify(itemsOf(start));
  const hasSteps = start.some((row) => row.stepId);
  // Kept as it is written; a form back to where it started has no draft.
  useEffect(() => {
    onDraft?.(changed ? { rows, base } : undefined);
  }, [rows, changed, base, onDraft]);
  useEffect(() => {
    if (!focusNew.current) return;
    focusNew.current = false;
    newField.current?.focus();
  }, [rows]);

  function change(key: number, changes: Partial<Row>) {
    setShownProblem(undefined);
    setAsking(false);
    setRows((all) =>
      all.map((row) => (row.key === key ? { ...row, ...changes } : row)),
    );
  }
  function add() {
    focusNew.current = true;
    setAsking(false);
    setRows((all) => [
      ...all,
      { key: nextKey.current++, title: "", performer: "ai", goal: "" },
    ]);
  }
  function submit() {
    if (busy) return;
    const problem = problemOf(rows);
    setShownProblem(problem);
    if (!problem) onSave(itemsOf(rows));
  }
  function cancel() {
    if (changed) setAsking(true);
    else onCancel();
  }

  const lastNew = rows.findLast((row) => !row.stepId)?.key;
  const approved = plan?.state === "approved";
  return (
    <form
      className="work-edit work-ai-edit"
      aria-label={a.writePlan}
      onSubmit={preventSubmit}
      noValidate
    >
      {resumed && resumed.standing.kind !== "same" && (
        <p role="status" className="work-ai-consequence">
          {resumed.standing.kind === "conflict"
            ? a.draftConflictTitle
            : a.draftOthers(
                a.stepsNamed(
                  resumed.standing.updated.map((step) => step.number),
                ),
              )}
        </p>
      )}
      <p className="work-ai-meta">
        {hasSteps ? a.editIntro : a.editIntroEmpty}
      </p>
      <ol className="work-ai-edit-steps">
        {rows.map((row, index) => {
          // Every Step has its place in the Task ("Steg 4"); its fields are named by it, and an existing Step's
          // Du/Claude choice by its title too.
          const fieldId = `${formId}-${row.key}`;
          const noId = `${fieldId}-no`;
          const number = a.stepNumber(index + 1);
          const who = row.stepId
            ? `${number.toLowerCase()}, ${row.title}`
            : number.toLowerCase();
          return (
            <li
              key={row.key}
              className="work-ai-edit-step"
              data-performer={row.performer}
              data-done={row.done ? "true" : undefined}
            >
              <div className="work-ai-edit-head">
                <span id={noId} className="work-ai-edit-no">
                  {number}
                </span>
                {row.done && <span className="work-ai-meta">{a.stepDone}</span>}
                {!row.stepId && (
                  <button
                    type="button"
                    className="sk-btn--quiet sk-btn--compact work-ai-remove"
                    aria-label={a.removePlanStep(index + 1)}
                    disabled={busy}
                    onClick={() =>
                      setRows((all) => all.filter((r) => r.key !== row.key))
                    }
                  >
                    {a.remove}
                  </button>
                )}
              </div>
              {row.stepId ? (
                <p className="work-ai-edit-title">{row.title}</p>
              ) : (
                <div className="work-ai-field">
                  <label id={`${fieldId}-label`} htmlFor={fieldId}>
                    {a.titleLabel}
                  </label>
                  <textarea
                    id={fieldId}
                    ref={row.key === lastNew ? newField : undefined}
                    className="work-ai-grow"
                    rows={1}
                    aria-labelledby={`${noId} ${fieldId}-label`}
                    maxLength={TITLE_MAX}
                    value={row.title}
                    disabled={busy}
                    aria-invalid={
                      shownProblem === "title" && !row.title.trim()
                        ? true
                        : undefined
                    }
                    onChange={(event) =>
                      // A title is one line: a pasted line break becomes a space.
                      change(row.key, {
                        title: event.target.value.replace(/\s*\n\s*/g, " "),
                      })
                    }
                    onKeyDown={(event) => onEnterKey(event, submit)}
                  />
                </div>
              )}
              {!row.done && (
                <div className="work-ai-edit-who">
                  <span className="work-ai-edit-label" aria-hidden="true">
                    {a.performerLabel}
                  </span>
                  <Segmented<Performer>
                    label={a.performerFor(who)}
                    options={[
                      { value: "owner", label: a.performer.owner },
                      { value: "ai", label: a.performer.ai },
                    ]}
                    value={row.performer}
                    disabled={busy}
                    onChange={(performer) => change(row.key, { performer })}
                  />
                </div>
              )}
              {row.performer === "ai" && !row.done && (
                <div className="work-ai-field">
                  <label
                    id={`${fieldId}-goal-label`}
                    htmlFor={`${fieldId}-goal`}
                  >
                    {a.goalLabel}
                  </label>
                  <p id={`${fieldId}-hint`} className="work-ai-hint">
                    {a.goalHint}
                  </p>
                  <textarea
                    id={`${fieldId}-goal`}
                    className="work-ai-grow work-ai-goal"
                    rows={3}
                    aria-labelledby={`${noId} ${fieldId}-goal-label`}
                    aria-describedby={`${fieldId}-hint`}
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
                </div>
              )}
              {!row.done && (
                <SavedVersion
                  row={row}
                  saved={row.stepId ? savedOf.get(row.stepId) : undefined}
                  labels={a}
                  disabled={busy}
                  onUse={(saved) =>
                    change(row.key, {
                      performer: saved.performer,
                      ...(saved.performer === "ai" ? { goal: saved.goal } : {}),
                    })
                  }
                />
              )}
            </li>
          );
        })}
      </ol>
      {rows.length < MAX_STEPS && (
        <button
          type="button"
          className="sk-btn--quiet work-ai-add"
          disabled={busy}
          onClick={add}
        >
          <PlusIcon />
          {a.addPlanStep}
        </button>
      )}
      {shownProblem && (
        <p role="alert" className="work-ai-problem">
          {shownProblem === "title" ? a.planTitleRequired : a.planGoalRequired}
        </p>
      )}
      <WriteNotice status={status} labels={a} />
      <div className="work-ai-edit-end">
        <p className="work-ai-consequence">
          <strong>{a.approveLead}</strong>{" "}
          {approved ? a.saveNoteApproved : a.saveNote}
        </p>
        {asking ? (
          <div role="group" aria-label={a.discardQuestion}>
            <p className="work-ai-consequence">{a.discardQuestion}</p>
            <div className="work-ai-actions">
              <button
                type="button"
                className="sk-btn--secondary sk-btn--compact"
                onClick={() => setAsking(false)}
              >
                {a.keepEditing}
              </button>
              <button
                type="button"
                className="sk-btn--quiet sk-btn--compact"
                onClick={() => {
                  onDraft?.(undefined);
                  onCancel();
                }}
              >
                {a.discard}
              </button>
            </div>
          </div>
        ) : (
          <div className="work-ai-actions">
            <button
              type="button"
              className="sk-btn--primary sk-btn--compact"
              disabled={busy}
              onClick={submit}
            >
              {a.savePlan}
            </button>
            <button
              type="button"
              className="sk-btn--quiet sk-btn--compact"
              disabled={busy}
              onClick={cancel}
            >
              {a.cancel}
            </button>
          </div>
        )}
      </div>
    </form>
  );
}

/**
 * Under a Step the draft and the saved plan both changed, while the form still differs from the saved version: that
 * saving replaces the newer saved version, what that version says, and "Använd den sparade" to take it instead.
 */
function SavedVersion({
  row,
  saved,
  labels: a,
  disabled,
  onUse,
}: {
  row: Row;
  saved: StepIntent | undefined;
  labels: AiLabels;
  disabled: boolean;
  onUse: (saved: StepIntent) => void;
}) {
  if (!saved || sameIntent(rowIntent(row), saved)) return null;
  return (
    <div className="work-ai-saved">
      <p className="work-ai-consequence">{a.draftOverwrites}</p>
      <dl className="work-ai-versions">
        <dt>{a.savedVersion}</dt>
        <dd>{saved.performer === "ai" ? saved.goal : a.ownerDoesStep}</dd>
      </dl>
      <button
        type="button"
        className="sk-btn--secondary sk-btn--compact"
        disabled={disabled}
        onClick={() => onUse(saved)}
      >
        {a.useSaved}
      </button>
    </div>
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
