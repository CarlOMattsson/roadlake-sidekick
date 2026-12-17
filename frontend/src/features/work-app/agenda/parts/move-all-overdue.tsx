import { ArrowRightIcon } from "../../../mcp-apps/ui/icons";
import type { WorkLabels } from "../../shared/labels";

/**
 * `moveAllOverdue` at the foot of the Overdue group. A tap moves at once and asks nothing first: the move can be undone,
 * so it follows the rule of direct action with Ångra (designsystem §0.6), and the receipt bar then says how many moved,
 * with Ångra. The voice mode's limit of three per confirmation belongs to Claude's voice mode, not to this button.
 */
export function MoveAllOverdue({
  labels: t,
  count,
  disabled,
  onMove,
}: {
  labels: WorkLabels;
  count: number;
  disabled: boolean;
  onMove: () => void;
}) {
  return (
    <button
      type="button"
      className="work-agenda-move-all sk-action-row"
      disabled={disabled}
      onClick={onMove}
    >
      <ArrowRightIcon />
      {t.moveAllOverdue(count)}
    </button>
  );
}
