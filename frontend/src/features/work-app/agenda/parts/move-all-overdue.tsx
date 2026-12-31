import { ArrowRightIcon } from "../../../mcp-apps/ui/icons";
import { MessageBox } from "../../../mcp-apps/ui/message-box";
import { errorLabelsFor } from "../../../mcp-apps/ui/states";
import type { WorkLabels } from "../../shared/labels";
import { shortTitle } from "../agenda-undo";
import type { MoveAllPartial } from "./use-agenda-bulk";
import { heldOff } from "../../shared/held-off";

/**
 * `moveAllOverdue` at the foot of the Overdue group. A tap moves at once and asks nothing first: the move can be undone,
 * so it follows the rule of direct action with Ångra (designsystem §0.6), and the receipt bar then says how many moved,
 * with Ångra. The voice mode's limit of three per confirmation belongs to Claude's voice mode, not to this button.
 * The label says which date it changes: a Task's own date, the follow-up of a Task overdue only by its follow-up, or,
 * when the group holds both, a second line with how many of each.
 */
export function MoveAllOverdue({
  labels: t,
  dates,
  followUps,
  disabled,
  onMove,
}: {
  labels: WorkLabels;
  /** The Tasks whose own due date moves. */
  dates: number;
  /** The Tasks overdue only by their follow-up: the follow-up moves, the due date stays. */
  followUps: number;
  disabled: boolean;
  onMove: () => void;
}) {
  const count = dates + followUps;
  const mixed = dates > 0 && followUps > 0;
  return (
    <button
      type="button"
      className="work-agenda-move-all sk-action-row"
      {...heldOff(disabled)}
      onClick={onMove}
    >
      <ArrowRightIcon />
      {mixed ? (
        <span className="work-agenda-move-all-text">
          <span>{t.moveAllOverdue(count)}</span>
          <span className="work-agenda-move-all-which">
            {t.moveAllWhich(dates, followUps)}
          </span>
        </span>
      ) : dates === 0 ? (
        t.moveAllFollowUps(followUps)
      ) : (
        t.moveAllOverdue(count)
      )}
    </button>
  );
}

/**
 * A move-all that stopped halfway, as one result in place of the button: the warning (not the receipt's tick) says how
 * many moved of how many and which did not, with Try again for those; under it, where the button stood, Ångra for the
 * ones that moved, named by their count. It stays until one of the two is used.
 */
export function MoveAllResult({
  labels: t,
  result,
  disabled,
  onRetry,
  onUndo,
}: {
  labels: WorkLabels;
  result: MoveAllPartial;
  disabled: boolean;
  onRetry: () => void;
  onUndo: () => void;
}) {
  const retry = errorLabelsFor(t.dateLocale);
  return (
    <div className="work-agenda-move-result">
      <MessageBox
        severity="warning"
        title={t.moveAllPartial(result.count, result.total)}
        action={{
          label: retry.retry,
          busyLabel: retry.retrying,
          busy: disabled,
          onClick: onRetry,
        }}
      >
        {result.first
          ? t.moveAllLeftOne(
              shortTitle(result.first.title),
              result.first.followUp,
            )
          : t.moveAllLeft(result.left)}
      </MessageBox>
      <button
        type="button"
        className="work-agenda-move-all work-agenda-move-undo sk-action-row"
        {...heldOff(disabled)}
        onClick={onUndo}
      >
        <ArrowRightIcon />
        {t.moveAllUndo(result.count)}
      </button>
    </div>
  );
}
