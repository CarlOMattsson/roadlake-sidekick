import { useState, type ReactNode } from "react";
import { AiStepMark } from "../../mcp-apps/ui/ai-step-mark";
import type { ReceiptState } from "../../mcp-apps/ui/receipt";
import { ChevronDownIcon } from "../../mcp-apps/ui/icons";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import { workStatusLabel, type WorkLabels } from "../shared/labels";
import { UndoMeta } from "../agenda/agenda-undo";
import { useAwaitingApproval } from "../ai/awaiting-approval";
import { RowControls } from "../shared/manage-controls";
import type { ManageLabels } from "../shared/manage-labels";
import { StepActions } from "../steps/step-actions";
import {
  RowMenuButton,
  RowMenuClose,
  rowMenuHandlers,
  rowMenuHint,
} from "../shared/row-menu";
import { stepActionsLabelsFor } from "../steps/step-actions-labels";
import type { StepUndo } from "../steps/steps-state";
import type { WorkStep, WorkTransport } from "../transport/transport";

/** The mark of a Step the host cannot tick: a dot for an open Step, a tick without a box for a done one. Not a control. */
function StepReadMark({ done, label }: { done: boolean; label: string }) {
  return (
    <svg
      className="sk-status-glyph work-step-mark"
      viewBox="0 0 16 16"
      focusable="false"
      role="img"
      aria-label={label}
      data-glyph={done ? "step-read-check" : "step-read-dot"}
    >
      {done ? (
        <path d="M4.2 8.4L6.9 11L11.8 5.4" />
      ) : (
        <circle cx={8} cy={8} r={1.75} />
      )}
    </svg>
  );
}

/**
 * Whether the owner's tick is the one thing a press on the Step's box would mean. Not while Claude runs the Step or
 * its result waits for review: that result has its own actions under the title, so the box would read as accepting
 * it. The Step then shows its state as a mark, not as a box.
 */
export function ownerCanTick(step: WorkStep): boolean {
  return !(
    step.performer === "ai" &&
    step.status !== "completed" &&
    (step.ai_status === "running" || step.ai_status === "to_review")
  );
}

/** Whether ticking the Step is the owner doing a Claude Step themselves: an open AI Step whose box can be ticked. */
export function ticksClaudeStep(step: WorkStep): boolean {
  return (
    step.performer === "ai" && step.status !== "completed" && ownerCanTick(step)
  );
}

/**
 * One Step of the list: the checkbox and the title, and the Step's Actions under the title. A long press (touch), a
 * right click, Shift+F10 or the menu key on the Step opens its menu (as Work's rows; the ⋯ is gone): one row of
 * buttons under the title, Up, Down and Archive, and × at its end, which closes it as Escape does. A Step that has
 * Actions says how many under its title; that count opens and closes the list.
 * The check says so to a screen reader (aria-keyshortcuts, aria-description). The menu stays open after a move, so
 * the focus rule keeps the moved row's Up or Down button.
 */
export function StepRow({
  step,
  index,
  count,
  listBusy,
  transport,
  labels: t,
  manage,
  onToggle,
  receipt,
  undo,
  onMove,
  onArchive,
  actions,
  onActionCount,
  marked = false,
  extra,
}: {
  step: WorkStep;
  index: number;
  count: number;
  listBusy: boolean;
  transport: WorkTransport;
  labels: WorkLabels;
  manage: ManageLabels;
  /** Absent: the Step is shown, not checked (the host cannot complete it). */
  onToggle?: (step: WorkStep) => void;
  /** The Task view's receipt bar: the Step's Actions confirm their ticks there. */
  receipt: ReceiptState;
  /** The check this row was just given: its meta line says `completed` or `stepReopened`; Ångra is in the receipt bar. */
  undo?: StepUndo;
  /** Absent: no Up and Down. */
  onMove?: (delta: -1 | 1) => void;
  /** Absent: no Archive. */
  onArchive?: () => void;
  /** False: no Actions under the Step (no count to open them). */
  actions: boolean;
  /** The Step's Actions were read or changed; `count` is how many are active and `done` how many of them are done. */
  onActionCount: (count: number, done: number) => void;
  /** True in a Task with AI Steps: a Claude Step's title ends in its mark ("Claude · granska resultatet"). */
  marked?: boolean;
  /** What the Task adds under the title (an AI Step's run to review); drawn before the Actions. */
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // The Step's Actions open from the count under its title; they stay open until that button closes them.
  const [actionsOpen, setActionsOpen] = useState(false);
  const hasMenu = Boolean(onMove || onArchive);
  // A Step known to have no Actions shows no count; while they are open the button stays, so archiving the last
  // Action does not take away the way to close them.
  const actionCount = step.action_count ?? 0;
  const showCount = actions && (actionsOpen || actionCount > 0);
  const s = stepActionsLabelsFor(t.dateLocale);
  const awaitingApproval = useAwaitingApproval();
  // Only a Claude Step is marked: the owner is who does a Step unless it says otherwise.
  // An open Claude Step's box says what a tick means: the owner did the Step, and Claude will not.
  const tickHint = ticksClaudeStep(step) ? t.aiStepTickHint : undefined;
  const description = [hasMenu ? rowMenuHint(t, true) : undefined, tickHint]
    .filter(Boolean)
    .join(" ");
  const mark = marked && step.performer === "ai" && (
    <>
      {" "}
      <AiStepMark
        performer={step.performer}
        state={step.ai_status}
        awaitingApproval={awaitingApproval}
        locale={t.dateLocale}
      />
    </>
  );
  // An open Step in progress or blocked says so on a muted line under its title, as a Task's row does in the Agenda
  // ("Pågår"): the box stays the same empty square (the glyph tells only done or not), and the word is part of the
  // check's name.
  const state = (step.status === "in_progress" ||
    step.status === "blocked") && (
    <>
      <span className="work-visually-hidden">, </span>
      <span className="work-step-state">{workStatusLabel(t, step.status)}</span>
    </>
  );
  return (
    <li
      className={
        [
          step.status === "completed" && "work-step-done",
          undo && "work-step-undoing",
        ]
          .filter(Boolean)
          .join(" ") || undefined
      }
      {...(hasMenu ? rowMenuHandlers(open, setOpen) : {})}
    >
      {onToggle && ownerCanTick(step) ? (
        <label>
          {/* The native box is kept for its semantics and keys, but drawn as the app's Step square in the text
              colour (Chromium's blue box was the only system control on the screen); the input covers the whole label. */}
          <input
            type="checkbox"
            className="work-step-check"
            data-manage={`${step.id}:more`}
            aria-keyshortcuts={hasMenu ? "Shift+F10" : undefined}
            {...(description ? { "aria-description": description } : {})}
            checked={step.status === "completed"}
            disabled={listBusy}
            onChange={() => onToggle(step)}
          />
          <StatusGlyph kind="step" status={step.status} />
          <span>
            {step.title}
            {mark}
            {state}
          </span>
        </label>
      ) : (
        // The host cannot tick a Step: it is text with its state in words, not a box that looks pressable. An open Step has
        // a neutral dot, a done one a bare tick (the muted tick of the done ring, without its frame).
        <div className="work-step-read">
          <StepReadMark
            done={step.status === "completed"}
            label={workStatusLabel(t, step.status)}
          />
          <span>
            {step.title}
            {mark}
            {state}
          </span>
        </div>
      )}
      {undo && (
        // A new check gets a new key, so its Ångra starts its own time.
        <UndoMeta
          key={`${undo.id}:${undo.version}`}
          text={
            undo.done
              ? undo.byOwner
                ? t.stepDoneByYou
                : t.stepDone
              : t.stepReopened
          }
          labels={t}
        />
      )}
      {showCount && (
        <button
          type="button"
          className="work-step-actions-open"
          aria-expanded={actionsOpen}
          onClick={() => setActionsOpen((value) => !value)}
        >
          {s.countMeta(actionCount, step.action_done_count)}
          <ChevronDownIcon size={16} />
        </button>
      )}
      {extra}
      {hasMenu && open && (
        <div className="work-step-menu">
          <RowControls
            id={step.id}
            title={step.title}
            index={index}
            count={count}
            disabled={listBusy}
            labels={manage}
            onMove={onMove}
            onArchive={onArchive}
          />
          <RowMenuClose label={t.closeMenu} close={() => setOpen(false)} />
        </div>
      )}
      {actions && (
        <StepActions
          step={step}
          transport={transport}
          labels={t}
          open={actionsOpen}
          receipt={receipt}
          onCount={onActionCount}
        />
      )}
      {hasMenu && (
        <RowMenuButton
          label={t.rowMenuButton(step.title)}
          open={() => setOpen(true)}
          firstChoice=".work-step-menu button:not(:disabled)"
        />
      )}
    </li>
  );
}
