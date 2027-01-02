import type { ReactNode } from "react";
import { Fold } from "../../../mcp-apps/ui/fold";
import { agendaGroupLabel, agendaLabelsFor } from "../agenda-labels";
import { Counted } from "../../../mcp-apps/ui/count";
import { TaskMark } from "../../../mcp-apps/task-marks";
import type { WorkItemRecord } from "../../transport/transport";
import { RecordTitle } from "../../board/board-card";
import {
  cardKey,
  type AgendaBucket,
  type DatedAgendaSection,
} from "../../shared/work-items";
import {
  LONG_WAIT_DAYS,
  capital,
  waitingRows,
  waitingSummary,
  type WaitingLabels,
  type WaitingRow,
} from "../../shared/waiting";
import { sectionHeading, stickyHeading } from "./agenda-helpers";
import { AgendaNotice, rowSpot } from "./agenda-notice";
import { AgendaRow } from "./agenda-row";
import { MoveAllOverdue, MoveAllResult } from "./move-all-overdue";
import type { AgendaRowContext } from "./row-context";
import { moveAllKinds, type MoveAllPartial } from "./use-agenda-bulk";
import { heldOff } from "../../shared/held-off";

/** The group heading that sticks under the host's navigation while its records scroll under it. */
function GroupHead({
  children,
  overdue = false,
  focusable = false,
}: {
  children: ReactNode;
  /** The Overdue group's heading carries `data-group="overdue"`. */
  overdue?: boolean;
  /** Focus can be sent to the heading (an emptied group hands it focus). */
  focusable?: boolean;
}) {
  return (
    <div className="work-agenda-group-head" style={stickyHeading}>
      <h3
        className="work-agenda-group"
        data-group={overdue ? "overdue" : undefined}
        tabIndex={focusable ? -1 : undefined}
      >
        {children}
      </h3>
    </div>
  );
}

/** One group of dated records: its heading, the rows still to deal with, the handled ones under a line, and the move-all action. */
export function AgendaSection({
  ctx,
  section,
  rows,
  moveAllOffered,
  onMoveAll,
  movePartial,
  onRetryMove,
  onUndoMove,
}: {
  ctx: AgendaRowContext;
  section: DatedAgendaSection;
  /** The rows of the group as shown: those still open, and those handled (they sink under a line). */
  rows: { open: WorkItemRecord[]; handled: WorkItemRecord[] };
  /** The host can reschedule in bulk. */
  moveAllOffered: boolean;
  onMoveAll: (records: WorkItemRecord[]) => void;
  /** A move-all that stopped halfway: its one result replaces the button until its Try again or Ångra is used. */
  movePartial?: MoveAllPartial;
  onRetryMove?: () => void;
  onUndoMove?: () => void;
}) {
  const { labels: t, now, disabled } = ctx;
  const overdue = section.group === "overdue";
  // The rows still to deal with: what `moveAllOverdue` moves and what the heading counts, one number at once
  // (a row standing for its Ångra is not counted, so the heading and the button agree). Only Tasks: the move takes
  // Tasks alone, and a Step is its Task's to deal with. A tick waiting to be sent counts as done.
  const movableRows = rows.open.filter(
    (item) =>
      item.kind === "task" &&
      ctx.rows.current(item).status !== "completed" &&
      !ctx.sending.has(item.id.toLowerCase()) &&
      !ctx.rows.triaged[cardKey(item)],
  );
  const movable = movableRows.length;
  const kinds = moveAllKinds(movableRows, now);
  const heading = sectionHeading(t, section, now, overdue ? movable : 0);
  const partial = overdue ? movePartial : undefined;
  return (
    <section aria-label={heading}>
      <GroupHead overdue={overdue} focusable>
        <Counted text={heading} />
      </GroupHead>
      {rows.open.length > 0 && (
        <ul className="work-list">
          {rows.open.map((record) => (
            <AgendaRow
              key={cardKey(record)}
              ctx={ctx}
              record={record}
              group={section.group}
            />
          ))}
        </ul>
      )}
      {rows.handled.length > 0 && (
        <ul className="work-list work-agenda-handled">
          {rows.handled.map((record) => (
            <AgendaRow
              key={cardKey(record)}
              ctx={ctx}
              record={record}
              group={section.group}
            />
          ))}
        </ul>
      )}
      {/* The group's action after its last row, so the heading meets its first row. */}
      {partial && onRetryMove && onUndoMove ? (
        <MoveAllResult
          labels={t}
          result={partial}
          disabled={disabled}
          onRetry={onRetryMove}
          onUndo={onUndoMove}
        />
      ) : (
        overdue &&
        movable > 0 &&
        moveAllOffered && (
          <MoveAllOverdue
            labels={t}
            dates={kinds.dates}
            followUps={kinds.followUps}
            disabled={disabled}
            onMove={() => onMoveAll(section.items)}
          />
        )
      )}
      {/* A failed `moveAllOverdue` or its Ångra says so under the button, with its Try again. */}
      {overdue && (
        <AgendaNotice spot="moveAll" source={ctx.notice} labels={t} />
      )}
    </section>
  );
}

/**
 * The Utan datum fold: the open Tasks without a date (the agenda reads them with include_undated, they come last),
 * folded until opened, in the markup of the `doneToday` fold. Its count is the rows read so far; "n+" while more pages
 * follow, since those are all undated too.
 */
export function UndatedSection({
  ctx,
  section,
  rows,
  more,
  open,
  onToggle,
}: {
  ctx: AgendaRowContext;
  section: DatedAgendaSection;
  rows: WorkItemRecord[];
  /** Another page follows, so more undated Tasks may come. */
  more: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const name = agendaGroupLabel(
    agendaLabelsFor(ctx.labels.dateLocale),
    section.group,
  );
  const text = `${name} (${rows.length}${more ? "+" : ""})`;
  return (
    <section className="work-column" aria-label={name} data-agenda-undated="">
      <h3>
        <Fold text={text} open={open} onToggle={onToggle} />
      </h3>
      {open && (
        <ul className="work-list">
          {rows.map((record) => (
            <AgendaRow
              key={cardKey(record)}
              ctx={ctx}
              record={record}
              group={section.group}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The `doneToday` fold last in the Agenda, folded until opened. The same markup and classes as the Work room's `completed` fold
 * (board.tsx); a ring tap opens the Task again and the row goes back to its group.
 */
export function DoneTodaySection({
  ctx,
  done,
  open,
  onToggle,
}: {
  ctx: AgendaRowContext;
  done: { record: WorkItemRecord; group: AgendaBucket }[];
  open: boolean;
  onToggle: () => void;
}) {
  const a = agendaLabelsFor(ctx.labels.dateLocale);
  return (
    <section
      className="work-column"
      aria-label={a.doneToday}
      data-agenda-done=""
    >
      <h3>
        <Fold
          text={`${a.doneToday} (${done.length})`}
          meta={a.doneSince}
          open={open}
          onToggle={onToggle}
        />
      </h3>
      {open && (
        <ul className="work-list">
          {done.map(({ record, group }) => (
            <AgendaRow
              key={cardKey(record)}
              ctx={ctx}
              record={record}
              group={group}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The waiting view: the Tasks waiting on someone, who, for how long, the follow-up day, and the reminder button. */
export function WaitingSection({
  ctx,
  labels: wt,
  records,
  reminded,
  onRemind,
}: {
  ctx: AgendaRowContext;
  labels: WaitingLabels;
  records: WorkItemRecord[];
  reminded: Record<string, boolean>;
  onRemind: (record: WorkItemRecord) => void;
}) {
  return (
    <section aria-label={wt.heading(records.length)}>
      <GroupHead>{wt.heading(records.length)}</GroupHead>

      <ul className="work-list">
        {waitingRows(records, ctx.now).map((row) => (
          <WaitingRowView
            key={cardKey(row.item)}
            ctx={ctx}
            labels={wt}
            row={row}
            reminded={reminded[cardKey(row.item)] === true}
            onRemind={onRemind}
          />
        ))}
      </ul>
    </section>
  );
}

/** One row of the waiting view: who, for how long, the Task, and the reminder button. */
function WaitingRowView({
  ctx,
  labels: wt,
  row: { item, who, days },
  reminded: set,
  onRemind,
}: {
  ctx: AgendaRowContext;
  labels: WaitingLabels;
  row: WaitingRow;
  reminded: boolean;
  onRemind: (record: WorkItemRecord) => void;
}) {
  const { disabled, rowQueue, offers } = ctx;
  const key = cardKey(item);
  const long = days !== null && days >= LONG_WAIT_DAYS;
  const summary = waitingSummary(item, who, ctx.now, ctx.labels.dateLocale);
  const followUp = summary?.followUp
    ? { text: summary.followUp, reached: summary.reached }
    : null;
  return (
    <li
      className="work-agenda-row work-waiting-row"
      data-agenda-key={key}
      tabIndex={-1}
      aria-busy={rowQueue.pending(key) > 0 || undefined}
    >
      <p className="work-waiting-who">
        {who && item.waiting_on_contact_id ? (
          <button
            type="button"
            className="work-waiting-name work-waiting-link"
            {...heldOff(disabled)}
            onClick={() =>
              ctx.onOpen({
                kind: "contact",
                id: item.waiting_on_contact_id ?? "",
              })
            }
          >
            {who}
          </button>
        ) : (
          <span className="work-waiting-name">{who ?? wt.someone}</span>
        )}
        <span
          className="work-waiting-days"
          data-tone={long ? "overdue" : undefined}
        >
          {wt.days(days)}
        </span>
      </p>
      <div className="work-agenda-body">
        <RecordTitle
          item={item}
          held={disabled}
          onOpen={ctx.onOpen}
          locale={ctx.labels.dateLocale}
        />
        {followUp && (
          <p
            className="work-waiting-follow"
            data-tone={followUp.reached ? "overdue" : undefined}
          >
            {capital(followUp.text)}
          </p>
        )}
      </div>
      <AgendaNotice
        spot={rowSpot(key)}
        source={ctx.notice}
        labels={ctx.labels}
      />
      {item.kind === "task" &&
        offers.offers("update_task", { changes: { follow_up_at: null } }) && (
          <div className="work-waiting-actions">
            <button
              type="button"
              className="work-waiting-remind"
              aria-label={wt.remindName(item.title)}
              disabled={set}
              {...heldOff(disabled)}
              onClick={() => onRemind(item)}
            >
              {wt.remind}
            </button>
            {set && (
              <p role="status" className="work-waiting-reminded">
                {wt.reminded}
              </p>
            )}
          </div>
        )}
      {item.kind === "task" && <TaskMark task={item} />}
    </li>
  );
}
