import { useId, useRef, useState, type ReactNode } from "react";

import type { RoomTarget } from "../../mcp-apps/room-types";
import { Counted } from "../../mcp-apps/ui/count";
import { ChevronDownIcon } from "../../mcp-apps/ui/icons";
import { Row } from "../../mcp-apps/ui/row";
import { ErrorNotice, SkeletonRows } from "../../mcp-apps/ui/states";
import type { HomeLabels } from "./labels";
import {
  waitingFromAgenda,
  waitingMeta,
  waitingMore,
  waitingTarget,
  type StartWaiting,
  type StartWaitingRow,
} from "./model";
import type { HomeTransport } from "./transport";

/** The rest of the list as the owner asked for it: under way, read (for the part it was read for), or failed. */
type Rest =
  | { phase: "reading"; of: StartWaiting }
  | { phase: "ready"; of: StartWaiting; rows: StartWaitingRow[] }
  | { phase: "failed"; of: StartWaiting };

/**
 * "Väntar på andra" on Start: the heading with how many wait, the rows get_start sent (the longest waits), and under
 * them "Visa 1 till ⌄", a button that lists the rest in place from the Agenda's waiting view (one read, nothing
 * written) and then says "Visa färre". A new answer from get_start folds the list again. Where the host cannot read
 * the Agenda, the line only says how many more there are.
 */
export function WaitingBlock({
  waiting,
  read,
  t,
  now,
  onNavigate,
  notice,
  failed,
}: {
  waiting: StartWaiting | undefined | null;
  read: HomeTransport["waiting"];
  t: HomeLabels;
  now: Date;
  onNavigate?: (target: RoomTarget) => void;
  /** The part's line when get_start could not read it. */
  notice: ReactNode;
  failed: boolean;
}) {
  const ids = useId();
  const [rest, setRest] = useState<Rest>();
  const ticket = useRef(0);
  if (!waiting?.items.length && !failed) return null;

  // The rest belongs to the answer it was read under; a new answer starts folded.
  const own = rest && waiting && rest.of === waiting ? rest : undefined;
  const more = waiting ? waitingMore(waiting) : 0;
  const open = own?.phase === "ready";
  // Opened, the rows get_start sent stand first as they were, and the Agenda's other waiting Tasks follow them.
  const listed = waiting?.items ?? [];
  const known = new Set(listed.map((row) => row.id));
  const rows = open
    ? [...listed, ...own.rows.filter((row) => !known.has(row.id))]
    : listed;

  const readRest = () => {
    if (!read || !waiting) return;
    const mine = ++ticket.current;
    setRest({ phase: "reading", of: waiting });
    read().then(
      (page) => {
        if (mine === ticket.current)
          setRest({
            phase: "ready",
            of: waiting,
            rows: waitingFromAgenda(page.items, now),
          });
      },
      () => {
        if (mine === ticket.current) setRest({ phase: "failed", of: waiting });
      },
    );
  };
  const toggle = () => {
    if (open) {
      ticket.current += 1;
      setRest(undefined);
    } else readRest();
  };

  return (
    <section className="start-home-block" aria-labelledby={`${ids}-waiting`}>
      <h3 className="start-inbox-section" id={`${ids}-waiting`}>
        {waiting ? (
          <Counted text={t.waitingHeading(waiting.total)} />
        ) : (
          t.waitingTitle
        )}
      </h3>
      {notice}
      {rows.length ? (
        <ul className="start-home-rows" id={`${ids}-rows`}>
          {rows.map((row) => (
            <Row
              key={row.id}
              primary={row.title}
              secondary={
                <span className="start-home-meta">{waitingMeta(row, t)}</span>
              }
              navigates={Boolean(onNavigate)}
              onOpen={
                onNavigate ? () => onNavigate(waitingTarget(row)) : undefined
              }
            />
          ))}
        </ul>
      ) : null}
      {own?.phase === "reading" ? (
        <div className="start-home-rest-wait" aria-busy="true">
          <SkeletonRows rows={1} glyph={false} />
        </div>
      ) : null}
      {own?.phase === "failed" ? (
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.waitingRestFailed}
          onRetry={readRest}
        />
      ) : null}
      {waiting && more > 0 && read ? (
        <button
          type="button"
          className="sk-btn--open start-home-open start-home-rest"
          aria-expanded={open}
          aria-controls={`${ids}-rows`}
          aria-busy={own?.phase === "reading" || undefined}
          onClick={own?.phase === "reading" ? undefined : toggle}
        >
          <span>
            {open
              ? t.waitingShowFewer
              : t.waitingShowMore(more, waiting.capped)}
          </span>
          <ChevronDownIcon size={16} />
        </button>
      ) : waiting && more > 0 ? (
        <p className="sk-card__meta start-home-more">
          {t.waitingMore(more, waiting.capped)}
        </p>
      ) : null}
    </section>
  );
}
