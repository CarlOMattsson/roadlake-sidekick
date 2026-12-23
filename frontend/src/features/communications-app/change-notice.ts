/**
 * The words a draft whose approval was taken says of what changed: the body of the notice over the letter and the one line
 * over the buttons. Pure, no React.
 */
import type { DraftNotice, DraftPart } from "./draft-state";
import type { CommunicationsLabels } from "./labels";
import { recipientParts, type RecipientChange } from "./recipient-change";

/**
 * A recipient added or removed as a notice names it: always by address, after the name when it carries one
 * ("Anna (anna@example.se)"), so an address swapped under the same name is seen.
 */
function recipientName(value: string): string {
  const { name, address } = recipientParts(value);
  return name ? `${name} (${address})` : address;
}

/**
 * What the notice says under its title: that the change came while the owner confirmed (`interrupted`), what changed,
 * when the two copies tell, and what to do now. Recipients added or removed since the approval, or since the review the
 * change came under, are named when this screen saw who; a fresh read only knows that they changed.
 */
export function noticeBody(
  labels: CommunicationsLabels,
  notice: DraftNotice,
  changes: readonly DraftPart[],
  given: RecipientChange | null,
  recipientCount: number,
): string {
  const t = labels.approval;
  // Lists that name nobody tell no more than no lists.
  const recipients =
    given && given.added.length + given.removed.length > 0 ? given : null;
  if (notice === "lapsed" || changes.length === 0) return t[`${notice}Body`];
  const list = (words: readonly string[]) =>
    new Intl.ListFormat(labels.dateLocale).format(words);
  const parts = (of: readonly DraftPart[]) =>
    list(of.map((part) => t.partNames[part]));
  const rest = changes.filter((part) => part !== "recipients");
  const named = recipients && [
    recipients.added.length > 0
      ? t.recipientsAdded(list(recipients.added.map(recipientName)))
      : null,
    recipients.removed.length > 0
      ? t.recipientsRemoved(list(recipients.removed.map(recipientName)))
      : null,
    rest.length > 0 ? t.changedAlso(parts(rest)) : null,
  ];
  if (notice !== "withdrawn")
    return [
      notice === "interrupted" ? t.interruptedLead : null,
      ...(named ?? [t.changedWhat(parts(changes))]),
      t.changedBody,
    ]
      .filter(Boolean)
      .join(" ");
  if (named === null) {
    // The recipients changed and nobody can say who: the owner is sent to all of them, not shown a guess.
    if (rest.length === changes.length)
      return `${t.changedSince(parts(changes))} ${t.approveAgain}`;
    return [
      t.recipientsUnknown(recipientCount),
      rest.length > 0 ? t.changedAlso(parts(rest)) : null,
    ]
      .filter(Boolean)
      .join(" ");
  }
  return [...named, t.approveAgain].filter(Boolean).join(" ");
}

/**
 * One line over the buttons of a draft whose approval was taken: what approving again covers. The recipients as they now
 * stand and who was added or removed when that is known, else only that they changed; other parts as "Changed since you
 * approved". Null when nothing is known to have changed.
 */
export function changeSummary(
  labels: CommunicationsLabels,
  changes: readonly DraftPart[],
  recipients: RecipientChange | null,
  recipientCount: number,
): string | null {
  const t = labels.approval;
  const list = (words: readonly string[]) =>
    new Intl.ListFormat(labels.dateLocale).format(words);
  const known =
    recipients !== null &&
    recipients.added.length + recipients.removed.length > 0;
  if (!known && !changes.includes("recipients")) {
    return changes.length > 0
      ? t.changedSince(list(changes.map((part) => t.partNames[part])))
      : null;
  }
  const named = (people: readonly string[]) => list(people.map(recipientName));
  return [
    t.summaryTo(recipientCount),
    recipients !== null && recipients.added.length > 0
      ? t.summaryAdded(recipients.added.length, named(recipients.added))
      : null,
    recipients !== null && recipients.removed.length > 0
      ? t.summaryRemoved(recipients.removed.length, named(recipients.removed))
      : null,
    known ? null : t.summaryUnknown,
  ]
    .filter(Boolean)
    .join(" · ");
}
