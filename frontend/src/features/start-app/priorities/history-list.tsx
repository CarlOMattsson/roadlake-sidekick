import { ErrorNotice, SkeletonRows } from "../../mcp-apps/ui/states";
import type { PrioritiesLabels } from "./labels";
import {
  TIERS,
  findEntry,
  isFull,
  periodText,
  type PrioritiesBoard,
  type PriorityHistoryEntry,
} from "./model";
import type { PrioritiesBoardState } from "./use-board";

/**
 * "Tidigare": the latest ended entries, each with the tier it stood in and its period ("Viktigast · 12 sep – 3 nov"),
 * and "Lägg tillbaka" while its tier has room and the entry is not on the board again.
 */
export function HistoryList({
  id,
  read,
  board,
  t,
  busy,
  canWrite,
  onRestore,
  onRetry,
}: {
  id: string;
  read: NonNullable<PrioritiesBoardState["history"]>;
  board: PrioritiesBoard;
  t: PrioritiesLabels;
  busy?: string;
  canWrite: boolean;
  onRestore: (entry: PriorityHistoryEntry) => void;
  onRetry: () => void;
}) {
  if (read.phase === "reading")
    return (
      <div id={id} className="prio-history" aria-busy="true">
        <SkeletonRows rows={2} glyph={false} />
      </div>
    );
  if (read.phase === "failed")
    return (
      <div id={id} className="prio-history">
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.historyFailed}
          onRetry={onRetry}
        />
      </div>
    );
  const now = new Date();
  // An entry moved to another tier or relinked stands on the board again under its new row: "Tidigare" lists what ended.
  const shown = read.value.filter((entry) => !findEntry(board, entry.id));
  if (shown.length === 0)
    return (
      <div id={id} className="prio-history">
        <p className="prio-history__empty">{t.historyEmpty}</p>
      </div>
    );
  const onBoard = new Set(
    TIERS.flatMap((tier) => board[tier].map((entry) => entry.title)),
  );
  return (
    <ul id={id} className="prio-history" aria-label={t.history}>
      {shown.map((entry) => {
        const back =
          canWrite && !isFull(board, entry.tier) && !onBoard.has(entry.title);
        return (
          <li key={entry.id} className="prio-history__row">
            <span className="prio-history__text">
              <span className="prio-history__title">{entry.title}</span>
              <span className="prio-history__meta">
                {`${t.tiers[entry.tier]} · ${periodText(entry.active_from, entry.active_until, t.dateLocale, now)}`}
              </span>
            </span>
            {back ? (
              <button
                type="button"
                className="sk-btn sk-btn--quiet sk-btn--compact"
                aria-label={t.restoreEntry(entry.title)}
                disabled={busy !== undefined}
                onClick={() => onRestore(entry)}
              >
                {t.restore}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
