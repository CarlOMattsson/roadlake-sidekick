import { useCallback, useEffect, useReducer, useRef } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { useUnsavedGuard } from "../mcp-apps/unsaved-guard";
import {
  draftReducer,
  editorFrom,
  openDraft,
  saveWrite,
  shouldAutosave,
  type DraftEditor,
} from "./draft-state";
import {
  currentVersionOf,
  isStale,
  type CommunicationsTransport,
  type DraftState,
  type DraftSummary,
  type ItemRead,
} from "./transport";

/** The pause after the last key before the draft is saved. */
export const AUTOSAVE_MS = 800;

export type DraftEditorApi = {
  editor: DraftEditor;
  type: (change: { body?: string; label?: string }) => void;
  /** Saves now (a blur, or a state change: ready for review, back to writing, discarded). */
  save: (nextState?: DraftState) => void;
  keepMine: () => void;
  takeTheirs: () => void;
  /** A summary from a poll or the queue row: news makes the matter read again. */
  summary: (summary: DraftSummary | null) => void;
};

/**
 * The reply draft of the open matter, saved by itself a moment after the owner stops typing (save_communication_draft
 * at the draft's version). `read` is the matter as last read: a new read is offered to the editor, which takes it when
 * clean and turns it into a conflict when the owner has unsaved text. A save the server refuses as stale, and a summary
 * that is news, make the matter read again through `reload`.
 */
export function useDraftEditor({
  api,
  itemId,
  read,
  reload,
  onSaved,
}: {
  api: CommunicationsTransport;
  itemId: string | undefined;
  read: ItemRead | undefined;
  reload: () => void;
  onSaved: () => void;
}): DraftEditorApi {
  const [editor, dispatch] = useReducer(draftReducer, read, (first) =>
    editorFrom(first ? openDraft(first.drafts) : null),
  );
  const editorRef = useRef(editor);
  useEffect(() => {
    editorRef.current = editor;
  });
  const pending = useRef<PendingKey | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const deps = useRef({ api, itemId, reload, onSaved });
  useEffect(() => {
    deps.current = { api, itemId, reload, onSaved };
  });

  // A new read of the matter: offered to the editor, which decides (see draft-state.ts).
  useEffect(() => {
    if (read && read.item.id === itemId)
      dispatch({ type: "loaded", draft: openDraft(read.drafts) });
  }, [read, itemId]);

  const save = useCallback((nextState?: DraftState) => {
    clearTimeout(timer.current);
    const current = editorRef.current;
    const { api: transport, itemId: id } = deps.current;
    if (!id || current.saving || current.conflict) return;
    if (!nextState && !current.dirty) return;
    const write = saveWrite(current, id, nextState);
    const sent = "text" in write ? write.text : undefined;
    pending.current = keyFor(pending.current, JSON.stringify(write));
    dispatch({ type: "saveStarted" });
    transport.saveDraft(write, pending.current.key).then(
      (answer) => {
        pending.current = undefined;
        dispatch({ type: "saved", summary: answer.draft, sent });
        deps.current.onSaved();
      },
      (error: unknown) => {
        if (isStale(error)) {
          pending.current = undefined;
          const currentVersion = currentVersionOf(error);
          dispatch({
            type: "saveStale",
            ...(currentVersion !== undefined ? { currentVersion } : {}),
          });
        } else dispatch({ type: "saveFailed" });
      },
    );
  }, []);

  // The debounced save, and the read again a stale editor asks for.
  useEffect(() => {
    if (shouldAutosave(editor) && !editor.failed) {
      timer.current = setTimeout(() => save(), AUTOSAVE_MS);
      return () => clearTimeout(timer.current);
    }
    if (editor.stale && !editor.saving) deps.current.reload();
    return undefined;
  }, [editor, save]);

  // Text typed and not saved yet is saved when the draft closes (Back on a phone, another matter opened).
  useEffect(
    () => () => {
      const last = editorRef.current;
      if (last.dirty && !last.saving && last.conflict === null) save();
    },
    [save],
  );

  useUnsavedGuard(editor.conflict !== null);

  return {
    editor,
    type: useCallback((change) => dispatch({ type: "typed", ...change }), []),
    save,
    keepMine: useCallback(() => dispatch({ type: "keepMine" }), []),
    takeTheirs: useCallback(() => dispatch({ type: "takeTheirs" }), []),
    summary: useCallback(
      (summary) => dispatch({ type: "summary", summary }),
      [],
    ),
  };
}
