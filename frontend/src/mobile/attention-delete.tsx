/**
 * Deleting, last on the interruptions screen: the counts with what was collected, the rules with the list of what was
 * opened in Android, or all of it. Each says what goes and what stays, and asks once.
 */
import { useEffect, useId, useRef, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import type { AttentionLabels } from "./attention-labels";
import type {
  AttentionOverview,
  SidekickAttentionPlugin,
} from "./attention-native";

export function AttentionDelete({
  attention,
  overview,
  counts,
  labels,
  locale,
  onDeleted,
}: {
  attention: SidekickAttentionPlugin;
  overview: AttentionOverview;
  /** False when the phone keeps no counts and no gaps: then there is none to delete. */
  counts: boolean;
  labels: AttentionLabels;
  locale: AppLocale;
  /** `said` is what is true now. */
  onDeleted: (said: string) => void;
}) {
  const { guide } = labels;
  const { status, rules, opened } = overview;
  const { collect } = labels;
  const history = overview.digest.state !== "off";
  const kept = guide.deleteKeepsRules(rules.items.length, opened.length);
  const ruled =
    kept !== undefined ||
    rules.changes.length > 0 ||
    rules.paused ||
    rules.problem ||
    overview.openedProblem;
  if (!counts && !ruled) return null;
  const after =
    status === "access_revoked" || status === "access_missing"
      ? undefined
      : status === "paused"
        ? labels.deleteKeepsStopped
        : labels.deleteKeepsCounting;
  const unprotects = rules.items.some((rule) => rule.outcome === "protect")
    ? guide.deleteRulesProtected
    : undefined;
  // Rules that cannot be read may protect something too.
  const storedThen =
    history && (unprotects || rules.problem)
      ? collect.unprotectedStored
      : undefined;
  return (
    <>
      <h3 className="mobile-settings__section">{labels.deleteHeading}</h3>
      {counts ? (
        <ConfirmDelete
          label={history ? collect.deleteWithCounts : labels.deleteAll}
          question={[
            labels.deleteQuestion,
            history ? collect.deleteToo : undefined,
            kept,
            after,
          ]}
          labels={labels}
          locale={locale}
          onDelete={() => attention.deleteAll().then((it) => it.deleted)}
          onDeleted={() =>
            onDeleted(history ? collect.deletedWithCounts : labels.deleted)
          }
        />
      ) : null}
      {ruled ? (
        <ConfirmDelete
          label={guide.deleteRules}
          question={[
            guide.deleteRulesQuestion(rules.items.length, opened.length),
            storedThen ?? unprotects,
            guide.deleteRulesKeepsCounts,
          ]}
          labels={labels}
          locale={locale}
          onDelete={() => attention.deleteRules().then((it) => it.done)}
          onDeleted={() => onDeleted(guide.rulesDeleted)}
        />
      ) : null}
      {counts && ruled ? (
        <ConfirmDelete
          label={guide.deleteEverything}
          question={[
            guide.deleteEverythingQuestion,
            history ? collect.deleteToo : undefined,
            history ? collect.turnsOff : undefined,
            unprotects,
            after,
          ]}
          labels={labels}
          locale={locale}
          onDelete={() => attention.deleteEverything().then((it) => it.deleted)}
          onDeleted={() => onDeleted(guide.everythingDeleted)}
        />
      ) : null}
    </>
  );
}

/**
 * The first press asks and the confirm button takes the focus, described by the question; Avbryt gives it back, as when
 * the phone is disconnected (settings-panel.tsx).
 */
export function ConfirmDelete({
  label,
  question,
  labels,
  locale,
  onDelete,
  onDeleted,
}: {
  label: string;
  question: readonly (string | undefined)[];
  labels: Pick<AttentionLabels, "deleteConfirm" | "cancel" | "deleteFailed">;
  locale: AppLocale;
  /** False, or a rejection, when not all of it could be deleted. */
  onDelete: () => Promise<boolean>;
  onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const questionId = useId();
  useEffect(() => {
    if (confirming) confirm.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      opener.current?.focus();
    }
  }, [confirming]);

  function close() {
    restoreFocus.current = true;
    setConfirming(false);
  }

  function remove() {
    if (busy) return;
    setBusy(true);
    const refused = () => {
      setBusy(false);
      setFailed(true);
      close();
    };
    onDelete().then((deleted) => {
      if (!deleted) return refused();
      setBusy(false);
      setConfirming(false);
      onDeleted();
    }, refused);
  }

  return (
    <>
      {confirming ? (
        <div className="mobile-settings__confirm mobile-attention__confirm">
          <div id={questionId} className="mobile-settings__question">
            {question.map((line) =>
              line ? (
                <p key={line} className="mobile-settings__text">
                  {line}
                </p>
              ) : null,
            )}
          </div>
          <div className="mobile-settings__actions">
            <button
              ref={confirm}
              type="button"
              className="sk-btn sk-btn--danger mobile-settings__unpair"
              aria-describedby={questionId}
              aria-disabled={busy || undefined}
              aria-busy={busy || undefined}
              onClick={remove}
            >
              {labels.deleteConfirm}
            </button>
            <Button
              variant="quiet"
              aria-disabled={busy || undefined}
              onClick={() => {
                if (!busy) close();
              }}
            >
              {labels.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mobile-settings__actions">
          <button
            ref={opener}
            type="button"
            className="sk-btn sk-btn--secondary mobile-settings__unpair-open"
            onClick={() => {
              setFailed(false);
              setConfirming(true);
            }}
          >
            {label}
          </button>
        </div>
      )}
      {failed ? (
        <ErrorNotice
          locale={locale}
          message={labels.deleteFailed}
          placement="row"
        />
      ) : null}
    </>
  );
}
