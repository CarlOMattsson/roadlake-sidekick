import { Fragment, useId, useState, type ReactNode } from "react";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { OpenLink } from "../mcp-apps/ui/open-link";
import { ConfirmationNote } from "../mcp-apps/ui/confirmation-note";
import {
  confirmationRefusalOf,
  confirmationText,
  type ConfirmationRefusal,
} from "../mcp-apps/ui/confirmation-text";
import { ErrorNotice } from "../mcp-apps/ui/states";
import type { ControlLabels } from "./labels";
import type { WriteFailure } from "./transport";

/** Rows an inline card lists before the rest is behind its open link. The card never scrolls. */
export const INLINE_ROWS = 3;

/** A failed write under the heading or in its row, with `retry` when the failed write can be repeated. */
export type Notice = {
  text: string;
  retry?: (() => void) | undefined;
  /** Set when the phone's own confirmation gave no yes: not a failure, so it is told in the neutral note. */
  refusal?: ConfirmationRefusal | undefined;
};

/**
 * What a write says when the phone's own confirmation did not give a yes (the owner declined, or the phone has no screen
 * lock). Nothing was sent, so there is no retry; undefined for any other failure. The `text` is the refusal's sentence
 * (`NoticeLine` draws it with `ConfirmationNote`, which carries the refusal's tone).
 */
export function confirmationNotice(
  failure: WriteFailure,
  locale: string,
): Notice | undefined {
  const refusal = confirmationRefusalOf(failure);
  return refusal
    ? { text: confirmationText(refusal, locale), refusal }
    : undefined;
}

/**
 * A failure is the family's write error row (role="alert"); a refused confirmation is the neutral note (the owner's own
 * "no" is not a failure). A saved write is not a notice but a receipt (ui/receipt).
 */
export function NoticeLine({
  notice,
  locale,
}: {
  notice: Notice | undefined;
  locale: string;
}) {
  if (!notice) return null;
  if (notice.refusal)
    return <ConfirmationNote refusal={notice.refusal} locale={locale} />;
  return (
    <ErrorNotice
      placement="row"
      locale={locale}
      message={notice.text}
      onRetry={notice.retry}
    />
  );
}

/** Differences up to this many stand in the notice itself; more fold behind "Show 4 changes". */
const CHANGES_IN_PLACE = 3;

/**
 * A decision that did nothing because what it was about changed after the owner checked it. The title says what is
 * known first ("Inget raderades"), the body why, then each difference on a line of its own: in the notice while they
 * are few, else behind "Show 4 changes". It stands over what was read again, where the owner can ask once more.
 */
export function ChangedNotice({
  labels,
  title,
  body,
  lines,
}: {
  labels: Pick<ControlLabels, "showChange" | "hideChange">;
  title: string;
  body: string;
  /** The differences the read again shows; empty when it failed or showed none. */
  lines: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const inPlace = lines.length <= CHANGES_IN_PLACE;
  return (
    <div className="control-changed">
      <MessageBox severity="warning" title={title}>
        {body}
        {/* The notice's text is one paragraph: each difference on a line of its own in it. */}
        {inPlace
          ? lines.map((line, index) => (
              <Fragment key={index}>
                <br />
                {line}
              </Fragment>
            ))
          : null}
      </MessageBox>
      {!inPlace ? (
        <button
          type="button"
          className="sk-btn--secondary sk-btn--compact control-changed-toggle"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((was) => !was)}
        >
          {open ? labels.hideChange : labels.showChange(lines.length)}
        </button>
      ) : null}
      {!inPlace ? (
        <ul id={listId} className="control-changed-list" hidden={!open}>
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * One row: a title, a quiet second line, and at most one visible action at the end. The action is a
 * sibling of the text, never inside it, so the whole row is not a button. What a saved write did is not said in the
 * row but in the view's receipt bar.
 */
export function ControlRow({
  primary,
  secondary,
  action,
  stackedAction = false,
  quiet = false,
  note,
  below,
}: {
  primary: string;
  secondary?: string;
  /** A line of its own under the meta line, in the same quiet type: what holds for this row ("Kan bara återställas"). */
  note?: string;
  action?: ReactNode;
  /** Several buttons: the action stands under the text, side by side, not in the end column that fits one word. */
  stackedAction?: boolean;
  /** A row that is over (a revoked or expired connection): its title in the muted colour, as the meta. */
  quiet?: boolean;
  /** Full-width content under the row's text and action (a confirmation, a panel). */
  below?: ReactNode;
}) {
  return (
    <li className={quiet ? "control-row control-row--quiet" : "control-row"}>
      <div className="control-row-text">
        <span className="control-row-primary">{primary}</span>
        {/* One meta line, cut with an ellipsis at its end; each "·" part is its own span. */}
        {secondary ? (
          <span className="control-row-secondary">
            {secondary.split(" · ").map((part, i) => (
              <Fragment key={i}>
                {i ? " " : null}
                <span>{i ? `· ${part}` : part}</span>
              </Fragment>
            ))}
          </span>
        ) : null}
        {note ? <span className="control-row-note">{note}</span> : null}
      </div>
      {action ? (
        <div
          className={
            stackedAction
              ? "control-row-action control-row-action--stacked"
              : "control-row-action"
          }
        >
          {action}
        </div>
      ) : null}
      {below ? <div className="control-row-below">{below}</div> : null}
    </li>
  );
}

/**
 * The rows of a list. With a `limit` (the inline card: INLINE_ROWS) only the first rows are listed and the rest is behind
 * the card's open link (`ViewOpenLink`); without one (the full view, or an inline card that cannot open) every row is
 * listed. The card never scrolls inside itself. `renderRow` builds one row.
 */
export function RowList<T>({
  items,
  keyOf,
  renderRow,
  label,
  limit,
  wrapMeta = true,
  divided = false,
}: {
  items: readonly T[];
  keyOf: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  label: string;
  limit?: number;
  /**
   * Break a row's meta line onto more lines instead of cutting it with an ellipsis (the default: what a row is and when
   * it was removed or changed are read whole at large text, never "borttagen 2 …"). `false` cuts it.
   */
  wrapMeta?: boolean;
  /** A thin line between the rows, for rows that carry their own buttons (Borttaget). */
  divided?: boolean;
}) {
  const shown = limit === undefined ? items : items.slice(0, limit);
  const classes = [
    "control-list",
    wrapMeta ? "control-list-wrap" : "",
    divided ? "control-list-divided" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <ul className={classes} aria-label={label}>
      {shown.map((item) => (
        <Fragment key={keyOf(item)}>{renderRow(item)}</Fragment>
      ))}
    </ul>
  );
}

/**
 * How many rows an inline card lists: INLINE_ROWS where the card can open the full view (so the rest is behind its
 * link), else all of them. The full view lists every row.
 */
export function rowLimit(
  full: boolean,
  onOpenFull: (() => void) | undefined,
): number | undefined {
  return !full && onOpenFull ? INLINE_ROWS : undefined;
}

/**
 * The inline card's one main link, last in the card: "Öppna Borttaget ›", then "· 4 till" for the rows it does not show.
 * Nothing in the full view or where the card has no way to open it.
 */
export function ViewOpenLink({
  labels,
  view,
  hidden = 0,
  moreRead = false,
  full,
  onOpenFull,
}: {
  labels: ControlLabels;
  view: keyof ControlLabels["views"] | "connections";
  /** Rows the card does not list. */
  hidden?: number;
  /** The server holds rows beyond the ones read, so `hidden` is "at least". */
  moreRead?: boolean;
  full: boolean;
  onOpenFull: (() => void) | undefined;
}) {
  if (full || !onOpenFull) return null;
  return (
    <OpenLink
      label={labels.openView(
        view === "connections" ? labels.connectionsTitle : labels.views[view],
      )}
      {...(hidden > 0 ? { more: labels.moreRows(hidden, moreRead) } : {})}
      onOpen={onOpenFull}
    />
  );
}
