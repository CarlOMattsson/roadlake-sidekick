import { ownerToday } from "../mcp-apps/app-timezone";
import { draftForm, withdrawnOf } from "./draft-state";
import type { CommunicationsLabels } from "./labels";
import type { Decision, ItemRow } from "./transport";

const DAY_MS = 86_400_000;

const DECISIONS: readonly string[] = ["approve", "revoke", "reopen"];

/** The decision an open write was (uncertain-writes.ts keeps it as text); an approval when it names none. */
export function decisionOf(action: string | undefined): Decision {
  return action && DECISIONS.includes(action)
    ? (action as Decision)
    : "approve";
}

/** A reply that is written or waits for the owner, and has not gone anywhere. */
export function waitingDraft(draft: ItemRow["draft"]): boolean {
  return (
    !!draft &&
    draft.state !== "cancelled" &&
    ["draft", "ready", "approved"].includes(draftForm(draft.state))
  );
}

/** The server marks an approval a change took, and the draft waits for the next one. */
export function lostApproval(draft: ItemRow["draft"]): boolean {
  return (
    !!draft &&
    ["draft", "ready"].includes(draftForm(draft.state)) &&
    withdrawnOf(draft) !== null
  );
}

/**
 * The draft's part of a row's meta: its state (a sent reply as sent only when its evidence is `source_verified`), or "review again" while the server marks an approval a change took
 * (until the next approval); null without a draft.
 */
export function draftMeta(
  draft: ItemRow["draft"],
  labels: CommunicationsLabels,
): string | null {
  if (!draft || draft.state === "cancelled") return null;
  if (lostApproval(draft)) return labels.draftShortWithdrawn;
  // "Sent" only once the service has been checked; a sending only Claude reported stays "reported sent".
  return draft.state === "sent" && draft.evidence === "source_verified"
    ? labels.approval.rowSent
    : labels.draftShort[draft.state];
}

/** A calendar day (YYYY-MM-DD) as «tis 1 dec» / «Tue 1 Dec»: read at noon in UTC so no zone moves it. */
export function weekdayDay(day: string, locale: string): string {
  const when = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(when.getTime())) return day;
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(when)
    .replace(/\./g, "");
}

/** The card's kicker: the room's name and the owner's today. */
export function cardKicker(
  labels: CommunicationsLabels,
  now: Date = new Date(),
): string {
  return labels.cardKicker(
    weekdayDay(ownerToday(undefined, now), labels.dateLocale),
  );
}

/**
 * One row's meta on the card, in the queue row's order: time, person, need, draft, source, project, so what decides
 * comes before what a narrow card cuts first. "Reply" is left out beside a draft, which says it. `overdue` is the time
 * part, drawn in the overdue colour.
 */
export type CardMeta = { overdue: string | null; rest: string[] };

export function cardRowMeta(
  row: ItemRow,
  labels: CommunicationsLabels,
  now: Date = new Date(),
): CardMeta {
  const today = ownerToday(undefined, now);
  let overdue: string | null = null;
  const rest: string[] = [];
  if (row.follow_up_on) {
    const late = Math.round(
      (Date.parse(`${today}T12:00:00Z`) -
        Date.parse(`${row.follow_up_on}T12:00:00Z`)) /
        DAY_MS,
    );
    if (late > 0) overdue = labels.cardOverdue(late);
    else if (late === 0) rest.push(labels.cardFollowUpToday);
    else
      rest.push(
        labels.followUpOn(weekdayDay(row.follow_up_on, labels.dateLocale)),
      );
  }
  if (row.contact_name) rest.push(row.contact_name);
  const draft = draftMeta(row.draft, labels);
  // A draft already says that a reply is needed.
  if (!(row.attention === "needs_reply" && draft))
    rest.push(labels.cardNeed[row.attention]);
  if (draft) rest.push(draft);
  const source = labels.source.names[row.source_kind];
  if (source) rest.push(source);
  if (row.project_title) rest.push(row.project_title);
  return { overdue, rest };
}
