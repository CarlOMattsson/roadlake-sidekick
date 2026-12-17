import { useEffect } from "react";

/**
 * A press acts only on what it was aimed at. The rooms change what lies under the thumb as they answer (a card turns and
 * its grade buttons stand where "Visa svaret" was, a ticked row leaves its group, a menu closes and the row behind it
 * shows), and a quick thumb is already on its way. One rule for every room, held by the shell for its whole document:
 *
 * - A click counts only when the control it lands on is the one the press began on (pointerdown), still with the same
 *   name. A control that was drawn, or renamed, while the finger was down decides nothing.
 * - A second touch right after a click (a double tap, `REPEAT_PRESS_MS`) inside the box the first control had counts
 *   only on that control: it never takes the next step of a decision that replaced it. The same control pressed again
 *   (Inköp's +) counts at full speed, and so does the next row a finger lower, which lies outside the box.
 * - A touch that moved further than `PRESS_SLOP_PX` (a scroll that began on a check ring) presses nothing.
 * - A press that closed a menu (`consumePress`) only closes it.
 *
 * There is no delay: a click that passes acts at once. Clicks without a pointer (Enter, Space, a screen reader's
 * activation, `element.click()`) are never held. With a mouse the pointer is drawn where it will press, so only the
 * first rule applies to it. The lists' own guard (tap-guard.ts) still holds taps while their rows settle.
 *
 * A control's name must therefore stay put while it is pressed: a label that counts or ticks on its own (a clock, a
 * running total inside the button) would make a press on it decide nothing. Put such a value beside the control.
 */

/** How far a touch may move between its press and its click (CSS px) and still press. */
export const PRESS_SLOP_PX = 24;
/** A touch this soon after a click (ms), at the same spot, is the second half of a double tap. */
export const REPEAT_PRESS_MS = 300;
/** The same spot for a double tap when the first control had no box to compare with (CSS px from its point). */
export const REPEAT_SLOP_PX = 12;
/** How long after the finger lifts (ms) its click may still come; a press without one (a stopped fling) is forgotten. */
export const CLICK_WAIT_MS = 150;

const CONTROL = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="option"]',
].join(", ");

/** The control a press on `target` acts on; null for a press beside every control (the page, a scrim). */
export function pressControl(target: EventTarget | null): Element | null {
  const node = target as Element | null;
  return node && typeof node.closest === "function"
    ? node.closest(CONTROL)
    : null;
}

/** What a control says it does: its accessible name as drawn. A new name is a new meaning. */
function meaningOf(control: Element | null): string {
  if (!control) return "";
  return (
    control.getAttribute("aria-label") ??
    (control.textContent ?? "").replace(/\s+/g, " ").trim()
  );
}

type Spot = { control: Element | null; meaning: string; x: number; y: number };
type Press = Spot & { touch: boolean; held: boolean };
/** The last touch that pressed: where its control stood when it did (`box`), and when. */
type Pressed = Spot & { box: DOMRect | null; at: number };
type Guard = {
  users: number;
  press: Press | null;
  last: Pressed | null;
  detach: () => void;
};

const guards = new WeakMap<Window, Guard>();

const isTouch = (event: PointerEvent) =>
  event.pointerType === "touch" || event.pointerType === "pen";
const apart = (a: { x: number; y: number }, x: number, y: number) =>
  Math.hypot(a.x - x, a.y - y) > PRESS_SLOP_PX;
/** Whether a touch at x, y lands where the last pressed control stood: inside its box, or near its point without one. */
function sameSpot(last: Pressed, x: number, y: number): boolean {
  const box = last.box;
  if (box && box.width > 0 && box.height > 0)
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  return Math.hypot(last.x - x, last.y - y) <= REPEAT_SLOP_PX;
}

function attach(view: Window): Guard {
  const guard: Guard = {
    users: 0,
    press: null,
    last: null,
    detach: () => undefined,
  };

  const onDown = (event: PointerEvent) => {
    // A second finger on the glass is not a press of its own.
    if (event.isPrimary === false) return;
    const control = pressControl(event.target);
    const meaning = meaningOf(control);
    const touch = isTouch(event);
    const last = guard.last;
    const repeat =
      touch &&
      last !== null &&
      performance.now() - last.at < REPEAT_PRESS_MS &&
      sameSpot(last, event.clientX, event.clientY);
    guard.press = {
      control,
      meaning,
      x: event.clientX,
      y: event.clientY,
      touch,
      // The second half of a double tap on what replaced the control the first half pressed.
      held: repeat && (control !== last.control || meaning !== last.meaning),
    };
  };
  const forget = () => {
    guard.press = null;
  };
  let lifted: ReturnType<typeof setTimeout> | undefined;
  // The finger lifted: its click comes at once if at all. A press still waiting after that would be compared with the
  // next click that has no pointer press of its own (a screen reader's), so it is forgotten.
  const onUp = () => {
    const press = guard.press;
    clearTimeout(lifted);
    lifted = setTimeout(() => {
      if (guard.press === press) guard.press = null;
    }, CLICK_WAIT_MS);
  };
  const onClick = (event: MouseEvent) => {
    const kind = (event as PointerEvent).pointerType;
    // Enter, Space, a screen reader's activation and `click()` press what has the focus: nothing to hold.
    if (kind === "" || event.detail === 0) return;
    const press = guard.press;
    guard.press = null;
    if (!press) return;
    const control = pressControl(event.target);
    const pass =
      !press.held &&
      control === press.control &&
      meaningOf(control) === press.meaning &&
      !(press.touch && apart(press, event.clientX, event.clientY));
    if (pass) {
      if (press.touch)
        guard.last = {
          control: press.control,
          meaning: press.meaning,
          x: press.x,
          y: press.y,
          // Read before any room answers the click (the capture phase), so it is where the control stood.
          box: press.control?.getBoundingClientRect() ?? null,
          at: performance.now(),
        };
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    // Taps that keep coming at the same spot stay the same burst: the first control is still the only one they may press.
    if (press.touch && guard.last) guard.last.at = performance.now();
  };

  view.addEventListener("pointerdown", onDown, true);
  view.addEventListener("pointerup", onUp, true);
  view.addEventListener("pointercancel", forget, true);
  view.addEventListener("contextmenu", forget, true);
  view.addEventListener("click", onClick, true);
  guard.detach = () => {
    clearTimeout(lifted);
    view.removeEventListener("pointerdown", onDown, true);
    view.removeEventListener("pointerup", onUp, true);
    view.removeEventListener("pointercancel", forget, true);
    view.removeEventListener("contextmenu", forget, true);
    view.removeEventListener("click", onClick, true);
  };
  return guard;
}

/**
 * Holds every click in `view` to the rules above until the returned function is called; listens in the capture phase on
 * the window, before any room's own handler. Installed more than once it is still one guard.
 */
export function installPressGuard(view: Window = window): () => void {
  const guard = guards.get(view) ?? attach(view);
  guards.set(view, guard);
  guard.users += 1;
  return () => {
    guard.users -= 1;
    if (guard.users > 0) return;
    guard.detach();
    guards.delete(view);
  };
}

/**
 * The press under way has done its work (it closed a menu): its click presses nothing. A mouse's click still does, as
 * a desktop menu lets it; no-op without a guard or a press.
 */
export function consumePress(view: Window = window): void {
  const press = guards.get(view)?.press;
  if (press?.touch) press.held = true;
}

/** The shell's hook: the guard for as long as the shell is mounted. */
export function usePressGuard(): void {
  useEffect(() => installPressGuard(window), []);
}
