import { useId, type ReactNode } from "react";

import { roomEnabled } from "../../mcp-apps/enabled-rooms";
import type { RoomTarget } from "../../mcp-apps/room-types";
import { Counted } from "../../mcp-apps/ui/count";
import { ChevronRightIcon } from "../../mcp-apps/ui/icons";
import { InsightLine } from "../../mcp-apps/ui/insight-line";
import { MarkedTitle } from "../../mcp-apps/ui/marked-title";
import { Row } from "../../mcp-apps/ui/row";
import { EmptyState, ErrorNotice } from "../../mcp-apps/ui/states";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import { topTitles } from "../priorities/model";
import type { HomeLabels } from "./labels";
import {
  automationsMeta,
  communicationsMeta,
  communicationsTarget,
  dueCards,
  failedParts,
  isQuiet,
  readyRows,
  recordTarget,
  suggestionsMeta,
  todayMeta,
  todayMore,
  waitingMeta,
  waitingMore,
  waitingTarget,
  withoutDone,
  type StartHome,
  type StartPart,
} from "./model";
import { NextStepBlock } from "./next-step";
import { ReadyCard, type ReadyState } from "./ready";
import type { NextStepState } from "./use-next-step";
import type { TaskDoneState } from "./use-task-done";

/**
 * The page under its title: the blocks get_start sent, in their order, or the quiet day's one line. "Nästa steg" (one
 * card at a time, next-step.tsx) stands first under the day's sentences; everything the page showed before it is
 * still there under it.
 */
export function HomeBlocks({
  start: served,
  t,
  ready,
  done,
  next,
  sendMessage,
  onNavigate,
  onRetry,
  suggestions,
  automations,
  priorities,
  review,
  stale,
}: {
  start: StartHome;
  t: HomeLabels;
  ready: ReadyState;
  done: TaskDoneState;
  next: NextStepState;
  sendMessage?: (text: string) => Promise<boolean>;
  onNavigate?: (target: RoomTarget) => void;
  onRetry: () => void;
  suggestions?: RoomTarget;
  automations?: RoomTarget;
  /** Where the priorities card is, when the host can show it. */
  priorities?: RoomTarget;
  /** Where the day's review is, when the host can show it. */
  review?: RoomTarget;
  stale: ReactNode;
}) {
  const ids = useId();
  const now = new Date();
  // The tasks ticked done here leave "Idag" and its count before the server's next answer.
  const start = withoutDone(served, done.hidden);
  const failed = new Set(failedParts(start));
  const notice = (part: StartPart) =>
    failed.has(part) ? (
      <ErrorNotice
        locale={t.dateLocale}
        placement="row"
        message={t.unavailable[part]}
        onRetry={onRetry}
      />
    ) : null;
  const rows = readyRows(start, ready.hidden);
  const today = start.today;
  const waiting = start.waiting;
  const agenda: RoomTarget = { room: "work", view: "agenda" };
  const quiet = isQuiet(start, ready.hidden);

  const insight = start.insight?.text.trim() ? start.insight : undefined;
  const suggestionsLine = suggestionsMeta(start, t);
  const automationsLine = automationsMeta(start, t);
  const communicationsLine = communicationsMeta(start, t);
  const showCommunications = Boolean(
    onNavigate && communicationsLine && roomEnabled("communications"),
  );

  return (
    <>
      {stale}
      {insight ? (
        <div className="start-home-insight">
          <InsightLine text={insight.text} locale={t.dateLocale} />
          {insight.written_by === "ai" ? (
            <p className="sk-card__meta start-home-ai">{t.aiWritten}</p>
          ) : null}
        </div>
      ) : null}
      {/* The part is absent without priorities:read: then Start says nothing of priorities. */}
      {priorities && onNavigate && start.priorities ? (
        <PrioritiesLine
          titles={topTitles(start.priorities)}
          t={t}
          onOpen={() => onNavigate(priorities)}
        />
      ) : null}
      {notice("priorities")}
      <NextStepBlock
        next={next}
        t={t}
        now={now}
        onNavigate={onNavigate}
        onRetry={onRetry}
        failed={notice("next_step")}
      />
      {/* With the next step on the page its own line says that nothing waits. */}
      {quiet && !start.next_step ? (
        <EmptyState title={t.empty}>
          {onNavigate ? (
            <OpenButton
              label={t.openAgenda}
              onOpen={() => onNavigate(agenda)}
            />
          ) : null}
        </EmptyState>
      ) : null}

      {rows.length > 0 || failed.has("ready") ? (
        <section className="start-home-block" aria-labelledby={`${ids}-ready`}>
          <h3 className="start-inbox-section" id={`${ids}-ready`}>
            {t.readyHeading}
          </h3>
          {notice("ready")}
          {rows.length > 0 ? (
            <ul className="start-home-cards">
              {rows.map((row) => (
                <li key={row.id} className="start-home-card">
                  <ReadyCard
                    row={row}
                    t={t}
                    ready={ready}
                    sendMessage={sendMessage}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {/* The count alone: a card is asked in the review, never on the home view. */}
      {review && onNavigate && dueCards(start) > 0 ? (
        <div className="start-home-block">
          <ul className="start-home-links" aria-label={t.review}>
            <Row
              primary={t.review}
              secondary={
                <span data-waiting="true">{t.reviewDue(dueCards(start))}</span>
              }
              navigates
              onOpen={() => onNavigate(review)}
            />
          </ul>
        </div>
      ) : null}

      {suggestions && onNavigate ? (
        <div className="start-home-block">
          {notice("suggestions")}
          <ul className="start-home-links" aria-label={t.suggestions}>
            <Row
              primary={t.suggestions}
              secondary={
                suggestionsLine ? (
                  <span data-waiting="true">{suggestionsLine}</span>
                ) : undefined
              }
              navigates
              onOpen={() => onNavigate(suggestions)}
            />
          </ul>
        </div>
      ) : (
        notice("suggestions")
      )}

      {today?.items.length || failed.has("today") ? (
        <section className="start-home-block" aria-labelledby={`${ids}-today`}>
          <h3 className="start-inbox-section" id={`${ids}-today`}>
            {today ? (
              <Counted
                text={t.todayHeading(today.overdue_count + today.today_count)}
              />
            ) : (
              t.todayTitle
            )}
          </h3>
          {notice("today")}
          {today?.items.length ? (
            <>
              <ul className="start-home-rows">
                {today.items.map((row) => {
                  const meta = todayMeta(row, now, t);
                  const target = recordTarget(row);
                  const ring = row.kind === "task" && done.complete;
                  return (
                    <Row
                      key={row.id}
                      leading={
                        ring ? (
                          <StatusGlyph kind="task" status="todo" />
                        ) : undefined
                      }
                      onLeading={ring ? () => done.complete?.(row) : undefined}
                      leadingLabel={
                        ring ? t.completeTask(row.title) : undefined
                      }
                      leadingDisabled={done.busy.has(row.id)}
                      primary={
                        <MarkedTitle
                          tier={row.priority_tier}
                          locale={t.dateLocale}
                        >
                          {row.title}
                        </MarkedTitle>
                      }
                      secondary={
                        <span className="start-home-meta">
                          <span
                            data-tone={meta.overdue ? "overdue" : undefined}
                          >
                            {meta.due}
                          </span>
                          {meta.project ? ` · ${meta.project}` : null}
                        </span>
                      }
                      navigates={Boolean(target && onNavigate)}
                      onOpen={
                        target && onNavigate
                          ? () => onNavigate(target)
                          : undefined
                      }
                    />
                  );
                })}
              </ul>
              {onNavigate ? (
                <OpenButton
                  label={t.openAgenda}
                  more={
                    todayMore(today) > 0 ? t.more(todayMore(today)) : undefined
                  }
                  onOpen={() => onNavigate(agenda)}
                />
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}

      {waiting?.items.length || failed.has("waiting") ? (
        <section
          className="start-home-block"
          aria-labelledby={`${ids}-waiting`}
        >
          <h3 className="start-inbox-section" id={`${ids}-waiting`}>
            {waiting ? (
              <Counted text={t.waitingHeading(waiting.total)} />
            ) : (
              t.waitingTitle
            )}
          </h3>
          {notice("waiting")}
          {waiting?.items.length ? (
            <>
              <ul className="start-home-rows">
                {waiting.items.map((row) => (
                  <Row
                    key={row.id}
                    primary={row.title}
                    secondary={
                      <span className="start-home-meta">
                        {waitingMeta(row, now, t)}
                      </span>
                    }
                    navigates={Boolean(onNavigate)}
                    onOpen={
                      onNavigate
                        ? () => onNavigate(waitingTarget(row))
                        : undefined
                    }
                  />
                ))}
              </ul>
              {waitingMore(waiting) > 0 ? (
                <p className="sk-card__meta start-home-more">
                  {t.waitingMore(waitingMore(waiting), waiting.capped)}
                </p>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}

      {showCommunications && onNavigate ? (
        <div className="start-home-block">
          {notice("communications")}
          <ul className="start-home-links" aria-label={t.communications}>
            <Row
              primary={t.communications}
              secondary={
                <span className="start-home-meta">{communicationsLine}</span>
              }
              navigates
              onOpen={() => onNavigate(communicationsTarget(t))}
            />
          </ul>
        </div>
      ) : (
        notice("communications")
      )}

      {automations && onNavigate ? (
        <div className="start-home-block">
          {notice("since_last")}
          <ul className="start-home-links" aria-label={t.automations}>
            <Row
              primary={t.automations}
              secondary={
                automationsLine ? (
                  <span
                    className="start-home-meta"
                    data-tone={automationsLine.failed ? "warning" : undefined}
                  >
                    {automationsLine.text}
                  </span>
                ) : undefined
              }
              navigates
              onOpen={() => onNavigate(automations)}
            />
          </ul>
        </div>
      ) : (
        notice("since_last")
      )}
    </>
  );
}

/** A list's way on in the full view: "Öppna Agenda · 1 till ›", a tertiary button on the rows' text edge. */
export function OpenButton({
  label,
  more,
  onOpen,
}: {
  label: string;
  more?: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="sk-btn--open start-home-open"
      onClick={onOpen}
    >
      <span>
        {label}
        {more ? (
          <>
            {" "}
            <span className="start-home-open-more">{`· ${more}`}</span>
          </>
        ) : null}
      </span>
      <ChevronRightIcon />
    </button>
  );
}

/**
 * Start's priorities line under the insight (design §6.1): "Viktigast nu: A · B · C" on one line, cut with "…", or
 * "Säg vad som är viktigast just nu" when nothing stands under Viktigast. Either opens the priorities card.
 */
function PrioritiesLine({
  titles,
  t,
  onOpen,
}: {
  titles: string[];
  t: HomeLabels;
  onOpen: () => void;
}) {
  const line = titles.join(" · ");
  return (
    <button
      type="button"
      className="start-home-priorities"
      aria-label={line ? t.prioritiesOpen(line) : undefined}
      onClick={onOpen}
    >
      <span className="start-home-priorities__text">
        {line ? (
          <>
            <span className="start-home-priorities__lead">{`${t.prioritiesLead}:`}</span>{" "}
            {line}
          </>
        ) : (
          <span className="start-home-priorities__empty">
            {t.prioritiesEmpty}
          </span>
        )}
      </span>
      <ChevronRightIcon />
    </button>
  );
}
