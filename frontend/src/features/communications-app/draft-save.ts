/** Saving the reply draft: the write the text on screen makes, and whether the debounced save may run now. Pure. */
import { type DraftEditor } from "./draft-state";
import { isLocked } from "./server-draft";
import { hiddenIn } from "./hidden-text";
import type { DraftState, DraftWrite } from "./transport";

/** The write that saves the text on screen (and a state, if one is asked). */
export function saveWrite(
  state: DraftEditor,
  itemId: string,
  nextState?: DraftState,
): DraftWrite {
  const text = { body: state.body, label: state.label };
  if (state.server === null)
    return { itemId, text, ...(nextState ? { state: nextState } : {}) };
  return {
    draftId: state.server.id,
    expectedVersion: state.server.version,
    ...(state.dirty ? { text } : {}),
    ...(nextState ? { state: nextState } : {}),
  };
}

/** Whether the debounced save may run now. The server refuses hidden characters: the owner takes them out first. */
export function shouldAutosave(state: DraftEditor): boolean {
  return (
    state.dirty &&
    !state.saving &&
    state.conflict === null &&
    !state.stale &&
    !(state.server && isLocked(state.server.state)) &&
    hiddenIn(state.body).length === 0
  );
}
