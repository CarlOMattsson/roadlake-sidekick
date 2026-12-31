import { useId, type ReactNode } from "react";

import { roomEnabled } from "../../mcp-apps/enabled-rooms";
import type { RoomTarget } from "../../mcp-apps/room-types";
import { Counted } from "../../mcp-apps/ui/count";
import { ChevronRightIcon } from "../../mcp-apps/ui/icons";
import { InsightLine } from "../../mcp-apps/ui/insight-line";
import { MarkedTitle } from "../../mcp-apps/ui/marked-title";
import { Row } from "../../mcp-apps/ui/row";
import { recordKey } from "../../mcp-apps/ui/split-layout";
import { EmptyState, ErrorNotice } from "../../mcp-apps/ui/states";
import { StatusGlyph } from "../../mcp-apps/ui/status-glyph";
import { topTitles } from "../priorities/model";
import type { StartHealthParts } from "../health/use-start-health";
import type { HomeLabels } from "./labels";
import {
  automationsMeta,
  communicationsMeta,
  communicationsTarget,
  dueCards,
  failedParts,
  insightSource,
  isQuiet,
  readyRows,
  recordTarget,
  suggestionsMeta,
  todayMeta,
  todayMore,
  todayMoreIn,
  waitingTarget,
  withoutDone,
  type StartHome,
  type StartPart,
} from "./model";
import { NextStepBlock } from "./next-step";
import { cardTaskId } from "./next-step-model";
import { ReadyCard, type ReadyState } from "./ready";
import type { HomeTransport } from "./transport";
import type { NextStepState } from "./use-next-step";
import type { TaskDoneState } from "./use-task-done";
import { WaitingBlock } from "./waiting-block";

/**
 * The page under its title: the blocks get_start sent, in their order, or the quiet day's one line. The order is the
 * day's work first: the day's sentence, "Nästa steg" (one card at a time, next-step.tsx) and right under it the rest of
 * today's tasks, so the card and the list read as one (on a calmer day with something to propose, the day's workload and
 * one move stand between them, lighter-day.tsx); then the ready conversations, the ways on (Repetition,
 * Förslag), what waits on others, Kommunikation and the automations. The ready card carries the page's filled button
 * only when no work is listed; beside work it is compact, its phrase left to the receipt.
 */
export function HomeBlocks({
  start: served,
  t,
  ready,
  done,
  next,
  pace,
  lighter,
  health = {},
  sendMessage,
  onNavigate,
  onRetry,
  suggestions,
  automations,
  priorities,
  review,
  readWaiting,
  stale,
}: {
  start: StartHome;
  t: HomeLabels;
  ready: ReadyState;
  done: TaskDoneState;
  next: NextStepState;
  /** Today's pace (pace-row.tsx), drawn with the next step it orders. */
  pace?: ReactNode;
  /** The lighter day (lighter-day.tsx): only on a calmer pace with something to propose. */
  lighter?: ReactNode;
  /** The parts of health (health/use-start-health.tsx), each absent until there is something to show. */
  health?: StartHealthParts;
  sendMessage?: (text: string) => Promise<boolean>;
  onNavigate?: (target: RoomTarget) => void;
  onRetry: () => void;
  suggestions?: RoomTarget;
  automations?: RoomTarget;
  /** Where the priorities card is, when the host can show it. */
  priorities?: RoomTarget;
  /** Where the day's review is, when the host can show it. */
  review?: RoomTarget;
  /** Reads the waiting Tasks the rows do not show; absent where the host cannot. */
  readWaiting?: HomeTransport["waiting"];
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
  // The Task the "Nästa steg" card shows is not listed again under it: the card stands for its row, with its ring, and
  // the list right under the card is "Övriga uppgifter", counted without it. "N uppgifter till" is of the rows neither
  // listed nor on the card. Skipped or done, the card moves on and the row is back in "Idag och försenat".
  const shownTask = cardTaskId(next.view)?.toLowerCase();
  const cardRow = shownTask
    ? start.today?.items.find((row) => row.id.toLowerCase() === shownTask)
    : undefined;
  const today = cardRow
    ? withoutDone(start, new Set([cardRow.id])).today
    : start.today;
  const cardRing =
    cardRow && done.complete
      ? {
          label: t.completeTask(cardRow.title),
          busy: done.busy.has(cardRow.id),
          record: recordKey({ room: "work", view: "task", id: cardRow.id }),
          onComplete: () => done.complete?.(cardRow),
        }
      : undefined;
  const todayCount = start.today
    ? start.today.overdue_count + start.today.today_count
    : 0;
  // The ready conversation is the page's one act only on a day with no work listed; with work it stays compact.
  const readyCompact =
    next.view?.kind === "card" || Boolean(start.today?.items.length);
  const waiting = start.waiting;
  const agenda: RoomTarget = { room: "work", view: "agenda" };
  const quiet = isQuiet(start, ready.hidden);

  const insight = start.insight?.text.trim() ? start.insight : undefined;
  // The sentence opens the waiting Task it speaks of, when that row is known.
  const source = insight ? insightSource(start) : undefined;
  const moreToday = today ? todayMore(today) : 0;
  // Under which Agenda group the tasks not shown here are, so the count leads to them.
  const moreIn = today ? todayMoreIn(today) : [];
  const openReview =
    review && onNavigate && dueCards(start) > 0
      ? () => onNavigate(review)
      : undefined;
  const openSuggestions =
    suggestions && onNavigate ? () => onNavigate(suggestions) : undefined;
  const suggestionsLine = suggestionsMeta(start, t);
  const automationsLine = automationsMeta(start, t);
  const communicationsLine = communicationsMeta(start, t);
  const showCommunications = Boolean(
    onNavigate && communicationsLine && roomEnabled("communications"),
  );

  return (
    <>
      {stale}
      {health.ask}
      {insight && source && onNavigate ? (
        <ul className="start-home-insight start-home-insight--row">
          <Row
            primary={insight.text}
            secondary={<span className="start-home-meta">{source.title}</span>}
            navigates
            onOpen={() => onNavigate(waitingTarget(source))}
          />
        </ul>
      ) : insight ? (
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
      {/* Without a next step there is no pace to stand over. */}
      {next.part ? null : health.line}
      <NextStepBlock
        next={next}
        t={t}
        now={now}
        onNavigate={onNavigate}
        onRetry={onRetry}
        failed={notice("next_step")}
        pace={
          <>
            {notice("pace")}
            {health.line}
            {pace}
          </>
        }
        ring={cardRing}
      />
      {notice("workload")}
      {lighter}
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

      {start.today?.items.length || failed.has("today") ? (
        <section className="start-home-block" aria-labelledby={`${ids}-today`}>
          <h3 className="start-inbox-section" id={`${ids}-today`}>
            {start.today ? (
              <Counted
                text={
                  cardRow
                    ? t.todayRestHeading(todayCount - 1)
                    : t.todayHeading(todayCount)
                }
              />
            ) : (
              t.todayTitle
            )}
          </h3>
          {notice("today")}
          {today ? (
            <>
              {today.items.length ? (
                <ul className="start-home-rows">
                  {today.items.map((row) => {
                    const meta = todayMeta(row, now, t);
                    const target = recordTarget(row);
                    const ring = row.kind === "task" && done.complete;
                    return (
                      <Row
                        key={row.id}
                        record={target}
                        leading={
                          ring ? (
                            <StatusGlyph kind="task" status="todo" />
                          ) : undefined
                        }
                        onLeading={
                          ring ? () => done.complete?.(row) : undefined
                        }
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
                            {meta.time ? (
                              <>
                                {" "}
                                <span className="start-home-time">
                                  {meta.time}
                                </span>
                              </>
                            ) : null}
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
              ) : null}
              {/* The list's way on is a row like the other ways on: "Öppna Agenda", how many more, ›. */}
              {onNavigate ? (
                <ul className="start-home-links start-home-agenda">
                  <Row
                    primary={t.openAgenda}
                    secondary={
                      moreToday > 0 ? (
                        <span className="start-home-meta">
                          {t.moreTasks(moreToday, moreIn)}
                        </span>
                      ) : undefined
                    }
                    navigates
                    onOpen={() => onNavigate(agenda)}
                  />
                </ul>
              ) : null}
            </>
          ) : null}
        </section>
      ) : null}

      {rows.length > 0 || failed.has("ready") ? (
        <section
          className="start-home-block start-home-block--ready"
          aria-labelledby={`${ids}-ready`}
        >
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
                    compact={readyCompact}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {/* The two ways on share one block, one line each where they fit: the name, then its count
          on the right. The suggestions' count is in the text colour (they wait on the owner's answer); the
          review's is muted (it is there for the day). A review card is asked in the review, never here. */}
      {openReview || openSuggestions || health.row ? (
        <div className="start-home-block start-home-block--ways">
          {notice("suggestions")}
          {health.row ? (
            <ul className="start-home-links">{health.row}</ul>
          ) : null}
          {openReview ? (
            <ul className="start-home-links" aria-label={t.review}>
              <Row
                primary={t.review}
                secondary={
                  <span className="start-home-meta">
                    {t.reviewDue(dueCards(start))}
                  </span>
                }
                navigates
                onOpen={openReview}
              />
            </ul>
          ) : null}
          {openSuggestions ? (
            <ul className="start-home-links" aria-label={t.suggestions}>
              <Row
                primary={t.suggestions}
                secondary={
                  suggestionsLine ? (
                    <span data-waiting="true">{suggestionsLine}</span>
                  ) : undefined
                }
                navigates
                onOpen={openSuggestions}
              />
            </ul>
          ) : null}
        </div>
      ) : (
        notice("suggestions")
      )}

      <WaitingBlock
        waiting={waiting}
        read={readWaiting}
        t={t}
        now={now}
        onNavigate={onNavigate}
        notice={notice("waiting")}
        failed={failed.has("waiting")}
      />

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

/** The quiet day's way on: "Öppna Agenda ›", a tertiary button on the rows' text edge. */
export function OpenButton({
  label,
  onOpen,
}: {
  label: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="sk-btn--open start-home-open"
      onClick={onOpen}
    >
      <span>{label}</span>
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
