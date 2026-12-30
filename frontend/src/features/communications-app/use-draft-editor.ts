import { useCallback, useEffect, useReducer, useRef } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { settledOf, statusRefused } from "../mcp-apps/operation-status";
import {
  checkUncertain,
  forgetWrite,
  holdsWrites,
  readAfterWrite,
  rememberUncertain,
  settleWrite,
  uncertainWrite,
  useUncertainWrite,
  type UncertainWrite,
} from "../mcp-apps/uncertain-writes";
import { confirmationRefusalOfError } from "../mcp-apps/ui/confirmation-text";
import { maybeConnection } from "../mcp-apps/ui/states";
import { useUnsavedGuard } from "../mcp-apps/unsaved-guard";
import { draftReducer, editorFrom, type DraftEditor } from "./draft-state";
import { openDraft, sentDraft, type ServerDraft } from "./server-draft";
import { saveWrite, shouldAutosave } from "./draft-save";
import { stateEnd } from "./queue-state";
import { holdForm, type HeadOutcome } from "./head-forms";
import { headHolds, useHeadForm, type HeadEditing } from "./use-head-form";
import { useServerAlarm, type ServerClock } from "./server-clock";
import {
  currentVersionOf,
  isGone,
  isStale,
  isTicketRefusal,
  needsNewerApp,
  type CommunicationsTransport,
  type Decision,
  type DraftHead,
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
  /** Who the reply goes to and its subject, as the owner is changing them; not saved, they hold review and approval. */
  head: HeadEditing;
  keepMine: () => void;
  takeTheirs: () => void;
  /** The owner says they have seen what took the place of what they were shown (DraftEditor.unseen). */
  seen: (shown: { id: string; digest: string }) => void;
  /**
   * The owner's decision about the draft on screen. Does nothing while another is on its way, the copy is old, or an
   * earlier decision about the matter may have been recorded (`uncertain`).
   */
  decide: (decision: Decision) => void;
  /** A summary from a poll or the queue row: news makes the matter read again. */
  summary: (summary: DraftSummary | null) => void;
  /**
   * A decision about this matter whose answer was lost (uncertain-writes.ts): kept by the matter, so the queue and the
   * matter opened again say the same until a check or a read settles it.
   */
  uncertain: UncertainWrite | undefined;
  /** What the check of the last decision found (see `checkDecision`). */
  check: DecisionCheck;
  /**
   * Asks the server whether the decision whose answer was lost was recorded (get_operation_status): recorded, the
   * matter is read again; not recorded, `check` is "unknown" and `retryDecision` is safe; still being handled, `check`
   * is "in_progress". Where the host cannot answer, or the question fails, the matter is read again: a read that shows
   * the draft moved on settles it, and where the host has no question a read that shows it unchanged says it was not.
   */
  checkDecision: () => void;
  /** Sends the decision again, with the same key when it was sent from here; only after a check found it was not recorded. */
  retryDecision: () => void;
};

/** "unknown": the server holds nothing under the key of the last decision. */
export type DecisionCheck = "idle" | "checking" | "in_progress" | "unknown";

/** The operation a decision is asked about by; its object is the matter. */
const DECIDE = "decide_communication_draft";

/** How the draft read when a decision went out: its id and version. */
function markOf(draft: ServerDraft | null | undefined): string {
  return draft ? `${draft.id}/${draft.version}` : "";
}

/**
 * Whether a read shows the draft moved on since the decision went out: another draft, none open, or a newer version.
 * A read of the same version tells nothing (it may have been on its way before the decision, or the decision may still
 * be handled), so it never settles a decision as not made.
 */
function movedOn(draft: ServerDraft | null, mark: string | undefined): boolean {
  if (!mark) return false;
  const [id, version] = mark.split("/");
  return !draft || draft.id !== id || draft.version > Number(version);
}

function checkOf(write: UncertainWrite | undefined): DecisionCheck {
  if (!write) return "idle";
  if (write.checking) return "checking";
  if (write.state === "in_progress") return "in_progress";
  return write.state === "not_done" ? "unknown" : "idle";
}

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

  // A new read of the matter: offered to the editor, which decides (see draft-state.ts). A decision whose answer was
  // lost is settled by it only as recorded, when the draft moved on since; that it was not made is said only by Check
  // status. A matter that could not be read and now can (out of the trash) takes up a save that was refused meanwhile.
  const unread = useRef(false);
  useEffect(() => {
    if (!read) {
      unread.current = true;
      return;
    }
    if (read.item.id !== itemId) return;
    if (unread.current) {
      unread.current = false;
      dispatch({ type: "back" });
    }
    const draft = openDraft(read.drafts, read.decisions);
    dispatch({ type: "loaded", draft, sent: sentDraft(read.drafts) });
    const held = uncertainWrite(DECIDE, itemId);
    if (!held || held.checking || held.state === "not_done") return;
    if (movedOn(draft, held.mark))
      settleWrite(DECIDE, itemId, held.key, "recorded");
  }, [read, itemId]);

  const save = useCallback((nextState?: DraftState) => {
    clearTimeout(timer.current);
    const current = editorRef.current;
    const { api: transport, itemId: id } = deps.current;
    if (!id || current.saving || current.deciding || current.conflict) return;
    if (!nextState && !current.dirty) return;
    if (nextState === "ready_for_review" && headHolds(id, current.server))
      return;
    const write = saveWrite(current, id, nextState);
    const sent = "text" in write ? write.text : undefined;
    pending.current = keyFor(pending.current, JSON.stringify(write));
    dispatch({ type: "saveStarted" });
    transport.saveDraft(write, pending.current.key).then(
      (answer) => {
        pending.current = undefined;
        dispatch({ type: "saved", summary: answer.draft, sent });
        // Discarded by the owner: what was written for it goes with it.
        if (nextState === "cancelled") holdForm(id, undefined);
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
        } else {
          dispatch({ type: "saveFailed" });
          // Another device may have thrown the matter away: the read says so, and the text stays.
          if (isGone(error)) deps.current.reload();
        }
      },
    );
  }, []);

  // Writes who the reply goes to and its subject; the matter is then read again, whatever the answer.
  const saveHead = useCallback(
    async (head: DraftHead): Promise<HeadOutcome> => {
      const { server, saving, deciding: busy, conflict } = editorRef.current;
      if (!server || saving || busy || conflict) return "failed";
      if (editorRef.current.stale) return "stale";
      const write = {
        draftId: server.id,
        expectedVersion: server.version,
        head,
      };
      pending.current = keyFor(pending.current, JSON.stringify(write));
      dispatch({ type: "saveStarted" });
      try {
        const { draft } = await deps.current.api.saveDraft(
          write,
          pending.current.key,
        );
        dispatch({
          type: "saved",
          summary: draft,
          sent: undefined,
          head: true,
        });
        deps.current.onSaved();
        return "saved";
      } catch (error) {
        if (isStale(error)) {
          const currentVersion = currentVersionOf(error);
          dispatch({
            type: "saveStale",
            ...(currentVersion !== undefined ? { currentVersion } : {}),
          });
          return "stale";
        }
        dispatch({ type: "saveFailed", head: true });
        // The answer may have been lost with the write made: only a read tells.
        deps.current.reload();
        return "failed";
      } finally {
        pending.current = undefined;
      }
    },
    [],
  );

  const deciding = useRef(false);
  const sentDecision = useRef<SentDecision | undefined>(undefined);
  const uncertain = useUncertainWrite(DECIDE, itemId);

  const send = useCallback((sent: SentDecision) => {
    const { api: transport, itemId: id } = deps.current;
    if (!id) return;
    deciding.current = true;
    sentDecision.current = sent;
    const mark = markOf(editorRef.current.server);
    forgetWrite(DECIDE, id);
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
          // No answer: the matter keeps the decision open, in the queue too, until a check or a read tells.
          if (!confirmation && maybeConnection(error))
            rememberUncertain({
              operation: DECIDE,
              key: sent.key,
              object: id,
              action: sent.decision,
              mark,
            });
          dispatch({
            type: "decideFailed",
            conflict: isStale(error),
            outdated: needsNewerApp(error),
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
      // A second tap in the same moment, or a tap on a copy that is known to be old, decides nothing; nor does one while
      // an earlier decision about the matter may have been recorded.
      if (!seen || deciding.current) return;
      if (holdsWrites(uncertainWrite(DECIDE, deps.current.itemId))) return;
      if (current.saving || current.dirty || current.stale || current.conflict)
        return;
      if (
        decision === "approve" &&
        (current.unseen || headHolds(deps.current.itemId, seen))
      )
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
    const { api: transport, itemId: id, reload: readAgain } = deps.current;
    const status = transport.decisionStatus;
    if (!id || !uncertainWrite(DECIDE, id)) {
      readAgain();
      return;
    }
    // Without the status question (an older host), or when this phone is refused it (403), the matter is read, a few
    // seconds after the decision went out at the earliest: moved on, it was recorded; the same version then says it was
    // not made. Any other failure of the question leaves the decision open.
    const readMatter = async (held: UncertainWrite) => {
      await readAfterWrite(held);
      const read = await transport.item(id);
      return movedOn(openDraft(read.drafts, read.decisions), held.mark)
        ? ("recorded" as const)
        : ("not_done" as const);
    };
    const resolve = status
      ? (held: UncertainWrite) =>
          status(held.key).then(settledOf, (error: unknown) => {
            if (statusRefused(error)) return readMatter(held);
            throw error;
          })
      : readMatter;
    void checkUncertain(DECIDE, id, resolve).then((found) => {
      if (found !== "none" && found !== "in_progress") deps.current.reload();
    });
  }, []);

  const retryDecision = useCallback(() => {
    const held = uncertainWrite(DECIDE, deps.current.itemId);
    if (held?.state !== "not_done" || deciding.current) return;
    const sent = sentDecision.current;
    if (sent?.key === held.key) send(sent);
    // Sent from another view (the matter was opened again): a new decision on the copy on screen. Its key is new; what
    // keeps a late first one from counting twice is the server's check of the digest and version it names.
    else if (held.action) decide(held.action as Decision);
  }, [send, decide]);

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

  // Between a read and the editor taking it there is a draft that is not here yet: that is not the same as none.
  const known =
    editor.server ?? (read && !openDraft(read.drafts) ? null : undefined);
  const head = useHeadForm(itemId, known, editor.stale, saveHead);

  return {
    editor,
    type: useCallback((change) => dispatch({ type: "typed", ...change }), []),
    save,
    head,
    decide,
    uncertain,
    check: checkOf(uncertain),
    checkDecision,
    retryDecision,
    keepMine: useCallback(() => dispatch({ type: "keepMine" }), []),
    takeTheirs: useCallback(() => dispatch({ type: "takeTheirs" }), []),
    seen: useCallback(
      ({ id, digest }) => dispatch({ type: "seen", id, digest }),
      [],
    ),
    summary: useCallback(
      (summary) => dispatch({ type: "summary", summary }),
      [],
    ),
  };
}
