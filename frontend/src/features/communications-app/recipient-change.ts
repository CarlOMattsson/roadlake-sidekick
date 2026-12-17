/**
 * Who a change added to and removed from a reply's recipients since the owner approved it. Pure, no React.
 *
 * The server keeps which parts of the reply a change touched until the next approval (`approval_withdrawn_fields`), not
 * who was added or removed: that is known only while this screen held the approved copy as the change came
 * (DraftEditor.approvedRecipients). A fresh read says that the recipients changed, and no more.
 */
import { draftNotice, type DraftEditor, type ServerDraft } from "./draft-state";

/** Recipients a change added and removed since the approval, as the server wrote them. */
export type RecipientChange = {
  added: readonly string[];
  removed: readonly string[];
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

/** The address a recipient goes to, compared without case. */
function addressOf(recipient: string): string {
  return recipientParts(recipient).address.trim().toLowerCase();
}

/**
 * Who was added to and removed from the recipients since the approval, while the server's mark of the lost approval
 * stands and this screen held the approved copy; null when it is not known or nobody changed.
 */
export function recipientChange(
  editor: Pick<DraftEditor, "approvedRecipients">,
  draft: ServerDraft,
): RecipientChange | null {
  const before = editor.approvedRecipients;
  if (before === null || draftNotice({ notice: null }, draft) !== "withdrawn")
    return null;
  const had = new Set(before.map(addressOf));
  const has = new Set(draft.recipients.map(addressOf));
  const added = draft.recipients.filter((one) => !had.has(addressOf(one)));
  const removed = before.filter((one) => !has.has(addressOf(one)));
  return added.length + removed.length > 0 ? { added, removed } : null;
}
