import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { copyTime } from "../mcp-apps/app-timezone";
import { BackHeader } from "../mcp-apps/ui/back-header";
import { ChevronRightIcon, MoreIcon } from "../mcp-apps/ui/icons";
import { Menu, MenuItem, menuButtonKeys } from "../mcp-apps/ui/menu";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { DraftDiff } from "./draft-diff";
import {
  draftForm,
  saveLine,
  type DraftForm,
  type ServerDraft,
} from "./draft-state";
import type { CommunicationsLabels } from "./labels";
import type { DraftEditorApi } from "./use-draft-editor";

/** When the draft was written, in the owner's clock: the time today, else the short date and the time. */
function writtenAt(draft: ServerDraft, labels: CommunicationsLabels): string {
  const at = Date.parse(draft.updatedAt);
  return Number.isNaN(at) ? "" : copyTime(at, labels.dateLocale);
}

/** "Claude wrote 09:12" on the card, "Claude wrote last at 09:12" under the heading; the time left out when unknown. */
function whoWrote(
  draft: ServerDraft,
  labels: CommunicationsLabels,
  words: CommunicationsLabels["wrote"],
): string {
  const time = writtenAt(draft, labels);
  const said = words[draft.lastEditedBy](time);
  return time ? said : said.trimEnd();
}

function TickGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m3 8.5 3.25 3.25L13 5" />
    </svg>
  );
}

function LockGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function WarnGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M8 2.5 14.5 13.5h-13Z" />
      <path d="M8 6.5v3M8 11.5v.01" />
    </svg>
  );
}

/**
 * The glyph before the card's state (design 2.6). A draft has none; ready to review has the tick. The last three are
 * phase 2's (send approval, ADR-015): reserved, and no draft is in them today.
 */
const FORM_GLYPH: Record<DraftForm, (() => ReactNode) | null> = {
  draft: null,
  ready: TickGlyph,
  approved: LockGlyph,
  sent: TickGlyph,
  uncertain: WarnGlyph,
};

/**
 * The reply draft as a card in the matter (design 2.5, one column): the surface that tells the text that can leave
 * Sidekick from the text about the matter. The recipient always stands over the text, the text in three lines, and the
 * foot says its state and who wrote last ("**Ready to review** · Claude wrote 09:12 ›"). The whole card opens the
 * draft; it has no button of its own.
 */
export function DraftCard({
  labels,
  draft,
  onOpen,
}: {
  labels: CommunicationsLabels;
  draft: ServerDraft;
  onOpen: () => void;
}) {
  const form = draftForm(draft.state);
  const Glyph = FORM_GLYPH[form];
  const recipient = draft.label.trim();
  // Only today's forms have words; phase 2's come with the data that names them.
  const word =
    form === "draft" || form === "ready" ? labels.draftForms[form] : null;
  return (
    <button
      type="button"
      className="comm-paper comm-draft-card"
      data-form={form}
      onClick={onOpen}
    >
      <span className="comm-hidden">{labels.draft}: </span>
      <span
        className={
          recipient ? "comm-paper__kick" : "comm-paper__kick comm-paper__none"
        }
      >
        {recipient ? labels.draftTo(recipient) : labels.draftNoRecipient}
      </span>
      <span className="comm-paper__body comm-paper__body--clamp">
        {draft.body.trim() ? draft.body : labels.draftNoText}
      </span>
      <span className="comm-paper__foot">
        {Glyph ? <Glyph /> : null}
        <span className="comm-paper__state">
          {word ? <strong>{word}</strong> : null}
          {word ? " · " : null}
          {whoWrote(draft, labels, labels.wrote)}
        </span>
        <ChevronRightIcon />
      </span>
    </button>
  );
}

/**
 * The reply draft of the open matter (design 2.5): where it goes and its text, saved by itself a moment after typing
 * stops, and the line under the text that says so. It is never sent from here (phase 1 has no sending). "Ready to
 * review" is a state Claude sets; the owner's own choices are tertiary ("Mark as ready", "Keep writing"), so the
 * matter's Resolved stays the one primary on the screen. Discarding is in ⋯, with the question it always had.
 *
 * When Claude changed the draft while the owner had unsaved text, both texts stand at once: the owner's, still
 * editable, with "Keep mine", and Claude's with the difference marked in it and "Take Claude's". The text on screen is
 * never replaced without that choice, and nothing reads as a failed save meanwhile: the write waits for a choice.
 */
export function DraftPane({
  labels,
  draft,
  onBack,
}: {
  labels: CommunicationsLabels;
  draft: DraftEditorApi;
  /** The phone's way back to the matter: the draft fills the screen, under a Back row. */
  onBack?: () => void;
}) {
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

  const server = editor.server;
  const has = server !== null || editor.dirty || started;
  const form = server ? draftForm(server.state) : "draft";
  const line = saveLine(editor);
  // During a conflict the recipient field shows only when the two recipients differ: the choice is about the text.
  const sameRecipient =
    conflict !== null && conflict.label.trim() === editor.label.trim();

  const more =
    server !== null ? (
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
      className="comm-draft"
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
        <p className="comm-draft__meta">
          {`${labels.draftForms[form === "ready" ? "ready" : "draft"]} · ${whoWrote(server, labels, labels.wroteLast)}`}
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
      {!has ? (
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
            <MessageBox severity="warning" title={labels.conflictTitle}>
              {labels.conflictBody}
            </MessageBox>
          ) : null}
          {conflict ? (
            <p className="comm-draft__lab" id={`${id}-mine`}>
              {labels.yourText}
            </p>
          ) : null}
          {sameRecipient ? null : (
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
          {line === "failed" ? (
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
          {conflict ? (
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
              {form === "ready" ? (
                <button
                  type="button"
                  className="sk-btn sk-btn--quiet sk-btn--compact"
                  disabled={editor.saving}
                  onClick={() => draft.save("editing")}
                >
                  {labels.backToEditing}
                </button>
              ) : (
                <button
                  type="button"
                  className="sk-btn sk-btn--quiet sk-btn--compact"
                  disabled={editor.saving || editor.body.trim() === ""}
                  onClick={() => draft.save("ready_for_review")}
                >
                  {labels.markReady}
                </button>
              )}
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
              {labels.draftNoSending}
            </p>
          )}
        </>
      )}
    </section>
  );
}
