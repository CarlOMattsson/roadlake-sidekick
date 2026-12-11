import type { ReactNode } from "react";

import { copyTime } from "../mcp-apps/app-timezone";
import { draftForm, type DraftForm, type ServerDraft } from "./draft-state";
import type { CommunicationsLabels } from "./labels";
import { momentText } from "./sources";

/** When the draft was written, in the owner's clock: the time today, else the short date and the time. */
export function writtenAt(
  draft: ServerDraft,
  labels: CommunicationsLabels,
): string {
  const at = Date.parse(draft.updatedAt);
  return Number.isNaN(at) ? "" : copyTime(at, labels.dateLocale);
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

const TICK = (
  <Glyph width={1.75}>
    <path d="m3 8.5 3.25 3.25L13 5" />
  </Glyph>
);
const WARNING = (
  <Glyph width={1.5}>
    <path d="M8 2.5 14.5 13.5h-13Z" />
    <path d="M8 6.5v3M8 11.5v.01" />
  </Glyph>
);

/** The glyph before the state (design 2.6). A draft that is being written, and one on its way, have none. */
const FORM_GLYPH: Record<DraftForm, ReactNode> = {
  draft: null,
  ready: TICK,
  approved: (
    <Glyph width={1.5}>
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </Glyph>
  ),
  sending: null,
  sent: TICK,
  failed: WARNING,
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
  return form === "sent"
    ? [when(attempt.outcome_at ?? attempt.started_at), ...said]
    : [t.tried(when(attempt.started_at)), ...said];
}

/** Where the draft stands, as the card's foot and the line under the heading say it: glyph, state, facts. */
export function DraftStatus({
  draft,
  labels,
  words,
}: {
  draft: ServerDraft;
  labels: CommunicationsLabels;
  /** How the writer is named: `labels.wrote` on the card, `labels.wroteLast` under the heading. */
  words: CommunicationsLabels["wrote"];
}) {
  const form = draftForm(draft.state);
  return (
    <>
      {FORM_GLYPH[form]}
      <span className="comm-paper__state">
        <strong>
          {form === "draft"
            ? labels.draftForms.draft
            : labels.draftStates[draft.state]}
        </strong>
        {statusFacts(draft, labels, words).map((fact) => ` · ${fact}`)}
      </span>
    </>
  );
}
