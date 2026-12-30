import { useEffect, useId, useRef } from "react";

import { buttonClass } from "../../mcp-apps/ui/button";
import { ChevronDownIcon } from "../../mcp-apps/ui/icons";
import { KeyScope } from "../../mcp-apps/ui/key-scope";
import { finePointer } from "../../mcp-apps/ui/shortcuts";
import type { WorkLabels } from "../shared/labels";
import type { WorkTransport } from "../transport/transport";
import { ChoiceForm, type DecideParts } from "./triage-forms";
import { approvable, FINAL_VERDICTS, refusedChoice } from "./triage-model";
import type { TriageState } from "./triage-state";
import type { TriageTransport } from "./triage-transport";

/** The key of a button, drawn where a keyboard is at hand; assistive technology has `aria-keyshortcuts`. */
function Key({ name }: { name: string }) {
  return finePointer() ? (
    <kbd className="triage-key" aria-hidden="true">
      {name}
    </kbd>
  ) : null;
}

/**
 * The decision on the opened row: approve what Claude proposed, reject it, or choose something else. The choices are out
 * from the start where the proposal cannot be approved, since choosing is then the only way on.
 */
export function Decide({
  changing,
  onChange,
  work,
  workLabels,
  searchTasks,
  ...common
}: DecideParts & {
  changing: TriageState["changing"];
  onChange: (changing: TriageState["changing"]) => void;
  work: WorkTransport;
  workLabels: WorkLabels;
  searchTasks: TriageTransport["searchTasks"];
}) {
  const { row, actions, labels: t, saving } = common;
  const panel = useId();
  const canApprove = approvable(row);
  const shown = changing ?? (canApprove ? undefined : {});
  const toggle = useRef<HTMLButtonElement>(null);
  const button = (what: "approve" | "reject", label: string, key: string) => (
    <button
      type="button"
      className={buttonClass(what === "approve" ? "primary" : "secondary")}
      aria-keyshortcuts={key}
      aria-busy={saving === what || undefined}
      onClick={() => actions[what](row)}
    >
      {saving === what ? t.saving : label}
      <Key name={key} />
    </button>
  );
  const { proposal } = row;
  // Opened by a key or a tap, the choices and their form come into view; those that stand out from the start do not.
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // jsdom has no scrollIntoView; a real WebView does.
    if (changing) choices.current?.scrollIntoView?.({ block: "nearest" });
  }, [changing]);
  const choosing = shown ? (
    <KeyScope
      ref={choices}
      id={panel}
      className="triage-change"
      // The choices are part of the row and their digits are the room's; a form is worked in by itself.
      layer={shown.form !== undefined}
      onEscape={() => {
        if (shown.form) onChange({});
        else if (canApprove) {
          onChange(undefined);
          toggle.current?.focus();
        } else actions.close();
      }}
    >
      {shown.form === undefined ? (
        <Choices {...common} />
      ) : (
        <ChoiceForm
          key={shown.form}
          {...common}
          form={shown.form}
          work={work}
          workLabels={workLabels}
          searchTasks={searchTasks}
          onBack={() => onChange({})}
        />
      )}
    </KeyScope>
  ) : null;
  return (
    <section className="triage-decide" aria-label={t.decisions}>
      {canApprove && proposal?.verdict === "merge" ? (
        <p className="triage-quiet">
          {t.mergeMeans(row.task.title ?? t.noTitle)}
        </p>
      ) : null}
      {/* Where nothing can be approved the choices are the answer, and rejecting them all comes last. */}
      {canApprove ? null : choosing}
      <div className="triage-decide__row">
        {canApprove && proposal
          ? button("approve", t.approveAs(t.verdict[proposal.verdict]), "A")
          : null}
        {button("reject", t.reject, "R")}
        {canApprove ? (
          <button
            ref={toggle}
            type="button"
            className={buttonClass("secondary", "triage-decide__change")}
            aria-expanded={shown !== undefined}
            aria-controls={shown ? panel : undefined}
            aria-keyshortcuts="e"
            onClick={() => onChange(shown ? undefined : {})}
          >
            <span>
              {t.change}
              <Key name="E" />
            </span>
            <ChevronDownIcon size={16} />
          </button>
        ) : null}
      </div>
      {canApprove ? choosing : null}
    </section>
  );
}

/** The seven choices with their digits and what each does to the Task. */
function Choices({ row, actions, labels: t, saving }: DecideParts) {
  return (
    <div role="group" aria-label={t.changeTo} className="triage-choices">
      {FINAL_VERDICTS.map((verdict, at) => {
        const refused = refusedChoice(row, verdict) !== undefined;
        return (
          <button
            key={verdict}
            type="button"
            className="triage-choice"
            aria-disabled={refused || undefined}
            aria-keyshortcuts={String(at + 1)}
            aria-busy={saving === verdict || undefined}
            onClick={() => actions.choose(verdict, row)}
          >
            <span className="triage-choice__name">
              {saving === verdict ? t.saving : t.final[verdict]}
              <Key name={String(at + 1)} />
            </span>
            <span className="triage-quiet">
              {refused ? t.repeatingDone : t.finalMeans[verdict]}
            </span>
          </button>
        );
      })}
      <p className="triage-quiet triage-choices__reject">{t.rejectMeans}</p>
    </div>
  );
}
