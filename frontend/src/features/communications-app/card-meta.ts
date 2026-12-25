import { ownerToday } from "../mcp-apps/app-timezone";
import { draftForm, modeOf, withdrawnOf } from "./server-draft";
import type { CommunicationsLabels } from "./labels";
import type { Decision, ItemRow } from "./transport";

const DECISIONS: readonly string[] = ["approve", "revoke", "reopen"];

/** The decision an open write was (uncertain-writes.ts keeps it as text); an approval when it names none. */
export function decisionOf(action: string | undefined): Decision {
  return action && DECISIONS.includes(action)
    ? (action as Decision)
    : "approve";
}

/** A reply that is written, waits for the owner or is a draft at the service: it has not been sent. */
export function waitingDraft(draft: ItemRow["draft"]): boolean {
  return (
    !!draft &&
    draft.state !== "cancelled" &&
    ["draft", "ready", "approved", "drafted"].includes(draftForm(draft.state))
  );
}

/** What the receipt says of the reply when its matter is resolved: that it stays, where it is, and was not sent. */
export function draftStays(
  draft: ItemRow["draft"],
  labels: CommunicationsLabels,
): string | null {
  if (!draft || !waitingDraft(draft)) return null;
  const t = labels.approval;
  return draft.state === "provider_draft"
    ? t.resolvedDraftedStays(t.services[draft.destination.provider ?? "other"])
    : t.resolvedDraftStays;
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
  if (draft.state === "sent" && draft.evidence === "source_verified")
    return labels.approval.rowSent;
  // A draft at the service says where it is.
  if (draft.state === "provider_draft")
    return labels.draftWords.draftedShort(
      labels.approval.services[draft.destination.provider ?? "other"],
    );
  return labels.draftWords.byMode[modeOf(draft) ?? "send"].short[draft.state];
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
