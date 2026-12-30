import { useContext, useEffect, useRef, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";

import { appLocale } from "../app-locale";
import { sidekickShellLabelsFor } from "../sidekick-shell-labels";
import { ChevronLeftIcon } from "./icons";
import { RoomSurfaceContext } from "./room-context";

import "./back-header.css";

/**
 * The Back row of a view one step below its parent (designsystem §3, Tillbakarad): a text button "‹ {label}"
 * back to the parent on the left, and the view's actions on the right in the order pen, ⋯ (⋯ outermost), in one
 * row 44 px high. An optional title sits right under that row as the view's heading (--sk-type-title). The Back
 * has no frame and its chevron starts exactly on the content edge. The text after ‹ always names where it leads
 *, and its accessible name is the back label with `label`. Actions are icon
 * buttons: no frame, 44x44, a 24 px glyph in --sk-fg.
 *
 * Shared by the shell and the rooms, so every Back looks and sits the same way. The shell's Back row also holds
 * a slot (`slotRef`) at the outer end of the actions, where the view on top puts its own pen and ⋯ with
 * `BackHeaderActions`.
 */
export function BackHeader({
  label,
  onBack,
  title,
  actions,
  slotRef,
  end,
}: {
  /**
   * The parent's name, for example the Status, Contacts or Lists view. It is part of the button's accessible name.
   * Without `onBack` there is no Back: the label is the view's kind, a muted kicker (a split pane's detail head).
   */
  label: string;
  onBack?: () => void;
  /** Shown under the Back row, as the view's heading. */
  title?: string;
  actions?: ReactNode;
  /** The element the view on top portals its actions into (sidekick-shell). */
  slotRef?: Ref<HTMLSpanElement>;
  /** After the slot, outermost: a split pane's × (split-layout.tsx PaneHead). */
  end?: ReactNode;
}) {
  const name = sidekickShellLabelsFor(appLocale()).backTo(label);
  return (
    <div className="sk-back-header">
      <div className="sk-back-header__bar">
        {onBack ? (
          <button
            type="button"
            className="sk-back-header__back"
            aria-label={name}
            onClick={onBack}
          >
            <ChevronLeftIcon />
            <span className="sk-back-header__label">{label}</span>
          </button>
        ) : (
          <p className="sk-eyebrow sk-back-header__kicker">{label}</p>
        )}
        {actions || slotRef || end ? (
          <div className="sk-back-header__actions">
            {actions}
            {slotRef ? (
              <span ref={slotRef} className="sk-back-header__slot" />
            ) : null}
            {end}
          </div>
        ) : null}
      </div>
      {title ? <h2 className="sk-back-header__title">{title}</h2> : null}
    </div>
  );
}

/**
 * Puts a view's actions (pen, ⋯) at the end of the shell's Back row, while the view is on top and the shell
 * draws a Back. Renders nothing otherwise: check `useBackHeaderSlot()` and draw them in the view then.
 * Give each action the class `sk-iconbtn` and an aria-label.
 */
export function BackHeaderActions({ children }: { children: ReactNode }) {
  const { backActions } = useContext(RoomSurfaceContext);
  return backActions ? createPortal(children, backActions) : null;
}

/**
 * The Back of a view inside a room (an open matter, its draft). Where the shell draws a Back row over the room, that row
 * becomes this view's: its label, its way back and its actions, so two Back rows never stand under each other. Where it
 * draws none, the view has a row of its own. Without `onBack` the view is where the layer was opened: the shell's own Back
 * leads out of it and keeps its label, and only the actions are the view's. The system Back is told the same with
 * `useBackClaim`.
 */
export function LayerBack(props: {
  label: string;
  onBack?: () => void;
  title?: string;
  actions?: ReactNode;
}) {
  const { label, onBack, title, actions } = props;
  const { backActions, setBack } = useContext(RoomSurfaceContext);
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  const inShell = Boolean(backActions && setBack);
  const own = inShell && onBack !== undefined;
  useEffect(() => {
    if (!own || !setBack) return undefined;
    setBack({ label, onBack: () => latest.current?.() });
    return () => setBack(undefined);
  }, [own, setBack, label]);
  if (!inShell) return <BackHeader {...props} />;
  return (
    <>
      <BackHeaderActions>{actions}</BackHeaderActions>
      {title ? <h2 className="sk-back-header__title">{title}</h2> : null}
    </>
  );
}

/** True when the shell's Back row has room for this view's actions (see BackHeaderActions). */
export function useBackHeaderSlot(): boolean {
  return Boolean(useContext(RoomSurfaceContext).backActions);
}
