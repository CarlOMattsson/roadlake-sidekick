import { useState } from "react";
import type { ShoppingLabels } from "../labels";
import type { ViewError } from "./use-shopping-read";
import type { ShoppingDetail, ShoppingItem } from "../transport";
import { MessageBox } from "../../mcp-apps/ui/message-box";
import { intoView, whenText } from "./helpers";

/**
 * The view's notices at its top: a failure the list cannot show on a row (a read, a batch add, an Ångra whose row is
 * gone), with "Try again", and a conflict on a row the list no longer has. A failure of a drawn row stays under that
 * row: a row gone from the list, or folded away under "Köpta" or past the card's budget, has its failure here instead.
 * The create field shows its own.
 */
export function ViewNotices({
  labels: t,
  error,
  conflict,
  undoFailure,
  items,
  drawnRows,
  detail,
  busy,
  onRetry,
}: {
  labels: ShoppingLabels;
  error: ViewError | null;
  conflict: { rowId: string | null } | null;
  /** A failed Ångra whose row is gone: its own words. */
  undoFailure: { id: string; message: string } | null;
  items: readonly ShoppingItem[];
  /** The ids of the rows the view draws now. */
  drawnRows: ReadonlySet<string>;
  detail?: ShoppingDetail;
  busy: boolean;
  onRetry: () => void;
}) {
  const viewError =
    error !== null &&
    error.rowId !== "add" &&
    (error.rowId === null || !drawnRows.has(error.rowId));
  const failedItem = error?.rowId
    ? items.find((item) => item.id === error.rowId)
    : undefined;
  const title =
    error?.rowId && undoFailure?.id === error.rowId
      ? undoFailure.message
      : failedItem && !error?.change
        ? error?.sending
          ? t.takeBackSending(failedItem.name)
          : error?.offline
            ? t.markOffline(failedItem.name, !failedItem.purchased)
            : t.markFailed(failedItem.name, !failedItem.purchased)
        : error?.offline
          ? t.offlineTitle
          : t.failedTitle;
  return (
    <>
      {viewError && (
        <div ref={intoView}>
          <MessageBox
            severity="error"
            title={title}
            action={{ label: t.retry, busy, onClick: onRetry }}
          />
        </div>
      )}
      {conflict &&
        !detail?.items.some((item) => item.id === conflict.rowId) && (
          <div ref={intoView}>
            <MessageBox severity="warning" title={t.conflictTitle}>
              {t.conflictText}
            </MessageBox>
          </div>
        )}
    </>
  );
}

/**
 * The offline copy: the list as it was last read, said with its day and time (the phone had no answer), and what still
 * works. When changes already waited as the copy was read, the progress line counts them and the box keeps to its title.
 * The box does not change while the copy stands, so the first tick moves nothing under it.
 */
export function OfflineCopy({
  copiedAt,
  ...note
}: Omit<CopyNoteProps, "copiedAt"> & {
  /** When the copy was read from the server (epoch millis), or null for a list the server answered. */
  copiedAt: number | null;
}) {
  return copiedAt === null ? null : (
    <CopyNote key={copiedAt} copiedAt={copiedAt} {...note} />
  );
}

type CopyNoteProps = {
  labels: ShoppingLabels;
  copiedAt: number;
  waitingCount: number;
};

function CopyNote({ labels: t, copiedAt, waitingCount }: CopyNoteProps) {
  const [hint] = useState(waitingCount === 0);
  return (
    <MessageBox
      severity="info"
      className="shopping-offline"
      title={t.offlineCopy(whenText(new Date(copiedAt).toISOString(), t))}
    >
      {hint ? t.offlineHint : undefined}
    </MessageBox>
  );
}
