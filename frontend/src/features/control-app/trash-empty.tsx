/**
 * Deleting for good from the trash, beside the view (trash-view.tsx): the questions before one Task or every Task goes,
 * and what is said when the trash changed after the owner checked it.
 */
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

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
 * The question before emptying: how many Tasks go and, while the whole list is read, which by title; then, in weight,
 * that it cannot be undone; then what may stay after all (a Task with Steps or links left, which only the server knows)
 * and what else stays. The red button names no count, so it promises nothing the server may not do.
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
  return (
    <ConfirmErase
      question={labels.emptyQuestion(tasks.length, list.has_more)}
      titles={
        list.has_more
          ? undefined
          : tasks.map((row) => row.label ?? labels.hiddenTitle)
      }
      moreTitles={labels.emptyMoreTitles}
      final={labels.emptyFinal}
      detail={labels.emptyDetail(emptyScopeText(list, labels))}
      note={labels.confirmOnPhone}
      yes={erasing ? labels.erasing : labels.emptyYes}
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

/** Differences up to this many stand in the notice itself; more fold behind "Show 4 changes". */
const CHANGES_IN_PLACE = 3;

/**
 * Emptying removed nothing because the trash changed after the owner checked it (the server's `trash_changed`, or the
 * first page read again). It says so first ("Nothing was deleted"), then which Tasks differ from the ones the question
 * named: in the notice while they are few, else behind "Show 4 changes". It stands over the list, which shows the trash
 * as it is now, and the emptying button asks again over that.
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
  const inPlace = lines.length <= CHANGES_IN_PLACE;
  return (
    <div className="control-changed">
      <MessageBox severity="warning" title={labels.emptyChangedTitle}>
        {labels.emptyChangedBody}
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

/** The titles of the asked Tasks that the list read after emptying still holds; undefined when that read failed. */
export function stayedTitles(
  asked: readonly TrashItem[],
  fresh: TrashList | undefined,
  labels: Pick<ControlLabels, "hiddenTitle">,
): string[] | undefined {
  if (!fresh) return undefined;
  const left = new Set(fresh.items.map((row) => row.id));
  return asked
    .filter((row) => left.has(row.id))
    .map((row) => row.label ?? labels.hiddenTitle);
}

/**
 * The focus around emptying. An emptying that removed nothing puts its outcome (`changedRef`, over the list) in focus.
 * The emptying button gives way to its question, so a cancel (`refocusEmpty`) focuses it once it is drawn again.
 */
export function useEmptyFocus(changed: unknown, confirming: unknown) {
  const changedRef = useRef<HTMLDivElement>(null);
  const emptyButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!changed) return;
    const node = changedRef.current;
    node?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a real WebView does.
    node?.scrollIntoView?.({ block: "nearest" });
  }, [changed]);
  useEffect(() => {
    if (confirming !== null || !refocus.current) return;
    refocus.current = false;
    emptyButton.current?.focus();
  }, [confirming]);
  return {
    changedRef,
    emptyButton,
    refocusEmpty: () => {
      refocus.current = true;
    },
  };
}

/**
 * The foot of the list that empties the trash: its button ("Töm papperskorgen" when every record is a Task, else how many
 * Tasks go, so it never promises more than the server removes) and, while it is asked, the question in the button's
 * place, so the same words are not said three times. `children`: a failure of the last emptying, under it.
 */
export function EmptyFoot({
  labels,
  list,
  tasks,
  whole,
  asking,
  busy,
  held,
  erasing,
  buttonRef,
  onAsk,
  onYes,
  onNo,
  children,
}: {
  labels: ControlLabels;
  list: TrashList;
  tasks: readonly TrashItem[];
  whole: boolean;
  asking: boolean;
  /** A write is on its way: the question waits. */
  busy: boolean;
  /** Another write or question stands: the button waits. */
  held: boolean;
  erasing: boolean;
  buttonRef: Ref<HTMLButtonElement>;
  onAsk: () => void;
  onYes: () => void;
  onNo: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="control-empty-trash">
      {asking ? (
        <EmptyQuestion
          labels={labels}
          list={list}
          tasks={tasks}
          busy={busy}
          erasing={erasing}
          onYes={onYes}
          onNo={onNo}
        />
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className="sk-btn--secondary sk-btn--compact control-erase-btn"
          disabled={held}
          onClick={onAsk}
        >
          {whole
            ? labels.emptyTrash
            : labels.emptyTasks(tasks.length, list.has_more)}
        </button>
      )}
      {children}
    </div>
  );
}
