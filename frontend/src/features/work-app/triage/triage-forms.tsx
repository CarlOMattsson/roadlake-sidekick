import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import { SearchSheet, useSheetSearch } from "../../mcp-apps/ui/search-sheet";
import { useSettled } from "../../mcp-apps/ui/use-settled";
import { useUnsavedGuard } from "../../mcp-apps/unsaved-guard";
import type { WorkLabels } from "../shared/labels";
import {
  ContactHit,
  ContactSearchSheet,
  useContactSearch,
} from "../tasks/contact-search";
import type { WorkTransport } from "../transport/transport";
import {
  ROW_SETTLE_MS,
  type DecideWhat,
  type TriageActions,
} from "./triage-actions";
import type { TriageLabels } from "./triage-labels";
import { proposedTarget, type FormVerdict } from "./triage-model";
import type { TriageRow, TriageTransport } from "./triage-transport";

export type DecideParts = {
  row: TriageRow;
  actions: TriageActions;
  labels: TriageLabels;
  /** What is being saved on the row, if anything. */
  saving: string | null;
};

type FormProps = DecideParts & {
  work: WorkTransport;
  workLabels: WorkLabels;
  searchTasks: TriageTransport["searchTasks"];
};

/** The choice that needs more than a press, under its name and a way back to the other choices. */
export function ChoiceForm({
  form,
  onBack,
  ...rest
}: FormProps & { form: FormVerdict; onBack: () => void }) {
  const { labels: t } = rest;
  const first = useRef<HTMLButtonElement>(null);
  // A key or a tap turned the panel: the focus goes with it, onto the first thing to choose.
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  const Form = { merge: MergeForm, waiting: WaitingForm, move: MoveForm }[form];
  return (
    <>
      <Form {...rest} first={first} />
      <button
        type="button"
        className={buttonClass("quiet", "sk-btn--compact triage-change__back")}
        onClick={onBack}
      >
        {t.back}
      </button>
    </>
  );
}

type First = { first: RefObject<HTMLButtonElement | null> };

/** What is chosen, with the button that chooses it. */
function Chosen({
  id,
  label,
  value,
  note,
  none,
  labels: t,
  first,
  onPick,
}: {
  id: string;
  label: string;
  value: string | undefined;
  note?: string;
  none: string;
  labels: TriageLabels;
  onPick: () => void;
} & First) {
  return (
    <div className="triage-chosen">
      <div>
        <span id={id} className="triage-quiet">
          {label}
        </span>
        <span className="triage-chosen__value" data-empty={!value || undefined}>
          {value ?? none}
        </span>
        {value && note ? <span className="triage-quiet">{note}</span> : null}
      </div>
      <button
        ref={first}
        type="button"
        className={buttonClass("secondary", "sk-btn--compact")}
        aria-describedby={id}
        onClick={onPick}
      >
        {value ? t.pickOther : t.pick}
      </button>
    </div>
  );
}

/** Saves what is chosen. `about` is what was chosen last: a press that chose it in a sheet does not also save it. */
function Confirm({
  what,
  about = "",
  label,
  saving,
  labels: t,
  off = false,
  onConfirm,
}: {
  what: DecideWhat;
  about?: string;
  label: string;
  saving: string | null;
  labels: TriageLabels;
  off?: boolean;
  onConfirm: () => void;
}) {
  const still = useSettled(about);
  return (
    <button
      type="button"
      className={buttonClass("primary")}
      disabled={off}
      aria-busy={saving === what || undefined}
      onClick={() => {
        if (still(ROW_SETTLE_MS)) onConfirm();
      }}
    >
      {saving === what ? t.saving : label}
    </button>
  );
}

/** Merge: into the Task Claude named when it still can be, else none until the owner has chosen one. */
function MergeForm({
  row,
  actions,
  labels: t,
  saving,
  workLabels,
  searchTasks,
  first,
}: FormProps & First) {
  const id = useId();
  const proposed = proposedTarget(row);
  const [target, setTarget] = useState(proposed);
  useUnsavedGuard(target?.id !== proposed?.id);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const search = useSheetSearch(
    searchTasks ?? (() => Promise.reject(new Error("unsupported"))),
  );
  useEffect(() => {
    if (searching) input.current?.focus();
  }, [searching]);
  const done = () => {
    setSearching(false);
    first.current?.focus();
  };
  return (
    <>
      <Chosen
        id={id}
        label={t.mergeInto}
        value={target?.title}
        note={
          target && target.id === proposed?.id ? t.mergeProposed : undefined
        }
        none={t.mergeNone}
        labels={t}
        first={first}
        onPick={() => setSearching(true)}
      />
      {searching ? (
        <SearchSheet
          title={t.searchTasks}
          words={{
            close: t.closeSearch,
            hint: workLabels.contactSearchHint,
            loading: workLabels.loading,
            noMatches: t.noMatches,
            more: workLabels.more,
          }}
          locale={t.dateLocale}
          search={search}
          busy={false}
          inputRef={input}
          onClose={done}
          renderHit={(hit) =>
            // A Task is never merged into itself.
            hit.id === row.task.id ? (
              <div className="sk-search-sheet__row">
                <span className="sk-search-sheet__name">
                  {hit.title}
                  <span className="sk-search-sheet__meta">{t.mergeSelf}</span>
                </span>
              </div>
            ) : (
              <button
                type="button"
                className="sk-search-sheet__row"
                onClick={() => {
                  setTarget({ id: hit.id, title: hit.title });
                  done();
                }}
              >
                <span className="sk-search-sheet__name">{hit.title}</span>
              </button>
            )
          }
        />
      ) : null}
      <p className="triage-quiet">
        {t.mergeMeans(row.task.title ?? t.noTitle)}
      </p>
      <Confirm
        what="merge"
        about={`${searching}/${target?.id}`}
        label={t.final.merge}
        saving={saving}
        labels={t}
        off={!target}
        onConfirm={() => {
          if (target)
            actions.send(
              row,
              {
                decision: "change",
                final_verdict: "merge",
                merge_into_task_id: target.id,
              },
              "merge",
            );
        }}
      />
    </>
  );
}

/** Waiting: on whom and until when, both as Claude proposed them when it did. */
function WaitingForm({
  row,
  actions,
  labels: t,
  saving,
  work,
  workLabels,
  first,
}: FormProps & First) {
  const id = useId();
  const { proposal } = row;
  const [person, setPerson] = useState(
    proposal?.waiting_contact_id && proposal.waiting_contact_name
      ? { id: proposal.waiting_contact_id, name: proposal.waiting_contact_name }
      : undefined,
  );
  const [day, setDay] = useState(proposal?.follow_up_on ?? "");
  useUnsavedGuard(
    day !== (proposal?.follow_up_on ?? "") ||
      (person !== undefined && person.id !== proposal?.waiting_contact_id),
  );
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const search = useContactSearch(work);
  useEffect(() => {
    if (searching) input.current?.focus();
  }, [searching]);
  const done = () => {
    setSearching(false);
    first.current?.focus();
  };
  return (
    <>
      <Chosen
        id={id}
        label={t.waitingOn}
        value={person?.name}
        none={t.waitingNone}
        labels={t}
        first={first}
        onPick={() => setSearching(true)}
      />
      {searching ? (
        <ContactSearchSheet
          title={t.waitingOn}
          labels={workLabels}
          search={search}
          busy={false}
          inputRef={input}
          onClose={done}
          renderHit={(contact) => (
            <ContactHit
              contact={contact}
              disabled={false}
              busy={false}
              onPick={() => {
                setPerson({ id: contact.id, name: contact.display_name });
                done();
              }}
            />
          )}
        />
      ) : null}
      <DayField label={t.followUp} value={day} onChange={setDay} />
      <Confirm
        what="waiting"
        about={`${searching}/${person?.id}`}
        label={t.setWaiting}
        saving={saving}
        labels={t}
        onConfirm={() =>
          actions.send(
            row,
            {
              decision: "change",
              final_verdict: "waiting",
              ...(person ? { waiting_contact_id: person.id } : {}),
              ...(day ? { follow_up_on: day } : {}),
            },
            "waiting",
          )
        }
      />
    </>
  );
}

/** Move: tomorrow, next week or no date at a press, or another day. */
function MoveForm({
  row,
  actions,
  labels: t,
  saving,
  first,
}: FormProps & First) {
  const [day, setDay] = useState("");
  useUnsavedGuard(day !== "");
  const move = (when: string) =>
    actions.send(
      row,
      { decision: "change", final_verdict: "move", when },
      "move",
    );
  const quick = (when: string, label: string, ref?: First["first"]) => (
    <button
      ref={ref}
      type="button"
      className={buttonClass("secondary")}
      onClick={() => move(when)}
    >
      {label}
    </button>
  );
  return (
    <>
      <div role="group" aria-label={t.moveTo} className="triage-decide__row">
        {quick("tomorrow", t.tomorrow, first)}
        {quick("next_week", t.nextWeek)}
        {row.task.due_at ? quick("clear", t.clearDate) : null}
      </div>
      <DayField label={t.moveDay} value={day} onChange={setDay} />
      <Confirm
        what="move"
        label={t.final.move}
        saving={saving}
        labels={t}
        off={day === ""}
        onConfirm={() => move(day)}
      />
    </>
  );
}

function DayField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="triage-day">
      <label htmlFor={id} className="triage-quiet">
        {label}
      </label>
      <input
        id={id}
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
