import { useEffect, useId, useRef, useState } from "react";

import { BackHeader } from "../mcp-apps/ui/back-header";
import { ChevronRightIcon, MoreIcon } from "../mcp-apps/ui/icons";
import { holdsWrites, type UncertainWrite } from "../mcp-apps/uncertain-writes";
import { Menu, MenuItem, menuButtonKeys } from "../mcp-apps/ui/menu";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { DraftDiff } from "./draft-diff";
import { DraftFiles } from "./draft-files";
import { LetterHead } from "./draft-letter";
import { DraftNotices, type DraftSurroundings } from "./draft-notices";
import { DraftReview } from "./draft-review";
import { noticeParts, saveLine, type DraftEditor } from "./draft-state";
import { draftForm, isLocked, type ServerDraft } from "./server-draft";
import { DraftStatus, writtenAt } from "./draft-status";
import { fileChange } from "./file-change";
import { hiddenIn, removalOf, withoutHidden } from "./hidden-text";
import type { CommunicationsLabels } from "./labels";
import type { DraftEditorApi } from "./use-draft-editor";

/**
 * The reply draft as a card in the matter (design 2.5, one column): the surface that tells the text that can leave
 * Sidekick from the text about the matter. The recipient always stands over the text, the text in three lines, and the
 * foot says its state and who wrote last ("**To review** · Claude wrote 09:12 ›"), or how long an approval holds
 * and what became of the reply. The whole card opens the draft; it has no button of its own, so nothing is approved on
 * three lines of a text.
 */
export function DraftCard({
  labels,
  draft,
  notice,
  uncertain,
  onOpen,
}: {
  labels: CommunicationsLabels;
  draft: ServerDraft;
  /** An approval that ran out while this screen watched (DraftEditor.notice); one a change took the draft says itself. */
  notice?: DraftEditor["notice"];
  /** A decision about the reply whose answer was lost: the foot says so, and the card offers no review meanwhile. */
  uncertain?: UncertainWrite;
  onOpen: () => void;
}) {
  const [first, ...others] = draft.recipients;
  const ready = draftForm(draft.state) === "ready" && !holdsWrites(uncertain);
  // The name is enough on the card: the address stands in full where the reply is approved.
  const name = first?.replace(/(?<=\S)\s*<[^<>]*>$/, "");
  const recipient = name
    ? `${name}${others.length > 0 ? ` +${others.length}` : ""}`
    : draft.provider === null
      ? draft.label.trim()
      : "";
  // What the approval is about besides the text, while it is still ahead: that it becomes a draft, and that files go along.
  const ahead = ["draft", "ready", "approved"].includes(draftForm(draft.state))
    ? [
        draft.mode === "provider_draft"
          ? labels.mode[draft.mode].deliveryShort
          : null,
        draft.files.length > 0 ? labels.files.count(draft.files.length) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  return (
    <button
      type="button"
      className="comm-paper comm-draft-card"
      data-form={draftForm(draft.state)}
      onClick={onOpen}
    >
      <span className="comm-hidden">{labels.draft}: </span>
      <span
        className={
          recipient ? "comm-paper__kick" : "comm-paper__kick comm-paper__none"
        }
      >
        {recipient
          ? labels.draftTo(recipient)
          : draft.replyTarget
            ? labels.approval.toThread
            : labels.draftNoRecipient}
      </span>
      <span className="comm-paper__body comm-paper__body--clamp">
        {draft.erased
          ? labels.approval.textErased
          : draft.body.trim()
            ? draft.body
            : labels.draftNoText}
      </span>
      {ahead ? <span className="comm-paper__kick">{ahead}</span> : null}
      <span className="comm-paper__foot">
        <DraftStatus
          draft={draft}
          labels={labels}
          words={labels.wrote}
          notice={notice}
          uncertain={uncertain}
        />
        {ready ? null : <ChevronRightIcon />}
      </span>
      {/* A reply waiting for the owner is the matter's main business: the card says what a tap does. */}
      {ready ? (
        <span className="comm-paper__cta">
          {labels.reviewDraft}
          <ChevronRightIcon />
        </span>
      ) : null}
    </button>
  );
}

/**
 * The reply draft of the open matter (design 2.5): where it goes and its text, saved by itself a moment after typing
 * stops, and the line under the text that says so. It is never sent from here. "To review" is a state Claude sets
 * or the owner ("Mark as ready", tertiary); from then on the text is read, not written, and the owner decides about it
 * (draft-review.tsx) until they keep writing. Discarding is in ⋯, with the question it always had, while the server
 * still takes it.
 *
 * When Claude changed the draft while the owner had unsaved text, both texts stand at once: the owner's, still
 * editable, with "Keep mine", and Claude's with the difference marked in it and "Take Claude's". The text on screen is
 * never replaced without that choice, and nothing reads as a failed save meanwhile: the write waits for a choice.
 */
export function DraftPane({
  labels,
  draft,
  sent,
  onBack,
  ...around
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  /** The reply that was sent, shown while the matter has no open draft after it. */
  sent?: ServerDraft | null;
  /** The phone's way back to the matter: the draft fills the screen, under a Back row. */
  onBack?: () => void;
} & DraftSurroundings) {
  const id = useId();
  const editor = draft.editor;
  const [started, setStarted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  // The choice buttons leave with the conflict: the focus goes on to the text, not to nothing.
  const conflict = editor.conflict;
  const conflicted = conflict !== null;
  const wasConflicted = useRef(false);
  useEffect(() => {
    if (wasConflicted.current && !conflicted) bodyField.current?.focus();
    wasConflicted.current = conflicted;
  }, [conflicted]);
  // The question takes the focus on its safe answer; Keep gives it back to ⋯.
  useEffect(() => {
    if (asking) keepButton.current?.focus();
  }, [asking]);

  const open = editor.server;
  // Once the draft is there, what was started has become it: when it is sent, the sent reply is shown.
  if (open && started) setStarted(false);
  const has = open !== null || editor.dirty || started;
  // What is on screen: the open draft, or what was sent when nothing has been started after it.
  const server = open ?? (has ? null : (sent ?? null));
  const reviewed =
    server !== null &&
    !conflicted &&
    !editor.dirty &&
    draftForm(server.state) !== "draft"
      ? server
      : null;
  const line = saveLine(editor);
  const hidden = hiddenIn(editor.body);
  const removal = removalOf(editor.body);
  // During a conflict the recipient field shows only when the two recipients differ: the choice is about the text.
  const sameRecipient =
    conflict !== null && conflict.label.trim() === editor.label.trim();
  // The reply went on its way while the owner wrote: their text has nowhere to be saved any more.
  const locked = conflict !== null && isLocked(conflict.state);

  // When the state on screen changes under the owner's hand the control they used is gone: the focus goes to the text
  // when they chose to write, else to the line that says where the draft stands now.
  const status = useRef<HTMLParagraphElement>(null);
  const section = useRef<HTMLElement>(null);
  const inside = useRef(false);
  const writing = useRef(false);
  const shown = server?.state;
  useEffect(() => {
    if (section.current?.contains(document.activeElement)) return;
    if (!inside.current && !writing.current) return;
    const target = writing.current ? bodyField.current : status.current;
    writing.current = false;
    target?.focus();
  }, [shown, reviewed]);

  const discardable =
    open !== null && (!isLocked(open.state) || open.state === "failed");
  const more = discardable ? (
    <button
      ref={moreButton}
      type="button"
      className="sk-iconbtn"
      aria-label={labels.draftMore}
      aria-expanded={menuOpen}
      aria-controls={menuOpen ? `${id}-menu` : undefined}
      onClick={() => setMenuOpen(!menuOpen)}
      onKeyDown={menuButtonKeys(menuOpen, setMenuOpen)}
    >
      <MoreIcon />
    </button>
  ) : null;

  return (
    <section
      ref={section}
      className="comm-draft"
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={({ currentTarget, target }) => {
        // Looked at once the view has been drawn again: a control that was removed did not give the focus away.
        setTimeout(() => {
          if (target.isConnected)
            inside.current = currentTarget.contains(document.activeElement);
        });
      }}
      aria-labelledby={onBack ? undefined : `${id}-head`}
      aria-label={onBack ? labels.draft : undefined}
    >
      {onBack ? (
        <BackHeader
          label={labels.draftBack}
          onBack={onBack}
          title={labels.draft}
          actions={more}
        />
      ) : (
        <div className="comm-draft__head">
          <h3 className="comm-section__head" id={`${id}-head`}>
            {labels.draft}
          </h3>
          {more}
        </div>
      )}
      {server && !conflict ? (
        <p
          className="comm-draft__meta"
          ref={status}
          tabIndex={-1}
          role="status"
        >
          <DraftStatus
            draft={server}
            labels={labels}
            words={labels.wroteLast}
            notice={editor.notice}
            uncertain={draft.uncertain}
          />
        </p>
      ) : null}
      {menuOpen ? (
        <Menu
          id={`${id}-menu`}
          anchor={moreButton}
          onClose={() => setMenuOpen(false)}
        >
          <MenuItem
            label={labels.discard}
            danger
            disabled={editor.saving || conflicted}
            onChoose={() => {
              setMenuOpen(false);
              setAsking(true);
            }}
          />
        </Menu>
      ) : null}
      {asking ? (
        <div className="comm-ask" role="group" aria-label={labels.discard}>
          <p className="comm-hint">{labels.discardAsk}</p>
          <div className="comm-actions">
            <button
              type="button"
              className="sk-btn sk-btn--danger sk-btn--compact"
              onClick={() => {
                setAsking(false);
                setStarted(false);
                draft.save("cancelled");
              }}
            >
              {labels.discardYes}
            </button>
            <button
              ref={keepButton}
              type="button"
              className="sk-btn sk-btn--secondary sk-btn--compact"
              onClick={() => {
                setAsking(false);
                moreButton.current?.focus();
              }}
            >
              {labels.discardNo}
            </button>
          </div>
        </div>
      ) : null}
      {server && !conflict ? (
        <DraftNotices
          {...around}
          labels={labels}
          draft={draft}
          server={server}
        />
      ) : null}
      {reviewed ? (
        <DraftReview
          {...around}
          labels={labels}
          draft={draft}
          server={reviewed}
          onWrite={() => {
            writing.current = true;
            if (open) draft.save("editing");
            else setStarted(true);
          }}
          onDiscard={() => setAsking(true)}
        />
      ) : !has ? (
        <div className="comm-draft__none">
          <p className="comm-hint">{labels.noDraft}</p>
          <button
            type="button"
            className="sk-btn sk-btn--secondary sk-btn--compact"
            onClick={() => setStarted(true)}
          >
            {labels.writeDraft}
          </button>
        </div>
      ) : (
        <>
          {/* Each part keeps its place in both forms, so the text field the owner types in is never remounted. */}
          {conflict ? (
            <MessageBox
              severity="warning"
              title={
                locked ? labels.approval.lockedTitle : labels.conflictTitle
              }
            >
              {locked ? labels.approval.lockedBody : labels.conflictBody}
            </MessageBox>
          ) : null}
          {conflict ? (
            <p className="comm-draft__lab" id={`${id}-mine`}>
              {labels.yourText}
            </p>
          ) : null}
          {sameRecipient ? null : open?.provider ? (
            // Once a service is named the reply goes to its recipients, not to a label: Claude changes them.
            <LetterHead
              draft={open}
              item={around.item}
              labels={labels}
              onOpenLink={around.onOpenLink}
              changed={noticeParts(editor, open)}
            />
          ) : (
            <label className="comm-field" htmlFor={`${id}-to`}>
              <span className="comm-field__label">{labels.destination}</span>
              <input
                id={`${id}-to`}
                type="text"
                maxLength={120}
                placeholder={labels.destinationHint}
                value={editor.label}
                onChange={(event) =>
                  draft.type({ label: event.currentTarget.value })
                }
                onBlur={() => draft.save()}
              />
            </label>
          )}
          <label className="comm-field" htmlFor={`${id}-body`}>
            <span
              className={sameRecipient ? "comm-hidden" : "comm-field__label"}
            >
              {labels.body}
            </span>
            <textarea
              id={`${id}-body`}
              className="comm-textarea comm-draft__body"
              data-draft-body=""
              data-conflict={conflicted ? "" : undefined}
              aria-describedby={conflicted ? `${id}-mine` : undefined}
              ref={bodyField}
              rows={conflicted ? 3 : 8}
              maxLength={10000}
              value={editor.body}
              onChange={(event) =>
                draft.type({ body: event.currentTarget.value })
              }
              onBlur={() => draft.save()}
            />
          </label>
          {open && !conflict && open.files.length > 0 ? (
            <div className="comm-draft__files">
              <DraftFiles
                files={open.files}
                labels={labels}
                changed={fileChange(editor, open)}
                marked={noticeParts(editor, open).includes("files")}
              />
              <p className="comm-hint">{labels.files.changeThem}</p>
            </div>
          ) : null}
          {hidden.length > 0 && !locked ? (
            <MessageBox
              severity="warning"
              title={labels.approval.hidden}
              action={{
                label: labels.approval.removeHidden,
                onClick: () => {
                  bodyField.current?.focus();
                  draft.type({ body: withoutHidden(editor.body) });
                },
              }}
            >
              {[
                labels.approval.hiddenWrite(hidden.join(", ")),
                removal.turns ? labels.approval.removalTurns : "",
                removal.breaks ? labels.approval.removalBreaks : "",
              ]
                .filter(Boolean)
                .join(" ")}
            </MessageBox>
          ) : line === "failed" ? (
            <p className="comm-row-error comm-draft__save" role="alert">
              {labels.saveFailed}{" "}
              <button
                type="button"
                className="sk-error-retry sk-error-retry--text"
                onClick={() => draft.save()}
              >
                {labels.retry}
              </button>
            </p>
          ) : conflict ? null : (
            <p className="comm-draft__save" aria-live="polite">
              {line === "saving"
                ? labels.saving
                : line === "unsaved"
                  ? labels.unsaved
                  : line === "saved"
                    ? labels.saved
                    : ""}
            </p>
          )}
          {locked ? null : conflict ? (
            <div className="comm-draft__choice">
              <button
                type="button"
                className="sk-btn sk-btn--secondary sk-btn--compact"
                onClick={draft.keepMine}
              >
                {labels.keepMine}
              </button>
            </div>
          ) : (
            <div className="comm-draft__actions">
              <button
                type="button"
                className="sk-btn sk-btn--quiet sk-btn--compact"
                disabled={
                  editor.saving ||
                  editor.body.trim() === "" ||
                  hidden.length > 0
                }
                onClick={() => draft.save("ready_for_review")}
              >
                {labels.markReady}
              </button>
            </div>
          )}
          {conflict ? (
            <div
              className="comm-draft__theirs"
              role="group"
              aria-labelledby={`${id}-theirs`}
            >
              <p className="comm-draft__lab" id={`${id}-theirs`}>
                {labels.theirsAt(writtenAt(conflict, labels))}
              </p>
              <DraftDiff
                labels={labels}
                mine={{ body: editor.body, label: editor.label }}
                theirs={conflict}
              />
              <div className="comm-draft__choice">
                <button
                  type="button"
                  className="sk-btn sk-btn--secondary sk-btn--compact"
                  onClick={draft.takeTheirs}
                >
                  {labels.takeTheirs}
                </button>
              </div>
            </div>
          ) : (
            <p className="comm-hint comm-draft__note">
              {labels.mode[open?.mode ?? "send"].note}
            </p>
          )}
        </>
      )}
    </section>
  );
}
