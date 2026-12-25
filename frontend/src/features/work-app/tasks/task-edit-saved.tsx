import type { WorkLabels } from "../shared/labels";
import { changedLabelsFor, type ChangedLabels } from "./task-changed-labels";

/**
 * Under a field that both the owner and someone else changed: the value that is saved now, that the owner's own replaces
 * it, and the button that takes the saved one instead. The field names it with `aria-describedby={id}`.
 */
export function SavedInstead({
  id,
  field,
  value,
  busy,
  onUse,
  labels: t,
}: {
  id: string;
  field: keyof ChangedLabels["saved"];
  /** The saved value in words; "" when it is empty. */
  value: string;
  busy: boolean;
  onUse: () => void;
  labels: WorkLabels;
}) {
  const words = changedLabelsFor(t.dateLocale).saved[field];
  return (
    <div className="work-edit-saved">
      <p id={id}>
        {words.now(value)} {words.replaces}
      </p>
      <button
        type="button"
        className="sk-btn--secondary sk-btn--compact"
        disabled={busy}
        onClick={onUse}
      >
        {words.use}
      </button>
    </div>
  );
}
