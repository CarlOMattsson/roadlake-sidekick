import type { MouseEvent } from "react";

/**
 * The attributes of a control in a list that reads again: it is held off with aria-disabled, never with `disabled`. A
 * browser drops the focus of a control that is disabled, and the list may read again by itself while the owner stands
 * on one of its rows. The list's root ignores the presses meanwhile (`ignoreHeldPress`).
 */
export function heldOff(held: boolean): { "aria-disabled"?: true } {
  return held ? { "aria-disabled": true } : {};
}

/** The `onClickCapture` of the list's root: a press on a control that is held off goes no further. */
export function ignoreHeldPress(event: MouseEvent): void {
  if (!(event.target as Element).closest('[aria-disabled="true"]')) return;
  event.preventDefault();
  event.stopPropagation();
}
