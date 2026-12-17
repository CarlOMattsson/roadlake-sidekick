import { useEffect, useId, useRef } from "react";

/**
 * The question before anything is removed for good, inline where the owner pressed the button. It takes the focus when
 * it opens, so a screen reader reads it and the buttons are next in order. Cancel comes first in the DOM, so Tab reaches
 * the safe button before the red one (the red one keeps its place on the left); Escape cancels too. While the removal
 * is on its way (`busy`) neither button answers.
 *
 * `subject` names the one record the question is about (its title, on its own line, so the owner can check it before
 * the phone's own question); `detail` says what the removal costs, a sentence a paragraph; `note` is a last, quiet line (the phone asks for its
 * lock next). Detail and note are part of the group's description. The box is neutral, not an error: the owner asked for
 * this, and only the red button is the destructive act. It scrolls itself into view, so a question opened low in a list
 * is read whole.
 */
export function ConfirmErase({
  question,
  subject,
  detail,
  note,
  yes,
  no,
  busy,
  onYes,
  onNo,
}: {
  question: string;
  subject?: string;
  /** One sentence, or several that each stand as a paragraph. */
  detail?: string | readonly string[];
  note?: string;
  yes: string;
  no: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const detailId = useId();
  const noteId = useId();
  const cancel = useRef(onNo);
  const waiting = useRef(busy);
  useEffect(() => {
    cancel.current = onNo;
    waiting.current = busy;
  }, [onNo, busy]);
  useEffect(() => {
    const node = root.current;
    if (!node) return undefined;
    node.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a real WebView does.
    node.scrollIntoView?.({ block: "nearest" });
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || waiting.current) return;
      event.stopPropagation();
      cancel.current();
    }
    node.addEventListener("keydown", onKey);
    return () => node.removeEventListener("keydown", onKey);
  }, []);
  // Each sentence of the detail is a paragraph of its own (what goes, what stays, that it cannot be undone).
  const lines =
    detail === undefined ? [] : typeof detail === "string" ? [detail] : detail;
  const described = [
    ...lines.map((_, index) => `${detailId}-${index}`),
    note ? noteId : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      ref={root}
      tabIndex={-1}
      role="group"
      aria-label={subject ? `${question} ${subject}` : question}
      aria-describedby={described || undefined}
      className="control-confirm"
    >
      <p className="control-confirm-title">{question}</p>
      {subject ? <p className="control-confirm-subject">{subject}</p> : null}
      {lines.map((line, index) => (
        <p
          key={index}
          id={`${detailId}-${index}`}
          className="control-confirm-detail"
        >
          {line}
        </p>
      ))}
      {note ? (
        <p id={noteId} className="control-confirm-note">
          {note}
        </p>
      ) : null}
      <div className="control-confirm-actions">
        <button
          type="button"
          className="sk-btn--secondary"
          disabled={busy}
          onClick={onNo}
        >
          {no}
        </button>
        <button
          type="button"
          className="sk-btn--danger control-confirm-yes"
          disabled={busy}
          onClick={onYes}
        >
          {yes}
        </button>
      </div>
    </div>
  );
}
