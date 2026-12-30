/**
 * A reply as the server gives it, in the form the room works with: what it says, where it goes, what goes with it, what
 * an approval of it allows and what became of it. Pure, no React. How the editor holds it is in draft-state.ts.
 */
import type { Withdrawn, WithdrawnFacts } from "./recipient-change";
import { sourceUrl } from "./sources";
import type {
  Attachment,
  Decision,
  Delivery,
  DeliveryMode,
  Draft,
  DraftState,
  DraftSummary,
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
  /** The files that go with it, as Claude described them. */
  files: readonly Attachment[];
  /** What an approval allows: a sending, or a draft at the service. */
  mode: DeliveryMode;
  /**
   * The reply holds something this app does not know how to show: the server says so (any `approval_requires`, whatever
   * its value), or its delivery mode is one this version has no words for. It is then never approved here.
   */
  needsUpdate: boolean;
  /** The attempts to send it, newest first. */
  deliveries: readonly Delivery[];
  /** When the owner's approval ends, on the server's clock; null unless it holds. */
  approvalEndsAt: string | null;
  /** The approval a change took, as the server keeps it until the next approval; null when none was lost so. */
  withdrawn: Withdrawn | null;
  /** When the owner's approval ran out with nothing sent, until the next approval or change; null when none did. */
  lapsedAt: string | null;
  /** The text of a sent reply was erased after a day. */
  erased: boolean;
  /** What can be decided from here, as the read of this very copy said; absent until that read has come. */
  decisions?: readonly Decision[];
};

/** The forms the draft's card takes (design 2.5, 2.6): written, to approve, and what became of it. */
export type DraftForm =
  | "draft"
  | "ready"
  | "approved"
  | "sending"
  | "drafted"
  | "sent"
  | "failed"
  | "uncertain";

const FORMS: Record<DraftState, DraftForm> = {
  editing: "draft",
  ready_for_review: "ready",
  approved: "approved",
  delivery_pending: "sending",
  provider_draft: "drafted",
  sent: "sent",
  failed: "failed",
  delivery_unknown: "uncertain",
  cancelled: "draft",
};

export function draftForm(state: DraftState): DraftForm {
  return FORMS[state];
}

/** The owner has approved the reply and what comes next happens in Claude or at the service, so it can move unseen. */
export function isHandedOver(state: DraftState): boolean {
  return ["approved", "sending", "drafted", "uncertain"].includes(
    draftForm(state),
  );
}

/** The server refuses a change of the text in these states: it may be on its way, or the owner reopens it first. */
export function isLocked(state: DraftState): boolean {
  return !["editing", "ready_for_review", "approved"].includes(state);
}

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

/** The parts of a reply an approval covers, as the owner reads them: what a change since they looked can have touched. */
export type DraftPart =
  "recipients" | "from" | "subject" | "thread" | "text" | "files" | "delivery";

const PARTS: readonly (readonly [
  DraftPart,
  (draft: ServerDraft) => unknown,
])[] = [
  ["recipients", (draft) => draft.recipients],
  ["from", (draft) => [draft.provider, draft.account]],
  ["delivery", (draft) => draft.mode],
  ["subject", (draft) => draft.subject],
  ["thread", (draft) => draft.replyTarget],
  ["text", (draft) => draft.body],
  ["files", (draft) => draft.files],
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
  attachments: "files",
  delivery_mode: "delivery",
};

/** The server's mark of a lost approval. A summary from a server that keeps none reads as none. */
export function withdrawnOf(
  summary: Partial<WithdrawnFacts>,
): Withdrawn | null {
  const at = summary.approval_withdrawn_at;
  if (!at) return null;
  const fields = summary.approval_withdrawn_fields ?? [];
  const named = summary.approval_withdrawn_recipients;
  const files = summary.approval_withdrawn_attachments;
  return {
    at,
    parts: inOrder(fields.map((field) => SERVER_PARTS[field])),
    ...(named && named.added.length + named.removed.length > 0
      ? { recipients: { added: named.added, removed: named.removed } }
      : {}),
    ...(files && files.added.length + files.removed.length > 0
      ? { files: { added: files.added, removed: files.removed } }
      : {}),
  };
}

/** `parts` once each, in the letter's order. */
export function inOrder(parts: readonly DraftPart[]): DraftPart[] {
  return PARTS.map(([part]) => part).filter((part) => parts.includes(part));
}

/** What differs between the copy the owner saw and the one the server holds now, in the letter's order. */
export function changedParts(seen: ServerDraft, now: ServerDraft): DraftPart[] {
  return PARTS.flatMap(([part, of]) =>
    JSON.stringify(of(seen)) === JSON.stringify(of(now)) ? [] : [part],
  );
}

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
    files: draft.attachments ?? [],
    needsUpdate:
      (draft.approval_requires ?? null) !== null || modeOf(draft) === undefined,
    deliveries: draft.deliveries,
    erased: draft.body_erased_at !== null,
    withdrawn: withdrawnOf(draft),
  };
}

/** The message or thread to look in: where the attempt says it went, else the one the reply answers. */
export function threadUrl(draft: ServerDraft): string | null {
  return (
    sourceUrl(draft.deliveries[0]?.message ?? draft.replyTarget)?.href ?? null
  );
}

/** The draft's delivery mode when this version has words for it; a server from before the modes only sends. */
export function modeOf(summary: DraftSummary): DeliveryMode | undefined {
  const mode: string = summary.destination.delivery_mode ?? "send";
  return mode === "send" || mode === "provider_draft" ? mode : undefined;
}

/** A draft from its summary and the text held. What a summary leaves out stays as `held` had it: a write of the
 *  owner's does not touch it. */
export function serverDraft(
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
    files: same?.files ?? [],
    mode: modeOf(summary) ?? "send",
    needsUpdate: (same?.needsUpdate ?? false) || modeOf(summary) === undefined,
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
    lapsedAt: summary.approval_lapsed_at ?? null,
  };
}
