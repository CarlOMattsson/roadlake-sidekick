import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { confirmationRefusalOfError } from "../mcp-apps/ui/confirmation-text";
import { useUnsavedGuard } from "../mcp-apps/unsaved-guard";
import {
  draftReducer,
  editorFrom,
  openDraft,
  saveWrite,
  shouldAutosave,
  type DraftEditor,
} from "./draft-state";
import { stateEnd } from "./queue-state";
import { useServerAlarm, type ServerClock } from "./server-clock";
import {
  currentVersionOf,
  isStale,
  isTicketRefusal,
  type CommunicationsTransport,
  type Decision,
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
  /** The owner's decision about the draft on screen. Does nothing while another is on its way or the copy is old. */
  decide: (decision: Decision) => void;
  /** A summary from a poll or the queue row: news makes the matter read again. */
  summary: (summary: DraftSummary | null) => void;
  /** What the check of the last decision found (see `checkDecision`). */
  check: DecisionCheck;
  /**
   * Asks the server whether the last decision, whose answer was lost, was recorded (get_operation_status): recorded, the
   * matter is read again; not recorded, `check` is "unknown" and `retryDecision` is safe; still being handled, `check`
   * is "in_progress". Where the host cannot answer, or the question fails, the matter is read again and tells.
   */
  checkDecision: () => void;
  /** Sends the last decision again with the same key; safe only after a check found it was not recorded. */
  retryDecision: () => void;
};

/** "unknown": the server holds nothing under the key of the last decision. */
export type DecisionCheck = "idle" | "checking" | "in_progress" | "unknown";

/** The decision last sent: what it was about and the key it was sent with, so a check or a retry can name it. */
type SentDecision = {
  decision: Decision;
  seen: { id: string; digest: string };
  key: string;
};

/**
 * The decision, with a new proof when the one held was too old (a ticket lasts 15 minutes) or already used: the matter
 * is read again, and the same decision is asked for once more only when the draft still is the very one the owner saw.
 */
async function decideOnce(
  api: CommunicationsTransport,
  itemId: string,
  seen: { id: string; digest: string },
  decision: Decision,
  key: string,
): Promise<DraftSummary> {
  const { decide } = api;
  if (!decide) throw new Error("No decision from here");
  try {
    return await decide(seen, decision, key);
  } catch (error) {
    if (!isTicketRefusal(error)) throw error;
    const read = await api.item(itemId);
    const now = openDraft(read.drafts);
    if (
      now?.id !== seen.id ||
      now.digest !== seen.digest ||
      !read.decisions?.includes(decision)
    )
      throw error;
    return decide(seen, decision, key);
  }
}

/**
 * The reply draft of the open matter, saved by itself a moment after the owner stops typing (save_communication_draft
 * at the draft's version). `read` is the matter as last read: a new read is offered to the editor, which takes it when
 * clean and turns it into a conflict when the owner has unsaved text. A save the server refuses as stale, and a summary
 * that is news, make the matter read again through `reload`.
 *
 * The owner's decisions go the same way: one at a time, for the digest on screen, and the matter is read again after
 * each, whatever the answer was. An approval, and the wait for a report of an attempt, end on the server's time
 * (`clock`), which no poll reports.
 */
export function useDraftEditor({
  api,
  itemId,
  read,
  clock,
  reload,
  onSaved,
}: {
  api: CommunicationsTransport;
  itemId: string | undefined;
  read: ItemRead | undefined;
  clock: ServerClock | undefined;
  reload: () => void;
  onSaved: () => void;
}): DraftEditorApi {
  const [editor, dispatch] = useReducer(draftReducer, read, (first) =>
    editorFrom(first ? openDraft(first.drafts, first.decisions) : null),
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
      dispatch({
        type: "loaded",
        draft: openDraft(read.drafts, read.decisions),
      });
  }, [read, itemId]);

  const save = useCallback((nextState?: DraftState) => {
    clearTimeout(timer.current);
    const current = editorRef.current;
    const { api: transport, itemId: id } = deps.current;
    if (!id || current.saving || current.deciding || current.conflict) return;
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

  const deciding = useRef(false);
  const sentDecision = useRef<SentDecision | undefined>(undefined);
  const [check, setCheck] = useState<DecisionCheck>("idle");
  const checking = useRef(false);

  const send = useCallback((sent: SentDecision) => {
    const { api: transport, itemId: id } = deps.current;
    if (!id) return;
    deciding.current = true;
    sentDecision.current = sent;
    setCheck("idle");
    dispatch({ type: "decideStarted", decision: sent.decision });
    decideOnce(transport, id, sent.seen, sent.decision, sent.key)
      .then(
        (summary) => {
          dispatch({ type: "decided", summary });
          deps.current.onSaved();
        },
        (error: unknown) => {
          const currentVersion = currentVersionOf(error);
          const confirmation = confirmationRefusalOfError(error);
          dispatch({
            type: "decideFailed",
            ...(confirmation ? { confirmation } : {}),
            ...(currentVersion !== undefined ? { currentVersion } : {}),
          });
        },
      )
      .finally(() => {
        deciding.current = false;
      });
  }, []);

  const decide = useCallback(
    (decision: Decision) => {
      const current = editorRef.current;
      const { server: seen } = current;
      // A second tap in the same moment, or a tap on a copy that is known to be old, decides nothing.
      if (!seen || deciding.current) return;
      if (current.saving || current.dirty || current.stale || current.conflict)
        return;
      // A key of its own for every tap: a used one decides nothing, and is refused when the draft has moved on. After a
      // lost answer or a refusal the matter says how it went.
      send({
        decision,
        seen: { id: seen.id, digest: seen.digest },
        key: keyFor(undefined, decision).key,
      });
    },
    [send],
  );

  const checkDecision = useCallback(() => {
    const sent = sentDecision.current;
    const status = deps.current.api.decisionStatus;
    if (!sent || !status) {
      deps.current.reload();
      return;
    }
    if (checking.current) return;
    checking.current = true;
    setCheck("checking");
    status(sent.key)
      .then(
        (answer) => {
          if (answer === "recorded") {
            sentDecision.current = undefined;
            setCheck("idle");
            deps.current.reload();
          } else setCheck(answer);
        },
        () => {
          setCheck("idle");
          deps.current.reload();
        },
      )
      .finally(() => {
        checking.current = false;
      });
  }, []);

  const retryDecision = useCallback(() => {
    const sent = sentDecision.current;
    if (sent && !deciding.current) send(sent);
  }, [send]);

  const { server } = editor;
  useServerAlarm(
    clock,
    server && stateEnd(server.state, server.approvalEndsAt, server.updatedAt),
    () => dispatch({ type: "ended" }),
  );

  // The debounced save, and the read again a stale editor asks for.
  useEffect(() => {
    if (shouldAutosave(editor) && !editor.failed) {
      timer.current = setTimeout(() => save(), AUTOSAVE_MS);
      return () => clearTimeout(timer.current);
    }
    if (editor.stale && !editor.saving && !editor.deciding)
      deps.current.reload();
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
    decide,
    check,
    checkDecision,
    retryDecision,
    keepMine: useCallback(() => dispatch({ type: "keepMine" }), []),
    takeTheirs: useCallback(() => dispatch({ type: "takeTheirs" }), []),
    summary: useCallback(
      (summary) => dispatch({ type: "summary", summary }),
      [],
    ),
  };
}
