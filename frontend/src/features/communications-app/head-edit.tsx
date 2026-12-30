import { useId } from "react";

import { MessageBox } from "../mcp-apps/ui/message-box";
import { breakable } from "./breakable";
import { writtenAt } from "./draft-status";
import type { CommunicationsLabels } from "./labels";
import type { ServerDraft } from "./server-draft";
import {
  hasSubject,
  recipientsIn,
  type HeadEditing,
  type HeadForm,
} from "./use-head-form";

/**
 * Who the reply goes to and its subject, as fields while the draft is written. A change withdraws an approval. When
 * Claude changed them while the owner did, both stand at once, as with the text (draft-pane.tsx): the owner's in the
 * fields with "Keep mine", then Claude's with "Take Claude's". Neither replaces the other without that choice.
 */
export function HeadEdit({
  draft,
  labels,
  form,
  busy,
  stale,
}: {
  draft: ServerDraft;
  labels: CommunicationsLabels;
  form: HeadForm;
  busy: boolean;
  /** The latest is being read: nothing is saved over what is not shown yet. */
  stale: boolean;
}) {
  const t = labels.approval;
  const fieldId = `${useId()}-to`;
  const { conflict, outcome } = form;
  const email = hasSubject(draft);
  const waits = busy || stale;
  return (
    <div className="comm-rewrite">
      {conflict ? (
        <MessageBox severity="warning" title={labels.conflictTitle}>
          {t.headConflict}
        </MessageBox>
      ) : null}
      <label className="comm-field" htmlFor={fieldId}>
        <span className="comm-field__label">{t.toEach}</span>
        <textarea
          id={fieldId}
          className="comm-textarea"
          rows={Math.max(2, draft.recipients.length)}
          autoCapitalize="none"
          spellCheck={false}
          readOnly={waits}
          value={form.to}
          onChange={(event) => form.type({ to: event.currentTarget.value })}
        />
      </label>
      {email ? (
        <label className="comm-field" htmlFor={`${fieldId}-subject`}>
          <span className="comm-field__label">{t.subject}</span>
          <input
            id={`${fieldId}-subject`}
            type="text"
            maxLength={300}
            readOnly={waits}
            value={form.subject}
            onChange={(event) =>
              form.type({ subject: event.currentTarget.value })
            }
          />
        </label>
      ) : null}
      {outcome === "failed" || (outcome === "stale" && !waits && !conflict) ? (
        <p className="comm-row-error" role="alert">
          {outcome === "failed" ? t.headFailed : t.headAgain}
        </p>
      ) : null}
      <div className={conflict ? "comm-rewrite__mine" : "comm-actions"}>
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={waits}
          onClick={form.save}
        >
          {conflict ? labels.keepMine : labels.save}
        </button>
        {conflict ? null : (
          <button
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact"
            disabled={busy}
            onClick={form.close}
          >
            {labels.cancel}
          </button>
        )}
      </div>
      {conflict ? (
        <div
          className="comm-draft__theirs"
          role="group"
          aria-labelledby={`${fieldId}-theirs`}
        >
          <p className="comm-draft__lab" id={`${fieldId}-theirs`}>
            {t.headTheirs(writtenAt(draft, labels))}
          </p>
          <div className="comm-paper comm-rewrite__theirs">
            <span className="comm-diff__tag">{t.to}</span>
            {draft.recipients.length > 0
              ? draft.recipients.map((one, at) => (
                  <bdi key={at}>{breakable(one)}</bdi>
                ))
              : labels.draftNoRecipient}
            {email ? (
              <>
                <span className="comm-diff__tag">{t.subject}</span>
                <bdi>{draft.subject ?? t.noSubject}</bdi>
              </>
            ) : null}
          </div>
          <div className="comm-draft__choice">
            <button
              type="button"
              className="sk-btn sk-btn--secondary sk-btn--compact"
              disabled={waits}
              onClick={form.close}
            >
              {labels.takeTheirs}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * What the owner had written for a draft that can no longer take it (another took its place, or it is on its way): said
 * where the draft stands, with the words themselves, until they put it aside. It holds nothing.
 */
export function LostHead({
  labels,
  lost,
}: {
  labels: CommunicationsLabels;
  lost: HeadEditing["lost"];
}) {
  const t = labels.approval;
  if (!lost) return null;
  return (
    <MessageBox
      severity="warning"
      title={t.headLost}
      action={{ label: t.headLostDismiss, onClick: lost.dismiss }}
    >
      {t.headLostBody}{" "}
      {breakable(
        [recipientsIn(lost.to).join(", "), lost.subject.trim()]
          .filter(Boolean)
          .join(" · "),
      )}
    </MessageBox>
  );
}
