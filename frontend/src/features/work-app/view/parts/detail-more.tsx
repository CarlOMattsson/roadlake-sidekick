import type { RefObject } from "react";
import { menuButtonKeys } from "../../../mcp-apps/ui/menu";
import { MoreIcon } from "../../tasks/task-detail-controls";

/**
 * The ⋯ button of a detail view's Back row (a Task, Project, Process or Contact), the anchor of its `DetailMenu`.
 * `menuId` names the menu it opens; `disabled` while the record is being written or edited.
 */
export function DetailMoreButton({
  buttonRef,
  label,
  open,
  menuId,
  disabled = false,
  setOpen,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** The accessible name (`moreActions`). */
  label: string;
  open: boolean;
  menuId: string;
  disabled?: boolean;
  setOpen: (open: boolean) => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="sk-iconbtn work-detail-action"
      aria-label={label}
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      disabled={disabled}
      onClick={() => setOpen(!open)}
      onKeyDown={menuButtonKeys(open, setOpen)}
    >
      <MoreIcon />
    </button>
  );
}
