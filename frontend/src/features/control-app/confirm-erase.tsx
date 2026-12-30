import { useEffect, useId, useRef } from "react";

/** A paragraph of the detail: a sentence, or one case of several led by its own words in weight ("Byter du telefon?"). */
export type ConfirmLine = string | { lead: string; text: string };

/** The most titles the question lists; the rest are counted ("and 3 more"). */
const LISTED_TITLES = 5;

/**
 * The question before anything is removed for good, inline where the owner pressed the button. It takes the focus when
 * it opens, so a screen reader reads it and the buttons are next in order. Cancel comes first in the DOM, so Tab reaches
 * the safe button before the red one (the red one keeps its place on the left); Escape cancels too. While the removal
 * is on its way (`busy`) neither button answers.
 *
 * `subject` names the one record the question is about (its title, on its own line, so the owner can check it before
 * the phone's own question); `titles` names the records a question over several removes, the first few and how many
 * more (`moreTitles`), so the owner checks the very set the yes is about; `final` is the consequence that weighs most (it
 * cannot be undone), in weight right after them; `detail` says what else the removal means, a sentence a paragraph; `note` is a last, quiet line (the phone asks for its
 * lock next). Detail and note are part of the group's description. The box is neutral, not an error: the owner asked for
 * this, and only the red button is the destructive act. It scrolls itself into view, so a question opened low in a list
 * is read whole.
 */
export function ConfirmErase({
  question,
  subject,
  titles,
  moreTitles,
  final,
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
  /** The titles of what a question over several removes; absent when they are not all known. */
  titles?: readonly string[];
  moreTitles?: (count: number) => string;
  /** The weightiest consequence, said before the rest ("Det går inte att ångra."). */
  final?: string;
  /** One sentence, or several that each stand as a paragraph. */
  detail?: string | readonly ConfirmLine[];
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
  const titlesId = useId();
  const finalId = useId();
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
  const listed = titles?.slice(0, LISTED_TITLES) ?? [];
  const unlisted = (titles?.length ?? 0) - listed.length;
  const described = [
    listed.length > 0 ? titlesId : "",
    final ? finalId : "",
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
      data-key-layer=""
    >
      <p className="control-confirm-title">{question}</p>
      {subject ? <p className="control-confirm-subject">{subject}</p> : null}
      {listed.length > 0 ? (
        <ul id={titlesId} className="control-confirm-titles">
          {listed.map((title, index) => (
            <li key={index}>{title}</li>
          ))}
          {unlisted > 0 && moreTitles ? (
            <li className="control-confirm-more">{moreTitles(unlisted)}</li>
          ) : null}
        </ul>
      ) : null}
      {final ? (
        <p id={finalId} className="control-confirm-final">
          {final}
        </p>
      ) : null}
      {lines.map((line, index) => (
        <p
          key={index}
          id={`${detailId}-${index}`}
          className="control-confirm-detail"
        >
          {typeof line === "string" ? (
            line
          ) : (
            <>
              <strong>{line.lead}</strong> {line.text}
            </>
          )}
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
