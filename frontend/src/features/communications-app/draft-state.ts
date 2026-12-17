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
import { hiddenIn } from "./hidden-text";
import { draftIsNews, stateAfter } from "./queue-state";
import type {
  Decision,
  Delivery,
  Draft,
  DraftState,
  DraftSummary,
  DraftText,
  DraftWrite,
  ReplyTarget,
  SourceKind,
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
  /** Where it goes in the writer's words. No part of what is approved: the fields below are. */
  label: string;
  /** The service it is sent through; null until someone names it, and the rest is then empty. */
  provider: SourceKind | null;
  account: string | null;
  recipients: readonly string[];
  subject: string | null;
  replyTarget: ReplyTarget | null;
  /** The attempts to send it, newest first. */
  deliveries: readonly Delivery[];
  /** When the owner's approval ends, on the server's clock; null unless it holds. */
  approvalEndsAt: string | null;
  /** The approval a change took, as the server keeps it until the next approval; null when none was lost so. */
  withdrawn: Withdrawn | null;
  /** The text of a sent reply was erased after a day. */
  erased: boolean;
  /** What can be decided from here, as the read of this very copy said; absent until that read has come. */
  decisions?: readonly Decision[];
};

/**
 * When a change took the owner's approval, and the parts that change touched (`approval_withdrawn_at`,
 * `approval_withdrawn_fields`). The server keeps it until the draft is approved again, so a reload and the phone say it
 * too.
 */
export type Withdrawn = { at: string; parts: readonly DraftPart[] };

/** The forms the draft's card takes (design 2.5, 2.6): written, to approve, and what became of it. */
export type DraftForm =
  "draft" | "ready" | "approved" | "sending" | "sent" | "failed" | "uncertain";

const FORMS: Record<DraftState, DraftForm> = {
  editing: "draft",
  ready_for_review: "ready",
  approved: "approved",
  delivery_pending: "sending",
  sent: "sent",
  failed: "failed",
  delivery_unknown: "uncertain",
  cancelled: "draft",
};

export function draftForm(state: DraftState): DraftForm {
  return FORMS[state];
}

/** The server refuses a change of the text in these states: it may be on its way, or the owner reopens it first. */
export function isLocked(state: DraftState): boolean {
  return !["editing", "ready_for_review", "approved"].includes(state);
}

/** Where each decision of the owner's leaves the draft. */
const DECIDED: Record<Decision, DraftState> = {
  approve: "approved",
  revoke: "ready_for_review",
  reopen: "editing",
};

/** What an approval still lacks: text, the service to send through, or somewhere to go. */
export type Missing = "text" | "service" | "recipient";

export function missingFor(draft: ServerDraft): Missing[] {
  const missing: Missing[] = [];
  if (draft.body.trim() === "") missing.push("text");
  if (draft.provider === null) missing.push("service");
  if (draft.recipients.length === 0 && draft.replyTarget === null)
    missing.push("recipient");
  return missing;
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

/** The parts of a reply an approval covers, as the owner reads them: what a change since they looked can have touched. */
export type DraftPart = "recipients" | "from" | "subject" | "thread" | "text";

const PARTS: readonly (readonly [
  DraftPart,
  (draft: ServerDraft) => unknown,
])[] = [
  ["recipients", (draft) => draft.recipients],
  ["from", (draft) => [draft.provider, draft.account]],
  ["subject", (draft) => draft.subject],
  ["thread", (draft) => draft.replyTarget],
  ["text", (draft) => draft.body],
];

/** The server's names of the covered parts (WITHDRAWN_FIELDS), as the letter names them. */
const SERVER_PARTS: Record<
  DraftSummary["approval_withdrawn_fields"][number],
  DraftPart
> = {
  recipients: "recipients",
  account: "from",
  subject: "subject",
  thread: "thread",
  body: "text",
};

/** The server's mark of a lost approval. A summary from a server that keeps none reads as none. */
export function withdrawnOf(
  summary: Partial<
    Pick<DraftSummary, "approval_withdrawn_at" | "approval_withdrawn_fields">
  >,
): Withdrawn | null {
  const at = summary.approval_withdrawn_at;
  if (!at) return null;
  const fields = summary.approval_withdrawn_fields ?? [];
  return { at, parts: inOrder(fields.map((field) => SERVER_PARTS[field])) };
}

/** `parts` once each, in the letter's order. */
function inOrder(parts: readonly DraftPart[]): DraftPart[] {
  return PARTS.map(([part]) => part).filter((part) => parts.includes(part));
}

/** What differs between the copy the owner saw and the one the server holds now, in the letter's order. */
export function changedParts(seen: ServerDraft, now: ServerDraft): DraftPart[] {
  return PARTS.flatMap(([part, of]) =>
    JSON.stringify(of(seen)) === JSON.stringify(of(now)) ? [] : [part],
  );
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
  /** The decision the phone did not send because the owner's confirmation gave no yes; nothing happened, so nothing is read again. */
  confirmation: ConfirmationRefusal | null;
  /**
   * Why what the owner was about to review, or had approved, is no longer that, as only this screen saw it: another
   * text or destination under a review (`changed`), or 24 hours have passed (`lapsed`). An approval a change took is
   * the server's to say (ServerDraft.withdrawn, see draftNotice).
   */
  notice: "changed" | "lapsed" | null;
  /**
   * What this screen saw change while a `changed` notice or the server's mark of a lost approval stood. It adds to the
   * server's parts where it saw more (a second change after the one that took the approval); empty otherwise.
   */
  changes: readonly DraftPart[];
  /**
   * The recipients of the approved copy, when this screen held it as the change that took the approval came; null
   * otherwise. The server keeps which parts changed, not who was added or removed (see `recipientChange`).
   */
  approvedRecipients: readonly string[] | null;
};

export type DraftAction =
  | { type: "loaded"; draft: ServerDraft | null }
  | { type: "typed"; body?: string; label?: string }
  | { type: "saveStarted" }
  | { type: "saved"; summary: DraftSummary; sent: DraftText | undefined }
  | { type: "saveFailed" }
  | { type: "saveStale"; currentVersion?: number }
  | { type: "summary"; summary: DraftSummary | null }
  | { type: "decideStarted"; decision: Decision }
  | { type: "decided"; summary: DraftSummary }
  | {
      type: "decideFailed";
      currentVersion?: number;
      confirmation?: ConfirmationRefusal;
    }
  | { type: "ended" }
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
  confirmation: null,
  notice: null,
  changes: [],
  approvedRecipients: null,
};

/** The open draft of a matter's drafts (newest first), with its text. A closed draft is not the one being written. */
export function openDraft(
  drafts: readonly Draft[],
  decisions?: readonly Decision[],
): ServerDraft | null {
  const draft = drafts.find(
    (one) => one.closed_at === null && one.state !== "cancelled",
  );
  return draft ? { ...wholeDraft(draft), decisions } : null;
}

/** The reply that was sent, when the matter has no open draft after it. */
export function sentDraft(drafts: readonly Draft[]): ServerDraft | null {
  const [last] = drafts;
  return last?.state === "sent" ? wholeDraft(last) : null;
}

function wholeDraft(draft: Draft): ServerDraft {
  return {
    ...serverDraft(draft, draft.body),
    recipients: draft.recipients,
    subject: draft.subject,
    replyTarget: draft.reply_target,
    deliveries: draft.deliveries,
    erased: draft.body_erased_at !== null,
  };
}

/** A draft from its summary and the text held. What a summary leaves out stays as `held` had it: a write of the
 *  owner's does not touch it. */
function serverDraft(
  summary: DraftSummary,
  body: string,
  label?: string,
  held?: ServerDraft | null,
): ServerDraft {
  const same = held?.id === summary.id ? held : null;
  return {
    recipients: same?.recipients ?? [],
    subject: same?.subject ?? null,
    replyTarget: same?.replyTarget ?? null,
    deliveries: same?.deliveries ?? [],
    erased: same?.erased ?? false,
    id: summary.id,
    version: summary.version,
    digest: summary.digest,
    state: summary.state,
    lastEditedBy: summary.last_edited_by,
    updatedAt: summary.updated_at,
    body,
    label: label ?? summary.destination.label ?? "",
    provider: summary.destination.provider,
    account: summary.destination.account_label,
    approvalEndsAt: summary.approval_expires_at,
    withdrawn: withdrawnOf(summary),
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

/** What a fresh read says of the copy the owner was looking at (see DraftEditor.notice), and what changed in it. */
function noticeAfter(
  { server: held, notice, changes, approvedRecipients }: DraftEditor,
  draft: ServerDraft | null,
): Pick<DraftEditor, "notice" | "changes" | "approvedRecipients"> {
  const none = { notice: null, changes: [], approvedRecipients: null };
  if (!held || draft?.id !== held.id || isLocked(draft.state)) return none;
  if (draft.digest !== held.digest) {
    // A change that took an approval is the server's to say (draft.withdrawn); one under a review only this screen saw.
    const next =
      held.state === "approved"
        ? null
        : held.state === "ready_for_review"
          ? "changed"
          : notice;
    if (next === null && draft.withdrawn === null) return none;
    // A second change under the same notice, or the same lost approval, adds to what the first one named.
    const goesOn =
      (next !== null && next === notice) ||
      (held.withdrawn !== null && held.withdrawn.at === draft.withdrawn?.at);
    return {
      notice: next,
      changes: inOrder([
        ...(goesOn ? changes : []),
        ...changedParts(held, draft),
      ]),
      // The copy that was approved is the one to compare with for as long as the same lost approval stands.
      approvedRecipients:
        draft.withdrawn === null
          ? null
          : held.state === "approved"
            ? held.recipients
            : goesOn
              ? approvedRecipients
              : null,
    };
  }
  return draft.state === "approved"
    ? none
    : { notice, changes, approvedRecipients };
}

/** Why the copy on screen is not what the owner was about to approve, or had approved. */
export type DraftNotice = "changed" | "withdrawn" | "lapsed";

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
          ...noticeAfter(state, draft),
          // Another version says by itself how it went.
          refused:
            draft?.version === state.server?.version ? state.refused : null,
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
        // Approving needs what only a read brings: the whole destination and the proof of the decision.
        ...(server.state === "ready_for_review"
          ? { stale: true, atLeast: server.version }
          : {}),
      };
    }
    case "decideStarted":
      return {
        ...state,
        deciding: action.decision,
        refused: null,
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
        refused: state.deciding,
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
              decisions: undefined,
            },
            notice: state.server.state === "approved" ? "lapsed" : null,
            changes: [],
            stale: true,
          }
        : state;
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
