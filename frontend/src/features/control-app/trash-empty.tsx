/**
 * Deleting for good from the trash, beside the view (trash-view.tsx): the questions before one Task or every Task goes,
 * and what is said when the trash changed after the owner checked it.
 */
import { useId, useState } from "react";

import { MessageBox } from "../mcp-apps/ui/message-box";
import { ConfirmErase } from "./confirm-erase";
import type { ControlLabels } from "./labels";
import { emptyScope, emptyScopeText } from "./trash-scope";
import type { TrashItem, TrashList } from "./transport";

/** The question before one Task goes for good: its title on a line of its own, and that it cannot be restored. */
export function EraseQuestion({
  labels,
  title,
  busy,
  erasing,
  onYes,
  onNo,
}: {
  labels: ControlLabels;
  title: string;
  busy: boolean;
  erasing: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <ConfirmErase
      question={labels.eraseQuestion}
      subject={title}
      detail={labels.eraseDetail}
      note={labels.confirmOnPhone}
      yes={erasing ? labels.erasing : labels.eraseYes}
      no={labels.eraseNo}
      busy={busy}
      onYes={onYes}
      onNo={onNo}
    />
  );
}

/**
 * The question before emptying: how many Tasks go and, while the whole list is read, which by title; what stays; that it
 * cannot be undone. The red button names the same set as the question.
 */
export function EmptyQuestion({
  labels,
  list,
  tasks,
  busy,
  erasing,
  onYes,
  onNo,
}: {
  labels: ControlLabels;
  list: TrashList;
  /** The Tasks emptying removes (`emptyScope`). */
  tasks: readonly TrashItem[];
  busy: boolean;
  /** The removal is on its way. */
  erasing: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const go = labels.emptyTasks(tasks.length, list.has_more);
  return (
    <ConfirmErase
      question={labels.emptyQuestion(tasks.length, list.has_more)}
      titles={
        list.has_more
          ? undefined
          : tasks.map((row) => row.label ?? labels.hiddenTitle)
      }
      moreTitles={labels.emptyMoreTitles}
      detail={labels.emptyDetail(emptyScopeText(list, labels))}
      note={labels.confirmOnPhone}
      yes={erasing ? labels.erasing : go}
      no={labels.eraseNo}
      busy={busy}
      onYes={onYes}
      onNo={onNo}
    />
  );
}

/** The Tasks emptying would remove now against the ones the question named: by title, in the list's order. */
export type TrashChange = {
  /** Named by the question, no longer in the trash (restored elsewhere, or removed). */
  gone: readonly string[];
  /** In the trash now, not named by the question. */
  added: readonly string[];
  /** Named by the question, and changed since (another version). */
  edited: readonly string[];
};

/**
 * What differs between the Tasks the owner was asked about and the Tasks of the list as it was read again; null when
 * the read failed or shows no difference. Only what that read shows can be named: a change past its first page is not,
 * so a Task missing from a read with more pages behind it is not said to be gone (it may sit on a later page).
 */
export function trashChange(
  asked: readonly TrashItem[],
  now: TrashList | undefined,
  labels: Pick<ControlLabels, "hiddenTitle">,
): TrashChange | null {
  if (!now) return null;
  const title = (row: TrashItem) => row.label ?? labels.hiddenTitle;
  const { tasks } = emptyScope(now);
  const fresh = new Map(tasks.map((row) => [row.id, row]));
  const named = new Set(asked.map((row) => row.id));
  const change = {
    gone: now.has_more
      ? []
      : asked.filter((row) => !fresh.has(row.id)).map(title),
    added: tasks.filter((row) => !named.has(row.id)).map(title),
    edited: asked
      .filter((row) => {
        const one = fresh.get(row.id);
        return one !== undefined && one.version !== row.version;
      })
      .map(title),
  };
  const any = change.gone.length + change.added.length + change.edited.length;
  return any > 0 ? change : null;
}

/**
 * Emptying removed nothing because the trash changed after the owner checked it (the server's `trash_changed`, or the
 * first page read again). It says so, and "Show the change" unfolds which Tasks differ from the ones the question named;
 * the list above already shows the trash as it is now, and the emptying button asks again over that.
 */
export function TrashChanged({
  labels,
  change,
}: {
  labels: ControlLabels;
  /** null when the read again failed, or showed no difference among the Tasks it holds. */
  change: TrashChange | null;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const lines = change
    ? [
        ...change.gone.map(labels.changeGone),
        ...change.added.map(labels.changeAdded),
        ...change.edited.map(labels.changeEdited),
      ]
    : [];
  return (
    <div className="control-changed">
      <MessageBox severity="warning" title={labels.emptyChangedTitle}>
        {labels.emptyChangedBody}
      </MessageBox>
      {lines.length > 0 ? (
        <button
          type="button"
          className="sk-btn--secondary sk-btn--compact control-changed-toggle"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((was) => !was)}
        >
          {open ? labels.hideChange : labels.showChange}
        </button>
      ) : null}
      {lines.length > 0 ? (
        <ul id={listId} className="control-changed-list" hidden={!open}>
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
