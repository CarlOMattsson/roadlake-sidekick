/**
 * Who a change added to and removed from a reply's recipients since the owner approved it. Pure, no React.
 *
 * The full draft names who a change added and removed since the approval (`approval_withdrawn_recipients`), so the
 * names survive a reload. Where the server names nobody (a list, a poll, or a server that keeps no trace), the notice
 * falls back to what this screen saw while it held the approved copy (DraftEditor.approvedRecipients), and without
 * either says only that the recipients changed.
 */
import {
  draftNotice,
  type DraftPart,
  type DraftEditor,
  type ServerDraft,
} from "./draft-state";
import type { Draft } from "./transport";

/** Recipients a change added and removed since the approval, as the server wrote them. */
export type RecipientChange = {
  added: readonly string[];
  removed: readonly string[];
};

/** What a draft record says of a lost approval. */
export type WithdrawnFacts = Pick<
  Draft,
  | "approval_withdrawn_at"
  | "approval_withdrawn_fields"
  | "approval_withdrawn_recipients"
>;

/**
 * When a change took the owner's approval, the parts that change touched (`approval_withdrawn_at`,
 * `approval_withdrawn_fields`) and, on the full draft, who it added to and removed from the recipients
 * (`approval_withdrawn_recipients`; absent when the server names nobody). The server keeps it until the draft is approved
 * again, so a reload and the phone say it too.
 */
export type Withdrawn = {
  at: string;
  parts: readonly DraftPart[];
  recipients?: RecipientChange;
};

/** "Anna Andersson <anna@example>" as its name and address, without the brackets; anything else as an address alone. */
export function recipientParts(value: string): {
  name: string | null;
  address: string;
} {
  const match = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/.exec(value);
  return match?.[1]
    ? { name: match[1], address: match[2] ?? "" }
    : { name: null, address: value };
}

/** A recipient as a notice names it: the name when the address carries one. */
export function recipientName(value: string): string {
  const { name, address } = recipientParts(value);
  return name ?? address;
}

/** The address a recipient goes to, compared without case. */
function addressOf(recipient: string): string {
  return recipientParts(recipient).address.trim().toLowerCase();
}

/**
 * Who was added to and removed from the recipients since the approval, while the server's mark of the lost approval
 * stands: what this screen saw against the approved copy it held, else what the server names; and, under a change this
 * screen saw during a review, against the copy under review. Null when it is not known or nobody changed.
 */
export function recipientChange(
  editor: Pick<DraftEditor, "notice" | "approvedRecipients">,
  draft: ServerDraft,
): RecipientChange | null {
  const withdrawn = draftNotice({ notice: null }, draft) === "withdrawn";
  if (
    !withdrawn &&
    editor.notice !== "changed" &&
    editor.notice !== "interrupted"
  )
    return null;
  const named = withdrawn ? (draft.withdrawn?.recipients ?? null) : null;
  const before = editor.approvedRecipients;
  if (before === null) return named;
  const had = new Set(before.map(addressOf));
  const has = new Set(draft.recipients.map(addressOf));
  const added = draft.recipients.filter((one) => !had.has(addressOf(one)));
  const removed = before.filter((one) => !has.has(addressOf(one)));
  return added.length + removed.length > 0 ? { added, removed } : named;
}
