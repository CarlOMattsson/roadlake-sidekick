/**
 * The words a draft whose approval was taken says of what changed: the body of the notice over the letter and the one line
 * over the buttons. Pure, no React.
 */
import {
  draftNotice,
  noticeParts,
  type DraftEditor,
  type DraftNotice,
} from "./draft-state";
import { type DraftPart, type ServerDraft } from "./server-draft";
import { fileChange, type FileChange } from "./file-change";
import { shortName } from "./file-text";
import type { CommunicationsLabels } from "./labels";
import {
  recipientChange,
  recipientParts,
  type RecipientChange,
} from "./recipient-change";
import type { DeliveryMode } from "./transport";

/** What a change did to a reply, as far as it is known, and what the reply holds now. */
export type ChangeFacts = {
  parts: readonly DraftPart[];
  /** Who was added and removed; null (or two empty lists) when nobody can say. */
  recipients: RecipientChange | null;
  files: FileChange | null;
  /** The reply as it stands: how many it goes to, how many files go along, and what approving it allows. */
  recipientCount: number;
  fileCount: number;
  mode: DeliveryMode;
};

/** The change as the editor and the server tell it, for the notice, the marks in the letter and the line over the buttons. */
export function changeFacts(
  editor: DraftEditor,
  server: ServerDraft,
): ChangeFacts {
  return {
    parts: noticeParts(editor, server),
    recipients: recipientChange(editor, server),
    files: fileChange(editor, server),
    recipientCount: server.recipients.length,
    fileCount: server.files.length,
    mode: server.mode,
  };
}

/**
 * A recipient added or removed as a notice names it: always by address, after the name when it carries one
 * ("Anna (anna@example.se)"), so an address swapped under the same name is seen.
 */
function recipientName(value: string): string {
  const { name, address } = recipientParts(value);
  return name ? `${name} (${address})` : address;
}

/** Files a sentence names; the letter marks every one of them, so the rest are only counted here. */
const NAMED_FILES = 3;

type Words = (list: readonly string[]) => string;
const wordsIn = (labels: CommunicationsLabels): Words => {
  const format = new Intl.ListFormat(labels.dateLocale);
  return (words) => format.format(words);
};

/** The names isolated from each other's writing direction, so an ending is never read as part of the next one. */
function fileNames(
  names: readonly string[],
  list: Words,
  labels: CommunicationsLabels,
): string {
  const rest = names.length - NAMED_FILES;
  const shown = names.slice(0, rest > 0 ? NAMED_FILES : undefined);
  return list([
    ...shown.map(isolated),
    ...(rest > 0 ? [labels.files.more(rest)] : []),
  ]);
}

/** A left-to-right isolate (U+2066 … U+2069) only round a name that has letters running right to left: nothing is added to an ordinary one. */
function isolated(name: string): string {
  const short = shortName(name);
  return /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u.test(
    short,
  )
    ? `\u2066${short}\u2069`
    : short;
}

/**
 * What the notice says under its title: that the change came while the owner confirmed (`interrupted`), what changed,
 * when the two copies tell, and what to do now. Recipients and files added or removed since the approval, or since the
 * review the change came under, are named when it is known which; the delivery is always said as it now is.
 */
export function noticeBody(
  labels: CommunicationsLabels,
  notice: DraftNotice,
  { parts: changes, recipients, files, recipientCount, mode }: ChangeFacts,
): string {
  const t = labels.approval;
  if (notice === "lapsed" || changes.length === 0) return t[`${notice}Body`];
  const list = wordsIn(labels);
  const lost = notice === "withdrawn";
  const known = named(recipients);
  // The recipients changed and nobody can say who: the owner is sent to all of them, not shown a guess.
  const checkAll = lost && !known && changes.includes("recipients");
  const said = [
    checkAll ? t.recipientsUnknown(recipientCount) : null,
    known && known.added.length > 0
      ? t.recipientsAdded(list(known.added.map(recipientName)))
      : null,
    known && known.removed.length > 0
      ? t.recipientsRemoved(list(known.removed.map(recipientName)))
      : null,
    ...(files
      ? (["added", "removed", "replaced"] as const).map((what) =>
          files[what].length > 0
            ? labels.files[what](fileNames(files[what], list, labels))
            : null,
        )
      : []),
    changes.includes("delivery") ? t.modeNow[mode] : null,
  ].filter(Boolean);
  const rest = changes.filter(
    (part) =>
      !(part === "recipients" && (known || checkAll)) &&
      !(part === "files" && files) &&
      part !== "delivery",
  );
  const others = list(rest.map((part) => t.partNames[part]));
  return [
    notice === "interrupted" ? t.interruptedLead : null,
    ...said,
    rest.length === 0
      ? null
      : said.length > 0
        ? t.changedAlso(others)
        : lost
          ? t.changedSince(others)
          : t.changedWhat(others),
    checkAll ? null : lost ? t.approveAgain : t.changedBody,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Lists that name nobody tell no more than no lists. */
function named(change: RecipientChange | null): RecipientChange | null {
  return change && change.added.length + change.removed.length > 0
    ? change
    : null;
}

/**
 * One line over the buttons of a draft whose approval was taken: what approving again covers. The recipients as they now
 * stand and who was added or removed when that is known, else only that they changed; the files in the same way; other
 * parts as "Changed since you approved". Null when nothing is known to have changed.
 */
export function changeSummary(
  labels: CommunicationsLabels,
  { parts: changes, recipients, files, recipientCount, fileCount }: ChangeFacts,
): string | null {
  const t = labels.approval;
  const list = wordsIn(labels);
  const known = named(recipients);
  const people = known !== null || changes.includes("recipients");
  if (!people && !files)
    return changes.length > 0
      ? t.changedSince(list(changes.map((part) => t.partNames[part])))
      : null;
  const who = (names: readonly string[]) => list(names.map(recipientName));
  const which = (names: readonly string[]) => fileNames(names, list, labels);
  return [
    ...(people
      ? [
          t.summaryTo(recipientCount),
          known && known.added.length > 0
            ? t.summaryAdded(known.added.length, who(known.added))
            : null,
          known && known.removed.length > 0
            ? t.summaryRemoved(known.removed.length, who(known.removed))
            : null,
          known ? null : t.summaryUnknown,
        ]
      : []),
    ...(files
      ? [
          labels.files.count(fileCount),
          files.added.length > 0
            ? t.summaryAdded(files.added.length, which(files.added))
            : null,
          files.removed.length > 0
            ? t.summaryRemoved(files.removed.length, which(files.removed))
            : null,
          files.replaced.length > 0
            ? labels.files.summaryReplaced(
                files.replaced.length,
                which(files.replaced),
              )
            : null,
        ]
      : []),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Whether a change took an approval of this draft: approving it now is a new decision, and the words say so. */
export function approvesAgain(
  editor: DraftEditor,
  server: ServerDraft,
): boolean {
  return draftNotice(editor, server) === "withdrawn";
}
