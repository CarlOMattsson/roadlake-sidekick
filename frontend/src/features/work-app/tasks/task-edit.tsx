import { useEffect, useId, useRef, useState } from "react";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import { priorityLabel, type WorkLabels } from "../shared/labels";
import { ownerDayPlus } from "../../mcp-apps/ui/due";
import {
  type WorkContact,
  type WorkTask,
  type WorkTaskChanges,
  type WorkTransport,
} from "../transport/transport";
import { useUnsavedGuard } from "../../mcp-apps/unsaved-guard";
import { detailDate } from "../view/parts/detail-date";
import {
  changedFields,
  draftFromTask,
  dueShortcutValue,
  fieldProblem,
  follow,
  PRIORITY_CHOICES,
  type DraftField,
  type DraftState,
  type FieldProblem,
} from "./task-draft";
import { SavedInstead } from "./task-edit-saved";
import { EditWaiting, type WaitingDraft } from "./task-edit-waiting";

export function TaskEditor({
  task,
  busy,
  saveFailed,
  onSave,
  onCancel,
  labels: t,
  transport,
  waitingName = null,
}: {
  task: WorkTask;
  busy: boolean;
  saveFailed: boolean;
  onSave: (changes: WorkTaskChanges) => void;
  onCancel: () => void;
  labels: WorkLabels;
  /** Searches the Contacts for the waiting-on field; without it the field shows its Contact and cannot change it. */
  transport?: WorkTransport;
  /** The name of the Contact the Task waits on, when the caller has it. */
  waitingName?: string | null;
}) {
  const [state, setState] = useState<DraftState>(() => {
    const initial = draftFromTask(task);
    return { values: initial, base: initial, dueIncomplete: false };
  });
  const [seenTask, setSeenTask] = useState(task);
  const [problem, setProblem] = useState<FieldProblem>();
  // The name of the waiting Contact: the caller's, or the one chosen here.
  const [chosen, setChosen] = useState<WorkContact>();
  useUnsavedGuard(
    state.dueIncomplete ||
      Boolean(state.timeIncomplete) ||
      Boolean(state.waitingIncomplete) ||
      Object.keys(changedFields(state)).length > 0,
  );
  const titleInput = useRef<HTMLInputElement>(null);
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const priorityInput = useRef<HTMLSelectElement>(null);
  const dueInput = useRef<HTMLInputElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const priorityId = useId();
  const dueId = useId();
  const timeId = useId();
  const titleErrorId = useId();
  const descriptionErrorId = useId();
  const savedId = useId();
  const dueErrorId = useId();
  const timeErrorId = useId();
  // Adjusts state during render when a reload delivers a new Task (same pattern as WorkView).
  if (task !== seenTask) {
    setSeenTask(task);
    setState((current) => follow(current, task));
  }
  useEffect(() => {
    titleInput.current?.focus();
  }, []);
  const priorities: string[] = (PRIORITY_CHOICES as readonly string[]).includes(
    state.values.priority,
  )
    ? [...PRIORITY_CHOICES]
    : [...PRIORITY_CHOICES, state.values.priority];
  const titleBad = problem === "required" || problem === "tooLong";
  const descriptionBad = problem === "descriptionTooLong";

  function setField(field: DraftField, value: string) {
    setProblem(undefined);
    setState((current) => ({
      ...current,
      values: { ...current.values, [field]: value },
    }));
  }
  /** The fields of `group` someone else changed too, and that still differ from what they saved. */
  function contested(...group: DraftField[]) {
    return group.some(
      (field) =>
        state.contested?.includes(field) &&
        state.values[field] !== state.base[field],
    );
  }
  /** The saved value and its button, under the field it belongs to; `input` takes the focus back. */
  function savedInstead(
    field: "title" | "description" | "priority" | "due",
    value: string,
    input: { readonly current: HTMLElement | null },
  ) {
    const group: DraftField[] = field === "due" ? ["due", "time"] : [field];
    if (!contested(...group)) return null;
    return (
      <SavedInstead
        id={`${savedId}-${field}`}
        field={field}
        value={value}
        busy={busy}
        labels={t}
        onUse={() => {
          setProblem(undefined);
          setState((current) => ({
            ...current,
            values: {
              ...current.values,
              ...Object.fromEntries(
                group.map((name) => [name, current.base[name]]),
              ),
            },
            ...(field === "due"
              ? { dueIncomplete: false, timeIncomplete: false }
              : {}),
          }));
          input.current?.focus();
        }}
      />
    );
  }
  /** What describes an input: its error while it has one, and the saved value while that is contested. */
  function describedBy(
    field: "title" | "description" | "priority" | "due",
    error?: string | false,
  ) {
    const saved = contested(
      ...(field === "due" ? (["due", "time"] as const) : [field]),
    );
    return (
      [error, saved && `${savedId}-${field}`].filter(Boolean).join(" ") ||
      undefined
    );
  }
  /** A shortcut sets the date like the date input does, and it is a complete date, not a partial entry. */
  function setDue(value: string) {
    setProblem(undefined);
    setState((current) => ({
      ...current,
      values: { ...current.values, due: value },
      dueIncomplete: false,
    }));
  }
  /** Sets the waiting fields; a Contact or a follow-up day starts the wait today when it has not begun. */
  function setWaiting(
    next: Partial<WaitingDraft>,
    incomplete = false,
    startsWait = false,
  ) {
    setProblem(undefined);
    setState((current) => {
      const values = { ...current.values, ...next };
      if (startsWait && values.waitingSince === "")
        values.waitingSince = ownerDayPlus(new Date(), 0);
      return { ...current, values, waitingIncomplete: incomplete };
    });
  }
  // Save runs from the button's click, not the form's submit event: the App iframe is sandboxed
  // without allow-forms, where the browser never dispatches submit. Enter still clicks the button.
  function submit() {
    if (busy) return;
    const found = fieldProblem(state);
    setProblem(found);
    if (found === "dueIncomplete") {
      dueInput.current?.focus();
      return;
    }
    if (found === "timeIncomplete") {
      timeInput.current?.focus();
      return;
    }
    if (found === "waitingIncomplete") return;
    if (found === "descriptionTooLong") {
      descriptionInput.current?.focus();
      return;
    }
    if (found) {
      titleInput.current?.focus();
      return;
    }
    onSave(changedFields(state));
  }

  return (
    <form className="work-edit" aria-label={t.edit} noValidate>
      <label htmlFor={titleId}>{t.titleLabel}</label>
      <input
        id={titleId}
        ref={titleInput}
        type="text"
        value={state.values.title}
        disabled={busy}
        aria-invalid={titleBad ? true : undefined}
        aria-describedby={describedBy("title", titleBad && titleErrorId)}
        onChange={(event) => setField("title", event.target.value)}
      />
      {titleBad && (
        <p id={titleErrorId}>
          {problem === "required" ? t.titleRequired : t.titleTooLong}
        </p>
      )}
      {savedInstead("title", state.base.title, titleInput)}
      <label htmlFor={descriptionId}>{t.description}</label>
      <textarea
        id={descriptionId}
        ref={descriptionInput}
        rows={4}
        value={state.values.description}
        disabled={busy}
        aria-invalid={descriptionBad ? true : undefined}
        aria-describedby={describedBy(
          "description",
          descriptionBad && descriptionErrorId,
        )}
        onChange={(event) => setField("description", event.target.value)}
      />
      {descriptionBad && <p id={descriptionErrorId}>{t.descriptionTooLong}</p>}
      {savedInstead("description", state.base.description, descriptionInput)}
      <label htmlFor={priorityId}>{t.priority}</label>
      <select
        id={priorityId}
        ref={priorityInput}
        aria-describedby={describedBy("priority")}
        value={state.values.priority}
        disabled={busy}
        onChange={(event) => setField("priority", event.target.value)}
      >
        {priorities.map((value) => (
          <option key={value} value={value}>
            {priorityLabel(t, value)}
          </option>
        ))}
      </select>
      {savedInstead(
        "priority",
        priorityLabel(t, state.base.priority),
        priorityInput,
      )}
      <label htmlFor={dueId}>{t.due}</label>
      <div className="work-due-chips" role="group" aria-label={t.dueShortcuts}>
        <button
          type="button"
          disabled={busy}
          onClick={() => setDue(dueShortcutValue("today", new Date()))}
        >
          {t.dueToday}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setDue(dueShortcutValue("tomorrow", new Date()))}
        >
          {t.dueTomorrow}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setDue(dueShortcutValue("nextWeek", new Date()))}
        >
          {t.dueNextWeek}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setDue(dueShortcutValue("none", new Date()))}
        >
          {t.dueNone}
        </button>
      </div>
      <div className="work-due-row">
        <input
          id={dueId}
          ref={dueInput}
          type="date"
          value={state.values.due}
          disabled={busy}
          aria-invalid={problem === "dueIncomplete" ? true : undefined}
          aria-describedby={describedBy(
            "due",
            problem === "dueIncomplete" && dueErrorId,
          )}
          onChange={(event) => {
            // A partial entry reads as "" with badInput set; it is neither a change nor a clear.
            const incomplete = event.target.validity.badInput;
            const value = event.target.value;
            setProblem(undefined);
            setState((current) => ({
              ...current,
              values: { ...current.values, due: value },
              dueIncomplete: incomplete,
            }));
          }}
        />
        {state.values.due && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setProblem(undefined);
              setState((current) => ({
                ...current,
                values: { ...current.values, due: "" },
                dueIncomplete: false,
              }));
            }}
          >
            {t.clearDue}
          </button>
        )}
      </div>
      {problem === "dueIncomplete" && <p id={dueErrorId}>{t.dueIncomplete}</p>}
      {savedInstead(
        "due",
        task.due_at ? detailDate(task.due_at, t) : "",
        dueInput,
      )}
      {state.values.due && (
        <>
          <label htmlFor={timeId}>{t.dueTime}</label>
          <div className="work-due-row">
            <input
              id={timeId}
              ref={timeInput}
              type="time"
              value={state.values.time}
              disabled={busy}
              aria-invalid={problem === "timeIncomplete" ? true : undefined}
              aria-describedby={
                problem === "timeIncomplete" ? timeErrorId : undefined
              }
              onChange={(event) => {
                // A partial entry reads as "" with badInput set; it is neither a time nor a removed time.
                const incomplete = event.target.validity.badInput;
                const value = event.target.value;
                setProblem(undefined);
                setState((current) => ({
                  ...current,
                  values: { ...current.values, time: value },
                  timeIncomplete: incomplete,
                }));
              }}
            />
            {state.values.time && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setProblem(undefined);
                  setState((current) => ({
                    ...current,
                    values: { ...current.values, time: "" },
                    timeIncomplete: false,
                  }));
                }}
              >
                {t.removeDueTime}
              </button>
            )}
          </div>
          {state.values.time && <p>{t.remindsAtTime}</p>}
          {problem === "timeIncomplete" && (
            <p id={timeErrorId}>{t.dueTimeIncomplete}</p>
          )}
        </>
      )}
      <EditWaiting
        values={state.values}
        contactName={
          chosen?.id === state.values.waitingContact
            ? chosen.display_name
            : state.values.waitingContact === task.waiting_on_contact_id
              ? waitingName
              : null
        }
        transport={transport}
        disabled={busy}
        invalid={problem === "waitingIncomplete"}
        labels={t}
        onSince={(day, incomplete) =>
          setWaiting({ waitingSince: day }, incomplete)
        }
        onFollowUp={(day, incomplete) =>
          setWaiting({ followUp: day }, incomplete, day !== "")
        }
        onContact={(contact) => {
          setChosen(contact ?? undefined);
          setWaiting(
            { waitingContact: contact?.id ?? "" },
            false,
            contact !== null,
          );
        }}
        onStop={() =>
          setWaiting({ waitingSince: "", followUp: "", waitingContact: "" })
        }
      />
      {saveFailed && (
        <ErrorNotice
          placement="row"
          locale={t.dateLocale}
          message={t.saveFailed}
          retrying={busy}
          onRetry={() => submit()}
        />
      )}
      <div className="sk-form-actions">
        <button
          type="submit"
          disabled={busy}
          onClick={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {t.save}
        </button>
        <button
          type="button"
          className="sk-btn--quiet"
          disabled={busy}
          onClick={onCancel}
        >
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
