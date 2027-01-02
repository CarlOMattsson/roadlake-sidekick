import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { fillLabel } from "../agenda/agenda-undo";
import { workStatusLabel, type WorkLabels } from "../shared/labels";
import { RecordMeta } from "../shared/record-meta";
import { WaitingMeta } from "../shared/waiting-meta";
import { boardLabelsFor } from "./board-labels";
import {
  RowMenuButton,
  menuButtonOf,
  rowMenuHandlers,
  rowMenuHint,
} from "../shared/row-menu";
import { frameFor, recordOfItem } from "../shared/work-items";
import { useRecordRow } from "../../mcp-apps/ui/split-layout";
import { TaskMark } from "../../mcp-apps/task-marks";
import { OpenChevron } from "../tasks/task-detail-controls";
import {
  TASK_STATUSES,
  domainAccentOf,
  type TaskStatusValue,
  type WorkFrame,
  type WorkItemRecord,
} from "../transport/transport";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import { MarkedTitle } from "../../mcp-apps/ui/marked-title";
import { heldOff } from "../shared/held-off";

/* In the columns layout the handle is the only part that stops the browser from scrolling; the card body still scrolls. */
const handleStyle: CSSProperties = { touchAction: "none", userSelect: "none" };
const draggingStyle: CSSProperties = { opacity: 0.5 };

/**
 * A record's title as a button when it opens a frame, otherwise as plain text. With `hint` the row has quick
 * choices behind a long press or Shift+F10 (designsystem §3 "Snabbval"), and the title says so.
 */
export function RecordTitle({
  item,
  disabled = false,
  held = false,
  onOpen,
  hint,
  locale,
}: {
  item: WorkItemRecord;
  /** The record cannot be opened from here any more. */
  disabled?: boolean;
  /** The list reads again: see `heldOff`. */
  held?: boolean;
  onOpen: (frame: WorkFrame) => void;
  hint?: string;
  /** The language of the top-priority mark's hidden word. */
  locale: string;
}) {
  const target = frameFor(item);
  const title = (
    <MarkedTitle tier={item.priority_tier} locale={locale}>
      {item.title}
    </MarkedTitle>
  );
  if (!target) return <p className="work-card-title">{title}</p>;
  return (
    <button
      type="button"
      disabled={disabled}
      {...heldOff(held)}
      // The whole title, also where the row clamps it (one line while the row's menu is open at large text). A marked
      // title has no label: its name comes from its content, which starts with the mark's hidden word.
      aria-label={item.priority_tier === "top" ? undefined : item.title}
      data-sk-open=""
      aria-keyshortcuts={hint && "Shift+F10"}
      {...{ "aria-description": hint }}
      onClick={() => onOpen(target)}
    >
      {title}
    </button>
  );
}

/** The drag handle's handlers for one card; see `handleFor` in BoardView. */
type DragHandle = {
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

/** Window event: a card opened its ⋯ group. The detail is that card's id; the others close theirs. */
const MENU_OPENED = "sidekick-work-card-menu-opened";

/**
 * One record on the board: its status glyph, title, meta line and, for a Task, its quick choices. In "columns" the
 * Task's glyph is the drag handle, and a tap on it (a press released before it becomes a drag) marks the Task done. In
 * "single" (a narrow phone) the glyph is a done toggle with no drag. The row has
 * no ⋯ (designsystem §3 "Snabbval"): a long press, Shift+F10 or the menu key opens a group inside the card with
 * the four statuses and, when `onReorder` is given, Flytta upp and Flytta ned. `undo` takes the meta line's place
 * while the last change of this card can be undone (`completed` with `undo`).
 */
export function BoardCard({
  item,
  labels: t,
  disabled,
  dragging,
  layout = "columns",
  onOpen,
  onMove,
  onToggleDone,
  onReorder,
  canMoveUp = true,
  canMoveDown = true,
  drag,
  now = new Date(),
  undo,
  queued = false,
  busy = false,
}: {
  item: WorkItemRecord;
  labels: WorkLabels;
  disabled: boolean;
  dragging: boolean;
  /** "columns" keeps the drag handle; "single" makes the glyph a done toggle, with no drag. */
  layout?: "columns" | "single";
  onOpen: (frame: WorkFrame) => void;
  /** Writes the Task's status when a status is picked in the group. */
  onMove: (card: WorkItemRecord, to: TaskStatusValue) => void;
  /** The glyph in "single" calls it; the caller decides the target status. */
  onToggleDone?: (card: WorkItemRecord) => void;
  /** Moves the Task one place in its column: -1 up, 1 down. Without it the reorder buttons are not shown. */
  onReorder?: (card: WorkItemRecord, step: -1 | 1) => void;
  /** False at the top of the column; the up button is then disabled. */
  canMoveUp?: boolean;
  /** False at the bottom of the column; the down button is then disabled. */
  canMoveDown?: boolean;
  /** The drag handle's handlers; only the "columns" layout has a handle. */
  drag?: DragHandle;
  /** The instant the due date is measured from; defaults to the current time. */
  now?: Date;
  /** The Undo line of this card's last change, shown instead of the meta line. */
  undo?: ReactNode;
  /** A tap of this card waits behind its running write: the card says so. */
  queued?: boolean;
  /** A write of this card is running or waiting. */
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const menuId = useId();
  const accent = domainAccentOf(item.domain_accent);
  const single = layout === "single";
  const task = item.kind === "task";
  const b = boardLabelsFor(t.dateLocale);
  // Only one group is open at a time: opening this one tells every other card to close its group.
  useEffect(() => {
    if (!open) return;
    function closeIfOther(event: Event) {
      if ((event as CustomEvent<string>).detail !== menuId) setOpen(false);
    }
    window.addEventListener(MENU_OPENED, closeIfOther);
    window.dispatchEvent(new CustomEvent(MENU_OPENED, { detail: menuId }));
    return () => window.removeEventListener(MENU_OPENED, closeIfOther);
  }, [open, menuId]);
  /** Opens or closes the group; closing hands focus back to the title, where the keys opened it. */
  function show(next: boolean) {
    setOpen(next);
    if (!next)
      (
        menuButtonOf(row.current) ??
        row.current?.querySelector<HTMLElement>(".work-card-head > :last-child")
      )?.focus();
  }
  function pick(to: TaskStatusValue) {
    // The status the Task already has is shown as pressed, and picking it does nothing.
    if (to === item.status) return;
    // The chosen button unmounts with the menu: focus goes to the hidden menu button or the row's own control first
    //, the same as closing the menu does.
    show(false);
    onMove(item, to);
  }
  // The card of the Task open in the drawer is the chosen one, and takes the focus back when the drawer closes.
  const recordRow = useRecordRow(recordOfItem(item));
  const doneLabel = fillLabel(
    item.status === "completed" ? t.agendaReopen : t.agendaComplete,
    { title: item.title },
  );
  return (
    <li
      ref={row}
      className={accent ? "work-card work-accent" : "work-card"}
      // While Ångra shows: the ring is filled, the title in text-2 and › hidden by CSS.
      data-undo={undo ? "on" : undefined}
      data-card-id={item.id}
      {...recordRow}
      data-accent={accent ?? undefined}
      aria-busy={busy ? true : undefined}
      style={dragging ? draggingStyle : undefined}
      // eslint-disable-next-line react-hooks/refs -- the handlers only touch the menu state when the user presses or holds, not during render.
      {...(task ? rowMenuHandlers(open, show) : {})}
    >
      <div className="work-card-head">
        {task && single && (
          <button
            type="button"
            className="work-card-done"
            disabled={!onToggleDone}
            {...heldOff(disabled)}
            aria-label={doneLabel}
            onClick={() => onToggleDone?.(item)}
          >
            {/* The button's label names the action, so the glyph is hidden from AT. */}
            <StatusGlyph kind="task" status={item.status} />
          </button>
        )}
        {task && !single && (
          <button
            type="button"
            className="work-drag-handle"
            {...heldOff(disabled)}
            aria-label={b.dragTaskFor(item.title)}
            title={b.dragTaskFor(item.title)}
            aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight"
            style={handleStyle}
            onPointerDown={drag?.onPointerDown}
            onPointerMove={drag?.onPointerMove}
            onPointerUp={drag?.onPointerUp}
            onPointerCancel={drag?.onPointerCancel}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={drag?.onKeyDown}
          >
            {/* The glyph is the grip: the button's label names the drag, so the glyph is hidden from AT. */}
            <StatusGlyph kind="task" status={item.status} />
          </button>
        )}
        {/* A Project (it cannot be dragged): its glyph in the lead, so the title and the meta line keep the other
            cards' x. */}
        {item.kind === "project" && (
          <span className="work-card-glyph">
            <StatusGlyph
              kind={item.kind}
              status={item.status}
              label={workStatusLabel(t, item.status)}
            />
          </span>
        )}
        <RecordTitle
          item={item}
          held={disabled}
          onOpen={onOpen}
          hint={task ? rowMenuHint(t) : undefined}
          locale={t.dateLocale}
        />
      </div>
      {/* The single layout's rows end in › like every row that opens a view (§3, Chevronregeln); Ångra takes its
          place. */}
      {single && !undo && <OpenChevron />}
      {undo ?? (
        <>
          <RecordMeta item={item} labels={t} now={now} inStatus />
          <WaitingMeta item={item} now={now} dateLocale={t.dateLocale} />
        </>
      )}
      {queued && <span className="sk-queued">{t.queued}</span>}
      {open && (
        <div
          className="work-card-actions"
          role="group"
          aria-label={b.moveListFor(item.title)}
        >
          <div className="work-card-choices">
            {TASK_STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                {...heldOff(disabled)}
                aria-pressed={status === item.status}
                onClick={() => pick(status)}
              >
                {workStatusLabel(t, status)}
              </button>
            ))}
          </div>
          {onReorder && (
            <div className="work-card-order">
              <button
                type="button"
                disabled={!canMoveUp}
                {...heldOff(disabled)}
                onClick={() => onReorder(item, -1)}
              >
                {b.moveUp}
              </button>
              <button
                type="button"
                disabled={!canMoveDown}
                {...heldOff(disabled)}
                onClick={() => onReorder(item, 1)}
              >
                {b.moveDown}
              </button>
            </div>
          )}
        </div>
      )}
      {task && (
        <RowMenuButton
          label={t.rowMenuButton(item.title)}
          open={() => show(true)}
          firstChoice=".work-card-choices button"
        />
      )}
      {task && <TaskMark task={item} />}
    </li>
  );
}
