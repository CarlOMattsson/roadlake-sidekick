import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { PlusIcon } from "../mcp-apps/ui/icons";
import type { CommunicationsLabels } from "./labels";

/**
 * Where the matter stands, in Claude's or the owner's words (design 2026-12-01 §2.3.4): read text, three lines on a
 * phone with "Visa mer" when there is more, no heading and no standing text box. A tap on the text makes it a field
 * with Spara and Avbryt, and only then the advice "Med egna ord" shows. An empty note is the action row
 * "+ Lägg till anteckning". The text the owner typed and has not saved stays (`draft`, held by the caller) through a
 * write someone else got in first.
 */
export function MatterNote({
  note,
  labels,
  busy,
  draft,
  onDraft,
  onSave,
}: {
  note: string;
  labels: CommunicationsLabels;
  busy: boolean;
  /** The text being written; undefined while the note is read. */
  draft: string | undefined;
  onDraft: (text: string | undefined) => void;
  onSave: () => void;
}) {
  const m = labels.matterView;
  const id = useId();
  const text = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [whole, setWhole] = useState(false);
  const [clipped, setClipped] = useState(false);
  const editing = draft !== undefined;
  // "Visa mer" only when the three lines hold less than the note.
  useLayoutEffect(() => {
    const element = text.current;
    if (!element || whole) return;
    const measure = () =>
      setClipped(element.scrollHeight > element.clientHeight + 1);
    measure();
    const sizes =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    sizes?.observe(element);
    return () => sizes?.disconnect();
  }, [note, whole, editing]);
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  if (editing)
    return (
      <div className="comm-note-edit">
        <label className="comm-hidden" htmlFor={`${id}-text`}>
          {labels.note}
        </label>
        <textarea
          id={`${id}-text`}
          ref={field}
          className="comm-textarea"
          aria-describedby={`${id}-hint`}
          rows={4}
          maxLength={4000}
          value={draft}
          onChange={(event) => onDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onDraft(undefined);
            }
          }}
        />
        <p className="comm-hint" id={`${id}-hint`}>
          {labels.noteHint}
        </p>
        <div className="comm-actions">
          <button
            type="button"
            className="sk-btn sk-btn--secondary sk-btn--compact"
            disabled={busy || draft.trim() === note.trim()}
            onClick={onSave}
          >
            {busy ? labels.saving : labels.save}
          </button>
          <button
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact"
            disabled={busy}
            onClick={() => onDraft(undefined)}
          >
            {labels.cancel}
          </button>
        </div>
      </div>
    );
  if (!note)
    return (
      <button
        type="button"
        className="sk-action-row comm-action-row"
        disabled={busy}
        onClick={() => onDraft("")}
      >
        <PlusIcon />
        {m.addNote}
      </button>
    );
  return (
    <div className="comm-note">
      <button
        type="button"
        className="comm-note__text"
        aria-describedby={`${id}-edit`}
        disabled={busy}
        onClick={() => onDraft(note)}
      >
        <span
          ref={text}
          className={
            whole ? "comm-note__p" : "comm-note__p comm-note__p--clamp"
          }
        >
          {note}
        </span>
      </button>
      <span className="comm-hidden" id={`${id}-edit`}>
        {m.editNote}
      </span>
      {clipped || whole ? (
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact comm-note__more"
          aria-expanded={whole}
          onClick={() => setWhole(!whole)}
        >
          {whole ? m.showLess : m.showMore}
        </button>
      ) : null}
    </div>
  );
}

/**
 * The matter's title being edited (Redigera in ⋯, or a tap on the title): one field, Enter or Spara saves and Escape
 * or Avbryt leaves it as it was. Opening it puts the cursor in the field.
 */
export function TitleEdit({
  title,
  labels,
  busy,
  onTitle,
  onSave,
}: {
  title: string;
  labels: CommunicationsLabels;
  busy: boolean;
  onTitle: (text: string | undefined) => void;
  onSave: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  return (
    <div className="comm-title-edit">
      <label className="comm-hidden" htmlFor={`${id}-title`}>
        {labels.matterView.titleField}
      </label>
      <input
        id={`${id}-title`}
        ref={field}
        className="comm-title-edit__field"
        value={title}
        maxLength={200}
        enterKeyHint="done"
        onChange={(event) => onTitle(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (!busy && title.trim()) onSave();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            onTitle(undefined);
          }
        }}
      />
      <div className="comm-actions">
        <button
          type="button"
          className="sk-btn sk-btn--secondary sk-btn--compact"
          disabled={busy || title.trim() === ""}
          onClick={onSave}
        >
          {busy ? labels.saving : labels.save}
        </button>
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact"
          disabled={busy}
          onClick={() => onTitle(undefined)}
        >
          {labels.cancel}
        </button>
      </div>
    </div>
  );
}
