import type { ReactNode } from "react";

import { copyTime } from "../mcp-apps/app-timezone";
import { holdsWrites, type UncertainWrite } from "../mcp-apps/uncertain-writes";
import { draftNotice, type DraftEditor } from "./draft-state";
import {
  draftForm,
  isHandedOver,
  type DraftForm,
  type ServerDraft,
} from "./server-draft";
import type { CommunicationsLabels } from "./labels";
import { momentText } from "./sources";
import type { News } from "./use-open-item";

/** A moment in the owner's clock: the time today, else the short date and the time; "" when unknown. */
function clockTime(iso: string, labels: CommunicationsLabels): string {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? "" : copyTime(at, labels.dateLocale);
}

/** When the draft was written, in the owner's clock. */
export function writtenAt(
  draft: ServerDraft,
  labels: CommunicationsLabels,
): string {
  return clockTime(draft.updatedAt, labels);
}

/** "Claude wrote 09:12" on the card, "Claude wrote last at 09:12" under the heading; the time left out when unknown. */
function whoWrote(
  draft: ServerDraft,
  labels: CommunicationsLabels,
  words: CommunicationsLabels["wrote"],
): string {
  const time = writtenAt(draft, labels);
  const said = words[draft.lastEditedBy](time);
  return time ? said : said.trimEnd();
}

function Glyph({ width, children }: { width: number; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const TICK = (
  <Glyph width={1.75}>
    <path d="m3 8.5 3.25 3.25L13 5" />
  </Glyph>
);
export const WARNING = (
  <Glyph width={1.5}>
    <path d="M8 2.5 14.5 13.5h-13Z" />
    <path d="M8 6.5v3M8 11.5v.01" />
  </Glyph>
);

/** What did not go: a cross in a ring, so it is told from ⚠ by its shape too. */
export const CROSS = (
  <Glyph width={1.5}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="m6 6 4 4M10 6l-4 4" />
  </Glyph>
);

/** A page: what is written and not yet decided. */
const PAGE = (
  <Glyph width={1.5}>
    <path d="M4 2.5h5.5L12.5 5.5v8h-8.5Z" />
    <path d="M9.5 2.5v3h3M6.5 8.5h3.5M6.5 11h3.5" />
  </Glyph>
);
export const CLOCK = (
  <Glyph width={1.5}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 5v3.25l2 1.25" />
  </Glyph>
);

/**
 * The glyph before the state : a page while the draft waits for writing or for
 * the owner, the tick only once something is done (approved, sent), ⚠ when it is not known or failed. Nothing while it
 * is on its way.
 */
const FORM_GLYPH: Record<DraftForm, ReactNode> = {
  draft: PAGE,
  ready: PAGE,
  approved: TICK,
  sending: null,
  drafted: PAGE,
  sent: TICK,
  failed: CROSS,
  uncertain: WARNING,
};

/** What follows the state: who wrote, how long the approval holds, or when it was tried and who says so. */
function statusFacts(
  draft: ServerDraft,
  labels: CommunicationsLabels,
  words: CommunicationsLabels["wrote"],
): string[] {
  const t = labels.approval;
  const form = draftForm(draft.state);
  if (form === "draft" || form === "ready")
    // After an attempt the latest change may be the owner's "Open again", which writes nothing: then only when is said.
    return draft.deliveries.length > 0
      ? [t.changedAt(writtenAt(draft, labels))]
      : [whoWrote(draft, labels, words)];
  const when = (iso: string) => momentText(iso, labels.dateLocale);
  if (form === "approved")
    return draft.approvalEndsAt ? [t.until(when(draft.approvalEndsAt))] : [];
  const [attempt] = draft.deliveries;
  if (!attempt) return [];
  if (form === "sending") return [t.taken(when(attempt.started_at))];
  const said = attempt.evidence
    ? [t.evidence[attempt.evidence](t.services[draft.provider ?? "other"])]
    : [];
  if (form === "drafted")
    return [
      labels.draftWords.draftedAt(
        when(attempt.drafted_at ?? attempt.started_at),
      ),
      ...said,
    ];
  return form === "sent"
    ? [when(attempt.outcome_at ?? attempt.started_at), ...said]
    : [t.tried(when(attempt.started_at)), ...said];
}

/**
 * "Sent" once the service has been checked; a sending only Claude reported is said as reported. Approved is a decision,
 * not a deed: what was approved and that it is not done go with it. A draft at the service is said with the service.
 */
function stateWord(draft: ServerDraft, labels: CommunicationsLabels): string {
  const words = labels.draftWords;
  if (draftForm(draft.state) === "draft") return labels.draftForms.draft;
  if (draft.state === "provider_draft")
    return words.draftedState(
      labels.approval.services[draft.provider ?? "other"],
    );
  const [attempt] = draft.deliveries;
  if (draft.state === "sent" && attempt?.evidence !== "source_verified")
    return labels.approval.reportedSent;
  if (draft.state === "failed" && attempt?.error_code === "draft_discarded")
    return words.discardedState;
  return words.byMode[draft.mode].full[draft.state];
}

/** Where the draft stands, as the card's foot and the line under the heading say it: glyph, state, facts. */
export function DraftStatus({
  draft,
  labels,
  words,
  notice = null,
  uncertain,
  news,
}: {
  draft: ServerDraft;
  labels: CommunicationsLabels;
  /** How the writer is named: `labels.wrote` on the card, `labels.wroteLast` under the heading. */
  words: CommunicationsLabels["wrote"];
  /** What this screen saw of the copy (DraftEditor.notice): an approval that ran out here; other notices leave the state. */
  notice?: DraftEditor["notice"];
  /** A decision about the reply whose answer was lost (uncertain-writes.ts): the state as last read may no longer hold. */
  uncertain?: UncertainWrite;
  /** The owner came back: until the latest is read, a state Claude can have moved on from is not said as the present. */
  news?: News;
}) {
  const form = draftForm(draft.state);
  const t = labels.approval;
  // While a decision's outcome is open the state says so, as the matter's row does, instead of a state that may be past.
  if (holdsWrites(uncertain))
    return (
      <>
        {WARNING}
        <span className="comm-paper__state">
          <strong>{t.awaiting}</strong>
        </span>
      </>
    );
  if (news === "fetching" && (form === "ready" || isHandedOver(draft.state)))
    return (
      <>
        {CLOCK}
        <span className="comm-paper__state">{t.fetching}</span>
      </>
    );
  if (news === "unknown" && (form === "approved" || form === "sending"))
    return (
      <>
        {WARNING}
        <span className="comm-paper__state">
          <strong>
            {labels.draftWords.byMode[draft.mode].full.delivery_unknown}
          </strong>
        </span>
      </>
    );
  // A review due again is said instead of the bare state: the server's mark of an approval a change took (with when,
  // after a reload and on the phone too), or one that ran out while this screen watched.
  const said = draftNotice({ notice }, draft);
  const again =
    said !== "changed" && (form === "draft" || form === "ready") ? said : null;
  const changedAt = clockTime(draft.withdrawn?.at ?? "", labels);
  const facts =
    again === "withdrawn"
      ? changedAt
        ? [t.changedAt(changedAt)]
        : []
      : again === "lapsed"
        ? []
        : statusFacts(draft, labels, words);
  return (
    <>
      {again === "lapsed"
        ? CLOCK
        : again === "withdrawn"
          ? WARNING
          : FORM_GLYPH[form]}
      <span className="comm-paper__state">
        <strong>
          {again === "withdrawn"
            ? t.stateWithdrawn
            : again === "lapsed"
              ? t.stateLapsed
              : stateWord(draft, labels)}
        </strong>
        {facts.map((fact) => ` · ${fact}`)}
      </span>
    </>
  );
}
