import type { ReactNode } from "react";

import { copyTime } from "../mcp-apps/app-timezone";
import {
  draftForm,
  type DraftEditor,
  type DraftForm,
  type ServerDraft,
} from "./draft-state";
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

/** A page: what is written and not yet decided. */
const PAGE = (
  <Glyph width={1.5}>
    <path d="M4 2.5h5.5L12.5 5.5v8h-8.5Z" />
    <path d="M9.5 2.5v3h3M6.5 8.5h3.5M6.5 11h3.5" />
  </Glyph>
);
const CLOCK = (
  <Glyph width={1.5}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 5v3.25l2 1.25" />
  </Glyph>
);

/**
 * The glyph before the state (design 2.6, astra 2026-12-17 topp-10 3): a page while the draft waits for writing or for
 * the owner, the tick only once something is done (approved, sent), ⚠ when it is not known or failed. Nothing while it
 * is on its way.
 */
const FORM_GLYPH: Record<DraftForm, ReactNode> = {
  draft: PAGE,
  ready: PAGE,
  approved: TICK,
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
  notice = null,
}: {
  draft: ServerDraft;
  labels: CommunicationsLabels;
  /** How the writer is named: `labels.wrote` on the card, `labels.wroteLast` under the heading. */
  words: CommunicationsLabels["wrote"];
  /** What the editor knows of an approval this copy has lost (DraftEditor.notice); other notices leave the state. */
  notice?: DraftEditor["notice"];
}) {
  const form = draftForm(draft.state);
  const t = labels.approval;
  // A review due again is said instead of the bare state. The server keeps no mark of a lost approval, so only a copy
  // seen approved on this screen can say it.
  const again =
    (notice === "withdrawn" || notice === "lapsed") &&
    (form === "draft" || form === "ready")
      ? notice
      : null;
  return (
    <>
      {again === "lapsed" ? CLOCK : FORM_GLYPH[form]}
      <span className="comm-paper__state">
        <strong>
          {again === "withdrawn"
            ? t.stateWithdrawn
            : again === "lapsed"
              ? t.stateLapsed
              : form === "draft"
                ? labels.draftForms.draft
                : labels.draftStates[draft.state]}
        </strong>
        {(again === "lapsed" ? [] : statusFacts(draft, labels, words)).map(
          (fact) => ` · ${fact}`,
        )}
      </span>
    </>
  );
}
