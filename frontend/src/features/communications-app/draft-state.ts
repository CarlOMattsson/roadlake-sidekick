/**
 * The reply draft as the editor holds it, and how the server's answers change it. Pure, no React.
 *
 * The rule (plan §5): what the owner typed and has not saved is never written over. A newer server copy that arrives
 * while the editor is dirty becomes a `conflict`, and the owner keeps theirs, takes Claude's, or looks at Claude's
 * first. A server copy that arrives while the editor is clean simply replaces it.
 *
 * The draft has its own version (saving it does not raise the matter's), and `digest` names its text and destination:
 * a summary from a poll carries no text, so a summary that is news makes the room read the matter again (`stale`).
 *
 * An approval (ADR-015) is given to the digest on screen, so after every decision, refused or not, the matter is read
 * again, and nothing more is decided on a copy that is known to be old.
 */
import type { ConfirmationRefusal } from "../mcp-apps/ui/confirmation-text";
import { draftIsNews, stateAfter } from "./queue-state";
import {
  type DraftPart,
  type ServerDraft,
  changedParts,
  draftForm,
  inOrder,
  isLocked,
  serverDraft,
} from "./server-draft";
import type {
  Attachment,
  Decision,
  DraftState,
  DraftSummary,
  DraftText,
} from "./transport";

/** Where each decision of the owner's leaves the draft. */
const DECIDED: Record<Decision, DraftState> = {
  approve: "approved",
  revoke: "ready_for_review",
  reopen: "editing",
};

/** What the line under the text says about saving: nothing during a conflict (nothing failed, a choice waits). */
export type SaveLine = "saving" | "unsaved" | "saved" | "failed" | null;

export function saveLine(editor: DraftEditor): SaveLine {
  if (editor.conflict) return null;
  if (editor.saving) return "saving";
  if (editor.failed) return "failed";
  if (editor.dirty) return "unsaved";
  return editor.server ? "saved" : null;
}

export type DraftEditor = {
  /** The server copy the text on screen rests on; null before the matter has an open draft. */
  server: ServerDraft | null;
  body: string;
  label: string;
  /** The text on screen differs from `server` and is not saved yet. */
  dirty: boolean;
  saving: boolean;
  failed: boolean;
  /** A newer server copy that came while the editor was dirty: the owner decides. */
  conflict: ServerDraft | null;
  /** A summary says the server holds a newer draft than `server`: read the matter again. */
  stale: boolean;
  /**
   * The version the server named when it refused a save as stale: the draft is at least there now. A read that comes
   * back older than that (a copy read before the change landed) is not shown as Claude's version; it is read again
   * once. Absent when the refusal named none.
   */
  atLeast?: number;
  /** The owner's decision that is on its way. */
  deciding: Decision | null;
  /** The decision that did not go through, or whose answer was lost; the matter is read again to tell. */
  refused: Decision | null;
  /** The last decision was refused because the draft had moved on (`conflict`): a change found by it is `interrupted`. */
  conflicted: boolean;
  /** The server refused the approval because this version of the app does not show all of the reply. */
  outdated: boolean;
  /** The decision the phone did not send because the owner's confirmation gave no yes; nothing happened, so nothing is read again. */
  confirmation: ConfirmationRefusal | null;
  /**
   * Why what the owner was about to review, or had approved, is no longer that, as only this screen saw it: another
   * text or destination under a review (`changed`; `interrupted` when an approval ran into it). An approval a change took,
   * and one that ran out, are the server's to say (ServerDraft.withdrawn, ServerDraft.lapsedAt; see draftNotice).
   */
  notice: "changed" | "interrupted" | null;
  /**
   * What the owner was shown to approve, or had approved, has had another draft, text or destination put in its place,
   * and they have not said that they saw it: nothing is approved until they have (`seen`), or have written in it.
   */
  unseen: boolean;
  /**
   * The text held was last shown to the owner under review or as approved, and they have not written in the draft since:
   * a change of it is then told also when it was reopened on the way.
   */
  reviewed: boolean;
  /**
   * What this screen saw change while a `changed` notice or the server's mark of a lost approval stood. It adds to the
   * server's parts where it saw more (a second change after the one that took the approval); empty otherwise.
   */
  changes: readonly DraftPart[];
  /**
   * The recipients of the approved copy, when this screen held it as the change that took the approval came, or of the
   * copy under review; null otherwise. The server keeps which parts changed, not who (see `recipientChange`).
   */
  approvedRecipients: readonly string[] | null;
  /** The files of that same copy, for `fileChange`. */
  approvedFiles: readonly Attachment[] | null;
};

export type DraftAction =
  /** `sent`: the matter's latest reply when it has been sent and no draft is open. */
  | { type: "loaded"; draft: ServerDraft | null; sent?: ServerDraft | null }
  | { type: "typed"; body?: string; label?: string }
  | { type: "saveStarted" }
  /** `head`: the write changed who the reply goes to or its subject, which only a read brings back. */
  | {
      type: "saved";
      summary: DraftSummary;
      sent: DraftText | undefined;
      head?: boolean;
    }
  /** `head`: the form for it says so itself, and keeps what was written. */
  | { type: "saveFailed"; head?: boolean }
  /** The matter can be read again: a save that failed is tried again by itself. */
  | { type: "back" }
  | { type: "saveStale"; currentVersion?: number }
  | { type: "summary"; summary: DraftSummary | null }
  | { type: "decideStarted"; decision: Decision }
  | { type: "decided"; summary: DraftSummary }
  | {
      type: "decideFailed";
      currentVersion?: number;
      conflict?: boolean;
      outdated?: boolean;
      confirmation?: ConfirmationRefusal;
    }
  | { type: "ended" }
  /** Names the copy that was on screen when the owner said so. */
  | { type: "seen"; id: string; digest: string }
  | { type: "keepMine" }
  | { type: "takeTheirs" };

export const EMPTY_EDITOR: DraftEditor = {
  server: null,
  body: "",
  label: "",
  dirty: false,
  saving: false,
  failed: false,
  conflict: null,
  stale: false,
  deciding: null,
  refused: null,
  conflicted: false,
  outdated: false,
  confirmation: null,
  notice: null,
  unseen: false,
  reviewed: false,
  changes: [],
  approvedRecipients: null,
  approvedFiles: null,
};

function inReview({ state }: ServerDraft): boolean {
  return state === "ready_for_review" || state === "approved";
}

export function editorFrom(draft: ServerDraft | null): DraftEditor {
  return draft
    ? {
        ...EMPTY_EDITOR,
        server: draft,
        body: draft.body,
        label: draft.label,
        reviewed: inReview(draft),
      }
    : EMPTY_EDITOR;
}

function sameText(
  a: { body: string; label: string },
  b: { body: string; label: string },
) {
  return a.body === b.body && a.label.trim() === b.label.trim();
}

/** What a fresh read says of the copy the owner was looking at (see DraftEditor.notice), and what changed in it. */
function noticeAfter(
  {
    server: held,
    notice,
    changes,
    approvedRecipients,
    approvedFiles,
    conflicted,
    unseen,
    reviewed,
  }: DraftEditor,
  draft: ServerDraft | null,
  sent: ServerDraft | null,
): Pick<
  DraftEditor,
  "notice" | "unseen" | "changes" | "approvedRecipients" | "approvedFiles"
> {
  const none = {
    notice: null,
    unseen: false,
    changes: [],
    approvedRecipients: null,
    approvedFiles: null,
  };
  // What stands in the place of something the owner has not seen yet is not seen either, also after a read with no draft.
  const missed = { ...none, notice: "changed" as const, unseen: true };
  if (!held) return unseen ? missed : none;
  // The owner was shown it to approve, or approved it, or wrote it and Claude has put another in its place.
  const rewritten =
    held.lastEditedBy === "owner" && draft?.lastEditedBy === "assistant";
  const shown =
    unseen ||
    reviewed ||
    inReview(held) ||
    (rewritten && draft.digest !== held.digest);
  if (!draft) {
    if (!shown) return none;
    if (sent?.id !== held.id) return missed;
    // It left. As it was shown, or with its text erased since and nothing to compare: nothing to tell.
    if (sent.erased || (!unseen && sent.digest === held.digest)) return none;
    return { ...missed, changes: changedParts(held, sent) };
  }
  const other = draft.id !== held.id;
  if (!other && draft.erased) return none;
  if (!shown && (other || isLocked(draft.state))) return none;
  if (other || draft.digest !== held.digest) {
    // A change that took an approval of this draft is the server's to say (draft.withdrawn); another draft, or a change
    // under a review, only this screen saw.
    const next =
      held.state === "approved"
        ? other || !draft.withdrawn
          ? "changed"
          : null
        : held.state === "ready_for_review"
          ? conflicted || notice === "interrupted"
            ? "interrupted"
            : "changed"
          : !shown || (!other && notice === "interrupted")
            ? notice
            : "changed";
    if (next === null && draft.withdrawn === null) return none;
    // A second change under the same notice, or the same lost approval, adds to what the first one named.
    const goesOn =
      (next !== null && next === notice) ||
      (held.withdrawn !== null && held.withdrawn.at === draft.withdrawn?.at);
    // The copy that was approved, or the one under review, is the one to compare with for as long as the same notice or
    // lost approval stands.
    const compared =
      held.state === "approved" || draft.withdrawn === null ? held : null;
    return {
      notice: next,
      unseen: shown,
      changes: inOrder([
        ...(goesOn ? changes : []),
        ...changedParts(held, draft),
      ]),
      approvedRecipients: goesOn
        ? approvedRecipients
        : (compared?.recipients ?? null),
      approvedFiles: goesOn ? approvedFiles : (compared?.files ?? null),
    };
  }
  return draft.state === "approved"
    ? none
    : { notice, unseen, changes, approvedRecipients, approvedFiles };
}

/** Why the copy on screen is not what the owner was about to approve, or had approved. */
export type DraftNotice = "changed" | "interrupted" | "withdrawn" | "lapsed";

/**
 * The notice over the draft: the server's mark of a lost approval while the draft waits for another, so a reload and
 * the phone say the same, else what this screen saw (DraftEditor.notice).
 */
export function draftNotice(
  editor: Pick<DraftEditor, "notice">,
  draft: ServerDraft,
): DraftNotice | null {
  const form = draftForm(draft.state);
  if (draft.withdrawn && (form === "draft" || form === "ready"))
    return "withdrawn";
  if (editor.notice === null && draft.lapsedAt && form === "ready")
    return "lapsed";
  return editor.notice;
}

/** The parts the notice names and the letter marks: the server's, and what this screen saw change besides. */
export function noticeParts(
  editor: Pick<DraftEditor, "notice" | "changes">,
  draft: ServerDraft,
): DraftPart[] {
  const notice = draftNotice(editor, draft);
  if (notice === null || notice === "lapsed") return [];
  return inOrder([
    ...(notice === "withdrawn" ? (draft.withdrawn?.parts ?? []) : []),
    ...editor.changes,
  ]);
}

export function draftReducer(
  state: DraftEditor,
  action: DraftAction,
): DraftEditor {
  switch (action.type) {
    case "loaded": {
      const draft = action.draft;
      // A save is out: its answer decides; the read is taken again after it.
      if (state.saving || state.deciding) return { ...state, stale: true };
      if (
        state.atLeast !== undefined &&
        draft !== null &&
        draft.id === state.server?.id &&
        draft.version < state.atLeast
      )
        // The server said the draft is further on than this copy: read again, once.
        return { ...state, stale: true, atLeast: undefined };
      if (state.atLeast !== undefined) state = { ...state, atLeast: undefined };
      if (!state.dirty)
        return {
          ...editorFrom(draft),
          failed: state.failed,
          ...noticeAfter(state, draft, action.sent ?? null),
          reviewed: draft !== null && (inReview(draft) || state.reviewed),
          // Another version says by itself how it went.
          refused:
            draft?.version === state.server?.version ? state.refused : null,
          outdated: draft?.version === state.server?.version && state.outdated,
          confirmation:
            draft?.version === state.server?.version
              ? state.confirmation
              : null,
        };
      if (draft === null)
        // The draft was closed while the owner wrote: the text stays and the next save starts a new draft.
        return { ...state, server: null, stale: false };
      if (sameText(draft, state))
        return {
          ...state,
          server: draft,
          dirty: false,
          conflict: null,
          stale: false,
        };
      if (
        state.server &&
        draft.id === state.server.id &&
        draft.version === state.server.version
      )
        // The same text, read whole: what a write of the recipients changed is only in a read.
        return { ...state, server: draft, stale: false };
      return { ...state, conflict: draft, stale: false };
    }
    case "typed": {
      const body = action.body ?? state.body;
      const label = action.label ?? state.label;
      const base = state.server ?? { body: "", label: "" };
      return {
        ...state,
        body,
        label,
        dirty: !sameText({ body, label }, base),
        failed: false,
        unseen: false,
        reviewed: false,
        notice: null,
        changes: [],
      };
    }
    case "saveStarted":
      return {
        ...state,
        saving: true,
        failed: false,
        refused: null,
        confirmation: null,
        notice: null,
        changes: [],
      };
    case "saved": {
      const sent = action.sent ?? state.server ?? { body: "", label: "" };
      const server = serverDraft(
        action.summary,
        sent.body,
        sent.label,
        state.server,
      );
      const closed =
        action.summary.state === "cancelled" ||
        action.summary.closed_at !== null;
      if (closed) return { ...EMPTY_EDITOR, stale: state.stale };
      return {
        ...state,
        server,
        saving: false,
        dirty: !sameText(state, server),
        // Approving needs what only a read brings: the whole destination and the proof of the decision. After a write of
        // the head the recipients held are the old ones under the new digest: nothing goes on from them.
        ...(server.state === "ready_for_review" || action.head
          ? { stale: true, atLeast: server.version }
          : {}),
      };
    }
    case "decideStarted":
      return {
        ...state,
        deciding: action.decision,
        refused: null,
        outdated: false,
        confirmation: null,
        notice: null,
        changes: [],
      };
    case "decided":
      return {
        ...state,
        server: serverDraft(
          action.summary,
          state.body,
          state.label,
          state.server,
        ),
        deciding: null,
        // Only the draft's own state says that it was decided, never that an answer came.
        refused:
          state.deciding && DECIDED[state.deciding] !== action.summary.state
            ? state.deciding
            : null,
        stale: true,
        atLeast: action.summary.version,
      };
    case "decideFailed":
      // The confirmation gave no yes: nothing was sent, so the copy is as current as before and is not read again.
      if (action.confirmation)
        return {
          ...state,
          deciding: null,
          refused: null,
          confirmation: action.confirmation,
        };
      return {
        ...state,
        deciding: null,
        // Trying again would be refused again: the app needs an update, and that is what is said.
        refused: action.outdated ? null : state.deciding,
        outdated: action.outdated === true,
        conflicted: state.deciding === "approve" && action.conflict === true,
        stale: true,
        ...(action.currentVersion !== undefined
          ? { atLeast: action.currentVersion }
          : {}),
      };
    case "ended":
      // The state ran out by itself: shown at once, and the matter is read again for what can be decided now.
      return state.server &&
        stateAfter(state.server.state) !== state.server.state
        ? {
            ...state,
            server: {
              ...state.server,
              state: stateAfter(state.server.state),
              approvalEndsAt: null,
              lapsedAt:
                state.server.state === "approved"
                  ? state.server.approvalEndsAt
                  : null,
              decisions: undefined,
            },
            notice: null,
            changes: [],
            stale: true,
          }
        : state;
    case "seen":
      return state.server?.id === action.id &&
        state.server.digest === action.digest
        ? { ...state, unseen: false }
        : state;
    case "saveFailed":
      return { ...state, saving: false, failed: !action.head };
    case "back":
      return state.failed ? { ...state, failed: false } : state;
    case "saveStale":
      // The version the save named is old: the room reads the matter again, and `loaded` decides.
      return {
        ...state,
        saving: false,
        stale: true,
        ...(action.currentVersion !== undefined
          ? { atLeast: action.currentVersion }
          : {}),
      };
    case "summary": {
      const summary = action.summary;
      if (state.saving || state.deciding) return state;
      if (summary === null)
        return state.server === null ? state : { ...state, stale: true };
      if (state.server && summary.id === state.server.id) {
        if (!draftIsNews(state.server, summary)) return state;
        if (summary.version < state.server.version) return state;
      }
      if (state.conflict && !draftIsNews(state.conflict, summary)) return state;
      return { ...state, stale: true };
    }
    case "keepMine":
      // The owner's text goes on Claude's version: the next save names it, so it replaces Claude's on purpose.
      return state.conflict
        ? { ...state, server: state.conflict, conflict: null, dirty: true }
        : state;
    case "takeTheirs":
      return state.conflict ? { ...editorFrom(state.conflict) } : state;
  }
}
