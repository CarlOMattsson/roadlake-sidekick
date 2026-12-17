import { Fragment } from "react";

import { relativeDue, workDate } from "../mcp-apps/ui/due";
import { StatusGlyph } from "../mcp-apps/ui/status-glyph";
import { draftMeta } from "./card-meta";
import type { CommunicationsLabels } from "./labels";
import type { Turn } from "./queue-state";
import type { ItemRow } from "./transport";

/** One part of a row's meta line; `overdue` draws it (and only it) in the overdue colour. */
export type MetaPart = { text: string; overdue?: boolean };

/**
 * The row's meta line (design 2.2), in the family's order: the time (how late a follow-up is, when to follow up, when
 * a later matter comes back, when it was resolved), the need (only under Waiting on me, where the group does not say
 * it), the draft, the person, the source and the project. No part repeats the group's name.
 */
export function rowMetaParts(
  row: ItemRow,
  labels: CommunicationsLabels,
  turn?: Turn,
  now: Date = new Date(),
): MetaPart[] {
  const parts: MetaPart[] = [];
  const day = (value: string) =>
    workDate(value, now, labels.dateLocale, { inline: true });
  if (row.state === "deferred" && row.deferred_until)
    parts.push({ text: labels.deferredUntil(day(row.deferred_until)) });
  else if (row.state === "resolved" && row.resolved_at)
    parts.push({ text: labels.resolvedOn(day(row.resolved_at)) });
  else if (row.state === "open" && row.follow_up_on) {
    const due = relativeDue(
      row.follow_up_on,
      now,
      labels.dateLocale.startsWith("sv") ? "sv" : "en",
    );
    parts.push(
      due.tone === "overdue"
        ? { text: due.text, overdue: true }
        : { text: labels.followUpOn(day(row.follow_up_on)) },
    );
  }
  // A follow-up with its day already says "follow up"; the need would say it twice.
  if (
    turn === "mine" &&
    !(row.attention === "needs_follow_up" && row.follow_up_on)
  )
    parts.push({ text: labels.rowNeed[row.attention] });
  const draft = draftMeta(row.draft, labels);
  if (draft) parts.push({ text: draft });
  if (row.contact_name) parts.push({ text: row.contact_name });
  const source = labels.source.names[row.source_kind];
  if (source) parts.push({ text: source });
  if (row.project_title) parts.push({ text: row.project_title });
  return parts;
}

/** The meta line as one text (the inline card's row). */
export function rowMeta(
  row: ItemRow,
  labels: CommunicationsLabels,
  turn?: Turn,
  now: Date = new Date(),
): string {
  return rowMetaParts(row, labels, turn, now)
    .map((part) => part.text)
    .join(" · ");
}

function Meta({ parts }: { parts: readonly MetaPart[] }) {
  if (parts.length === 0) return null;
  return (
    <span className="sk-row-secondary">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? " · " : null}
          {part.overdue ? (
            <span className="comm-overdue">{part.text}</span>
          ) : (
            part.text
          )}
        </Fragment>
      ))}
    </span>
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
  turn,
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
  /** The group the row stands in; absent in Later and Resolved. */
  turn?: Turn;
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
  const parts = settled
    ? [{ text: labels.rowResolved }]
    : rowMetaParts(row, labels, turn);
  const text = (
    <span className="sk-row-text">
      <span className="sk-row-primary">{row.title}</span>
      <Meta parts={parts} />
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
  return (
    <li
      className="sk-row comm-row"
      data-sk-row=""
      data-item={row.id}
      data-undo={settled ? "on" : undefined}
      aria-current={open ? "true" : undefined}
    >
      <button
        type="button"
        className="comm-lead comm-ring"
        aria-label={
          resolved
            ? labels.ringReopen(row.title)
            : labels.ringResolve(row.title)
        }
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
