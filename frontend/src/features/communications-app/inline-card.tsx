import type { ReactNode } from "react";
import { Card } from "../mcp-apps/ui/card";
import { OpenLink } from "../mcp-apps/ui/open-link";
import { Row } from "../mcp-apps/ui/row";
import { SkeletonRows } from "../mcp-apps/ui/states";
import { cardKicker, cardRowMeta } from "./card-meta";
import { coverageSummary } from "./coverage-line";
import type { CommunicationsLabels } from "./labels";
import type { Queue } from "./queue-state";
import { coverageOf } from "./sources";
import type { ItemRow } from "./transport";

/** Matters the card lists; the rest is behind its open link, so the card stays within one phone screen. */
export const CARD_ROWS = 3;

/** The row's meta: the overdue time in the overdue colour, then the rest, the person and project last (they clip first). */
function meta(row: ItemRow, labels: CommunicationsLabels): ReactNode {
  const { overdue, rest } = cardRowMeta(row, labels);
  return (
    <>
      {overdue ? <span className="comm-card__overdue">{overdue}</span> : null}
      {overdue && rest.length > 0 ? " · " : null}
      {rest.join(" · ")}
    </>
  );
}

/**
 * The inline card in the conversation (Fable's design, 2.7): the room and today, a headline that says where things
 * stand («4 väntar på dig»), the first three matters that wait on the owner, one line for what else is open, and the
 * open link. What is covered is said only when nothing waits on the owner, where "nothing" needs it: which sources were
 * checked, or that none was. A row opens the room on that matter; the open
 * link opens the room. Without a way to open (a host that neither offers fullscreen nor lets the shell expand) every
 * row is text.
 */
export function InlineCard({
  labels,
  queue,
  onOpen,
}: {
  labels: CommunicationsLabels;
  queue: Queue | undefined;
  onOpen?: (itemId?: string) => void;
}) {
  const kicker = cardKicker(labels);
  if (!queue)
    return (
      <Card className="comm-card" eyebrow={kicker} aria-label={labels.title}>
        <SkeletonRows rows={CARD_ROWS} glyph={false} />
      </Card>
    );
  const { counts } = queue;
  const mine = counts.open_by_responsibility.me;
  const shown = queue.items
    .filter((row) => row.state === "open" && row.responsibility === "me")
    .slice(0, CARD_ROWS);
  const more = Math.max(0, mine - shown.length);
  const elsewhere = [
    counts.drafts_ready > 0
      ? labels.cardDraftsToReview(counts.drafts_ready)
      : "",
    counts.open_by_responsibility.other > 0
      ? labels.cardWaitingOnOthers(counts.open_by_responsibility.other)
      : "",
  ].filter(Boolean);
  const covered = coverageOf(queue.reviews, queue.items);
  return (
    <Card
      className="comm-card"
      eyebrow={kicker}
      title={mine > 0 ? labels.cardWaiting(mine) : labels.cardNothingWaiting}
      aria-label={labels.title}
    >
      {shown.length > 0 ? (
        <ul className="comm-list comm-card__list" aria-label={labels.queue}>
          {shown.map((row) => (
            <Row
              key={row.id}
              primary={row.title}
              secondary={meta(row, labels)}
              navigates={onOpen !== undefined}
              onOpen={onOpen ? () => onOpen(row.id) : undefined}
            />
          ))}
        </ul>
      ) : null}
      {elsewhere.length > 0 ? (
        <p className="sk-card__meta">{elsewhere.join(" · ")}</p>
      ) : null}
      {mine === 0 ? (
        <p className="sk-card__meta">
          {coverageSummary(covered, labels)}
          {covered.length === 0 ? `. ${labels.coverage}` : null}
        </p>
      ) : null}
      {onOpen ? (
        <OpenLink
          label={labels.open}
          {...(more > 0 ? { more: labels.moreCount(more) } : {})}
          onOpen={() => onOpen()}
        />
      ) : null}
    </Card>
  );
}
