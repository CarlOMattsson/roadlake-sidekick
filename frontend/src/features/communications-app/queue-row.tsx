import type { ReactNode } from "react";

import { relativeDue, workDate } from "../mcp-apps/ui/due";
import { StatusGlyph } from "../mcp-apps/ui/status-glyph";
import {
  holdsWrites,
  useUncertainWrite,
  type UncertainWrite,
} from "../mcp-apps/uncertain-writes";
import { decisionOf, draftMeta, draftStays, waitingDraft } from "./card-meta";
import { CLOCK, CROSS, TICK, WARNING } from "./draft-status";
import type { CommunicationsLabels } from "./labels";
import { reasonOf, turnOf, type Turn } from "./queue-state";
import { modeOf } from "./server-draft";
import { momentText } from "./sources";
import type { ItemRow } from "./transport";

/**
 * What a matter asks of the owner, or where it stands. The pressing ones (`tone`, `alone`) have a line of their own
 * under the title, with a glyph and words, so none is told by colour alone and none is cut; the others lead the meta line.
 */
export type RowStatus = {
  text: string;
  tone?: "failed" | "warning" | "late";
  glyph?: ReactNode;
  alone?: boolean;
};

/** The row's lines under the title. `parts` stand whole; `context` (the source, the project) gives way on a narrow line. */
export type RowLines = {
  status: RowStatus | null;
  parts: string[];
  context: string[];
};

/** The status of an open matter, from the server's reason for whose turn it is. */
function openStatus(
  row: ItemRow,
  turn: Turn,
  labels: CommunicationsLabels,
  now: Date,
): RowStatus | null {
  const { draft } = row;
  const words = labels.rowStatus[(draft && modeOf(draft)) ?? "send"];
  const provider = draft?.destination.provider ?? "other";
  switch (reasonOf(row)) {
    case "delivery_failed":
      return { text: words.failed, tone: "failed", glyph: CROSS };
    case "delivery_unknown":
      return { text: words.unknown, tone: "warning", glyph: WARNING };
    case "approval_lapsed":
      return { text: labels.rowLapsed, tone: "warning", glyph: CLOCK };
    case "approval_withdrawn":
      return { text: labels.rowWithdrawn, tone: "warning", glyph: WARNING };
    case "approved_not_sent":
      return { text: words.approved, glyph: TICK, alone: true };
    case "follow_up_overdue": {
      const due = relativeDue(
        row.follow_up_on ?? "",
        now,
        labels.dateLocale.startsWith("sv") ? "sv" : "en",
      );
      return { text: labels.rowLate(due.text), tone: "late", glyph: CLOCK };
    }
    case "draft_to_review":
      return { text: labels.rowToApprove };
    case "draft_at_service":
      return {
        text: labels.rowAtService(labels.approval.services[provider]),
        glyph: TICK,
        alone: true,
      };
    case "reply_sent":
      return {
        text:
          draft?.evidence === "source_verified"
            ? labels.rowSent
            : labels.rowReportedSent,
      };
    case "set":
      if (draft?.state === "approved")
        return { text: words.approved, glyph: TICK, alone: true };
      if (draft?.state === "delivery_pending") return { text: words.pending };
      return turn === "mine" ? { text: labels.rowNeed[row.attention] } : null;
  }
}

/**
 * What a row says under its title: what it asks of the owner first, then the person and the day, then the source and the
 * project. A decision about the reply whose answer was lost (`uncertain`) comes before everything, with its next step,
 * since the state as last read may no longer hold.
 */
export function rowLines(
  row: ItemRow,
  labels: CommunicationsLabels,
  now: Date = new Date(),
  uncertain?: UncertainWrite,
): RowLines {
  const turn = turnOf(row);
  const day = (value: string) =>
    workDate(value, now, labels.dateLocale, { inline: true });
  const parts: string[] = [];
  let status: RowStatus | null;
  if (holdsWrites(uncertain))
    status = {
      text: `${labels.approval.awaitingRow[decisionOf(uncertain?.action)]} · ${labels.approval.checkStatus}`,
      tone: "warning",
      glyph: WARNING,
    };
  else if (row.state === "open") status = openStatus(row, turn, labels, now);
  else {
    const when =
      row.state === "deferred"
        ? row.deferred_until && labels.deferredUntil(day(row.deferred_until))
        : row.resolved_at && labels.resolvedOn(day(row.resolved_at));
    status = when ? { text: when[0]!.toUpperCase() + when.slice(1) } : null;
    const draft = draftMeta(row.draft, labels);
    if (draft) parts.push(draft);
  }
  // How long the approval holds, for the owner to know by when Claude must be asked.
  const until =
    row.state === "open" && row.draft?.state === "approved"
      ? row.draft.approval_expires_at
      : null;
  if (until) {
    const holds = labels.approval.until(momentText(until, labels.dateLocale));
    parts.push(holds[0]!.toUpperCase() + holds.slice(1));
  }
  if (row.contact_name) parts.push(row.contact_name);
  if (row.state === "open" && turn === "others" && row.waiting_since)
    parts.push(labels.waitingSince(day(row.waiting_since)));
  if (
    row.state === "open" &&
    row.follow_up_on &&
    reasonOf(row) !== "follow_up_overdue"
  )
    parts.push(labels.deferredUntil(day(row.follow_up_on)));
  if (row.state === "open" && row.draft?.state === "editing")
    parts.push(labels.draftForms.draft.toLowerCase());
  return {
    status,
    parts,
    context: [labels.source.names[row.source_kind], row.project_title].filter(
      (one): one is string => Boolean(one),
    ),
  };
}

/** The lines as one text. */
export function rowMeta(
  row: ItemRow,
  labels: CommunicationsLabels,
  now: Date = new Date(),
): string {
  const { status, parts, context } = rowLines(row, labels, now);
  return [status?.text, ...parts, ...context].filter(Boolean).join(" · ");
}

export function RowMeta({ status, parts, context }: RowLines) {
  const alone = status && (status.tone || status.alone);
  const lead = status ? (
    <span className="comm-status" data-tone={status.tone}>
      {status.glyph}
      {status.text}
    </span>
  ) : null;
  return (
    <>
      {alone ? (
        <span className="sk-row-secondary comm-status-line">{lead}</span>
      ) : null}
      {(lead && !alone) || parts.length + context.length > 0 ? (
        <span className="sk-row-secondary sk-row-parts">
          {alone ? null : lead}
          {parts.map((part) => (
            <span key={part}>{part}</span>
          ))}
          {context.length > 0 ? (
            <span className="sk-row-parts__more">
              <span>{context.join(" · ")}</span>
            </span>
          ) : null}
        </span>
      ) : null}
    </>
  );
}

function Chevron() {
  return (
    <svg
      className="sk-row-chevron"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/**
 * One matter in the queue, the family's row with a ring (design 2.2). At rest two sibling controls, as in Work and
 * Shopping: the ring resolves the matter (a resolved one opens again), the rest of the row opens it. A row the owner
 * just resolved keeps its place and height with a filled ring, a muted title and "Resolved" while the receipt offers
 * Undo (`settled`); its ring then takes the change back too.
 *
 * Choosing several is a mode (`choosing`): the ring becomes the family's square, and the whole row is the label of
 * one native checkbox, so a tap anywhere on it chooses. There is no box at rest.
 */
export function QueueRow({
  row,
  labels,
  open,
  chevron,
  choosing,
  chosen,
  settled,
  ringBusy,
  onOpen,
  onChoose,
  onRing,
}: {
  row: ItemRow;
  labels: CommunicationsLabels;
  open: boolean;
  chevron: boolean;
  choosing: boolean;
  chosen: boolean;
  settled: boolean;
  ringBusy: boolean;
  onOpen: () => void;
  onChoose: (chosen: boolean) => void;
  onRing: () => void;
}) {
  const uncertain = useUncertainWrite("decide_communication_draft", row.id);
  const lines = settled
    ? { status: { text: labels.rowResolved }, parts: [], context: [] }
    : rowLines(row, labels, undefined, uncertain);
  const text = (
    <span className="sk-row-text">
      <span className="sk-row-primary">{row.title}</span>
      <RowMeta {...lines} />
    </span>
  );
  if (choosing)
    return (
      <li
        className="sk-row comm-row"
        data-item={row.id}
        data-chosen={chosen ? "true" : undefined}
      >
        <label className="comm-choose">
          <span className="comm-lead">
            <input
              type="checkbox"
              className="comm-choose__input"
              data-sk-open=""
              aria-label={row.title}
              checked={chosen}
              onChange={(event) => onChoose(event.currentTarget.checked)}
            />
            <span className="comm-choose__box" aria-hidden="true" />
          </span>
          {text}
        </label>
      </li>
    );
  const resolved = row.state === "resolved" || settled;
  // The ring changes the matter only; with a reply waiting it says that nothing is sent.
  const ringLabel = resolved
    ? labels.ringReopen(row.title)
    : row.draft?.state === "provider_draft"
      ? `${labels.ringResolve(row.title)}. ${draftStays(row.draft, labels)}`
      : waitingDraft(row.draft)
        ? `${labels.ringResolve(row.title)}. ${labels.approval.resolveSendsNothing}`
        : labels.ringResolve(row.title);
  return (
    <li
      className="sk-row comm-row"
      data-sk-row=""
      data-sk-record={row.id}
      data-item={row.id}
      data-undo={settled ? "on" : undefined}
      aria-current={open ? "true" : undefined}
    >
      <button
        type="button"
        className="comm-lead comm-ring"
        aria-label={ringLabel}
        title={ringLabel}
        disabled={ringBusy}
        onClick={onRing}
      >
        <StatusGlyph kind="task" status={resolved ? "completed" : "todo"} />
      </button>
      <button
        type="button"
        className="sk-row-open"
        data-sk-open=""
        onClick={onOpen}
      >
        {text}
        {chevron && !settled ? <Chevron /> : null}
      </button>
    </li>
  );
}
