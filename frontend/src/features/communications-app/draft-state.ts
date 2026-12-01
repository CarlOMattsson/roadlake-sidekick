/**
 * The reply draft as the editor holds it, and how the server's answers change it. Pure, no React.
 *
 * The rule (plan §5): what the owner typed and has not saved is never written over. A newer server copy that arrives
 * while the editor is dirty becomes a `conflict`, and the owner keeps theirs, takes Claude's, or looks at Claude's
 * first. A server copy that arrives while the editor is clean simply replaces it.
 *
 * The draft has its own version (saving it does not raise the matter's), and `digest` names its text and destination:
 * a summary from a poll carries no text, so a summary that is news makes the room read the matter again (`stale`).
 */
import { draftIsNews } from "./queue-state";
import type {
  Draft,
  DraftState,
  DraftSummary,
  DraftText,
  DraftWrite,
} from "./transport";

/** A draft with its text, as get_communication_item gives it (or as a save left it). */
export type ServerDraft = {
  id: string;
  version: number;
  digest: string;
  state: DraftState;
  lastEditedBy: "owner" | "assistant";
  /** When the draft was last written (ISO): the time in "Claude skrev 09:12". */
  updatedAt: string;
  body: string;
  label: string;
};

/**
 * The forms the draft's card takes (design 2.5, 2.6). Phase 1 has the first two. The last three belong to phase 2's
 * send approval (ADR-015) and are reserved: no draft today is in them, so nothing renders them yet.
 */
export type DraftForm = "draft" | "ready" | "approved" | "sent" | "uncertain";

/** The card's form for a draft state of today. */
export function draftForm(state: DraftState): DraftForm {
  return state === "ready_for_review" ? "ready" : "draft";
}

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
};

export type DraftAction =
  | { type: "loaded"; draft: ServerDraft | null }
  | { type: "typed"; body?: string; label?: string }
  | { type: "saveStarted" }
  | { type: "saved"; summary: DraftSummary; sent: DraftText | undefined }
  | { type: "saveFailed" }
  | { type: "saveStale"; currentVersion?: number }
  | { type: "summary"; summary: DraftSummary | null }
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
};

/** The open draft of a matter's drafts (newest first), with its text. A closed draft is not the one being written. */
export function openDraft(drafts: readonly Draft[]): ServerDraft | null {
  const draft = drafts.find(
    (one) => one.closed_at === null && one.state !== "cancelled",
  );
  return draft ? serverDraft(draft, draft.body) : null;
}

function serverDraft(
  summary: DraftSummary,
  body: string,
  label?: string,
): ServerDraft {
  return {
    id: summary.id,
    version: summary.version,
    digest: summary.digest,
    state: summary.state,
    lastEditedBy: summary.last_edited_by,
    updatedAt: summary.updated_at,
    body,
    label: label ?? summary.destination.label ?? "",
  };
}

export function editorFrom(draft: ServerDraft | null): DraftEditor {
  return draft
    ? { ...EMPTY_EDITOR, server: draft, body: draft.body, label: draft.label }
    : EMPTY_EDITOR;
}

function sameText(
  a: { body: string; label: string },
  b: { body: string; label: string },
) {
  return a.body === b.body && a.label.trim() === b.label.trim();
}

export function draftReducer(
  state: DraftEditor,
  action: DraftAction,
): DraftEditor {
  switch (action.type) {
    case "loaded": {
      const draft = action.draft;
      // A save is out: its answer decides; the read is taken again after it.
      if (state.saving) return { ...state, stale: true };
      if (
        state.atLeast !== undefined &&
        draft !== null &&
        draft.id === state.server?.id &&
        draft.version < state.atLeast
      )
        // The server said the draft is further on than this copy: read again, once.
        return { ...state, stale: true, atLeast: undefined };
      if (state.atLeast !== undefined) state = { ...state, atLeast: undefined };
      if (!state.dirty) return { ...editorFrom(draft), failed: state.failed };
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
        return { ...state, stale: false };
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
      };
    }
    case "saveStarted":
      return { ...state, saving: true, failed: false };
    case "saved": {
      const sent = action.sent ?? state.server ?? { body: "", label: "" };
      const server = serverDraft(action.summary, sent.body, sent.label);
      const closed =
        action.summary.state === "cancelled" ||
        action.summary.closed_at !== null;
      if (closed) return { ...EMPTY_EDITOR, stale: state.stale };
      return {
        ...state,
        server,
        saving: false,
        dirty: !sameText(state, server),
      };
    }
    case "saveFailed":
      return { ...state, saving: false, failed: true };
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
      if (state.saving) return state;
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

/** Whether the debounced save may run now. */
export function shouldAutosave(state: DraftEditor): boolean {
  return (
    state.dirty && !state.saving && state.conflict === null && !state.stale
  );
}
