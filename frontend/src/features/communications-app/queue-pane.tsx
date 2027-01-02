import { useId, type KeyboardEvent, type ReactNode } from "react";

import { ViewTabs } from "../mcp-apps/ui/view-tabs";
import { Counted } from "../mcp-apps/ui/count";
import { CreateField } from "../mcp-apps/ui/create-field";
import { workDate } from "../mcp-apps/ui/due";
import { Fold } from "../mcp-apps/ui/fold";
import { EmptyState, ErrorNotice, SkeletonRows } from "../mcp-apps/ui/states";
import { CoverageLine } from "./coverage-line";
import type { CommunicationsLabels } from "./labels";
import {
  groupByTurn,
  matching,
  shownOrder,
  sortForState,
  TURNS,
  type Turn,
} from "./queue-state";
import type { NewTitle } from "./use-new-title";
import type { QueueFolds } from "./use-queue-folds";
import { QueueRow } from "./queue-row";
import { ReviewOffer } from "./review-offer";
import { coverageOf } from "./sources";
import type { ItemRow, ItemState } from "./transport";
import type { LiveQueue } from "./use-live-queue";
import type { ReviewOffer as Offer } from "./use-review-offer";
import "./queue.css";

/** Rows per group in a narrow frame before "Show N more". */
export const GROUP_ROWS = 5;

/**
 * The queue's states as the room head's tabs (design M1): Open, Later, Resolved, each with its count when it has one.
 * They stand in the head at every width; where they do not fit beside the tools they give way to the view picker.
 */
export function StateTabs({
  labels,
  live,
}: {
  labels: CommunicationsLabels;
  live: LiveQueue;
}) {
  const queue = live.queue;
  const counts = queue?.counts;
  const counted = (n: number | undefined) => (n ? n : undefined);
  return (
    <ViewTabs<ItemState>
      label={labels.stateTabs}
      options={[
        {
          value: "open",
          label: labels.states.open,
          count: counted(counts?.open_total),
        },
        {
          value: "deferred",
          label: labels.states.deferred,
          count: counted(counts?.deferred),
        },
        {
          value: "resolved",
          label: labels.states.resolved,
          count: counted(counts?.resolved),
        },
      ]}
      value={queue?.filter.states[0] ?? "open"}
      onChange={(state) => {
        if (queue) live.setFilter({ ...queue.filter, states: [state] });
      }}
    />
  );
}

/** Moves the focus to the next or previous row's control (↑ ↓, j k), within the list. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const keys: Record<string, number> = {
    ArrowDown: 1,
    j: 1,
    ArrowUp: -1,
    k: -1,
  };
  const step = keys[event.key];
  if (step === undefined || event.altKey || event.ctrlKey || event.metaKey)
    return;
  const target = event.target as HTMLElement;
  if (target.matches("input[type='text'], textarea, select")) return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("[data-sk-open]"),
  );
  const at = rows.findIndex((row) => row.closest("li")?.contains(target));
  const next =
    rows[at === -1 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step))];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/** What the rows of the queue share: how they open, are chosen and resolved. */
export type RowActions = {
  openId: string | undefined;
  /** One column (a phone): groups stop after GROUP_ROWS and a row ends in ›. */
  narrow: boolean;
  choosing: boolean;
  chosen: ReadonlySet<string>;
  /** Rows just resolved by their ring, as they stood before: shown in place while the receipt offers Undo. */
  held: ReadonlyMap<string, ItemRow>;
  /** Rows whose ring write runs. */
  ringBusy: ReadonlySet<string>;
  onOpen: (id: string) => void;
  onChoose: (id: string, chosen: boolean) => void;
  onRing: (row: ItemRow) => void;
};

function Rows({
  rows,
  labels,
  actions,
}: {
  rows: readonly ItemRow[];
  labels: CommunicationsLabels;
  actions: RowActions;
}) {
  return (
    <ul className="comm-list">
      {rows.map((row) => (
        <QueueRow
          key={row.id}
          row={row}
          labels={labels}
          open={row.id === actions.openId}
          chevron={actions.narrow}
          choosing={actions.choosing}
          chosen={actions.chosen.has(row.id)}
          settled={actions.held.has(row.id)}
          ringBusy={actions.ringBusy.has(row.id)}
          onOpen={() => actions.onOpen(row.id)}
          onChoose={(chosen) => actions.onChoose(row.id, chosen)}
          onRing={() => actions.onRing(row)}
        />
      ))}
    </ul>
  );
}

/** The rows of the tab: the queue's, with the ones just resolved still in their place. */
export function shownRows(
  items: readonly ItemRow[],
  held: ReadonlyMap<string, ItemRow>,
  state: ItemState,
): ItemRow[] {
  return [
    ...items.filter((row) => !held.has(row.id)),
    ...[...held.values()].filter((row) => row.state === state),
  ];
}

export function QueuePane({
  labels,
  locale,
  live,
  search,
  actions,
  creating,
  newTitle,
  onCloseCreate,
  onCreate,
  ringFailed,
  nextReturn,
  sendMessage,
  review,
  folds,
}: {
  labels: CommunicationsLabels;
  locale: string;
  live: LiveQueue;
  /** The words searched for among the matters held; undefined while the search is closed. */
  search: { query: string; onQuery: (query: string) => void } | undefined;
  actions: RowActions;
  creating: boolean;
  /** The title being typed for a new matter, held while the list is away (use-new-title.ts). */
  newTitle: NewTitle;
  onCloseCreate: () => void;
  onCreate: (title: string) => Promise<boolean>;
  /** A ring's write (or its Undo) failed. */
  ringFailed: boolean;
  /** The nearest day a later matter comes back, when it is known (the "all done" state). */
  nextReturn?: string;
  sendMessage?: (text: string) => Promise<boolean>;
  /** The offer of a recurring review; absent where the room is given none. */
  review?: Offer;
  /** What is unfolded, kept while the list is away (use-queue-folds.ts). */
  folds: QueueFolds;
}) {
  const { wholeGroups, setWholeGroups, fyiOpen, setFyiOpen } = folds;
  const ids = useId();
  const queue = live.queue;

  if (live.phase === "failed")
    return (
      <ErrorNotice
        locale={locale}
        subject="communications"
        cause={live.cause}
        onRetry={live.reload}
      />
    );
  if (!queue) return <SkeletonRows rows={5} heading />;

  const stateTab = queue.filter.states[0] ?? "open";
  const counts = queue.counts;
  const all = shownRows(queue.items, actions.held, stateTab);
  const query = search?.query.trim() ?? "";
  const rows = query ? matching(all, query) : all;
  const firstUse =
    all.length === 0 &&
    counts.open_total + counts.deferred + counts.resolved === 0;

  const create = creating ? (
    <CreateField
      label={labels.newItem}
      placeholder={labels.newItemPlaceholder}
      kept={newTitle}
      onCreate={onCreate}
      onClose={onCloseCreate}
      closeLabel={labels.close}
      addLabel={labels.add}
      errorLabel={labels.createFailed}
    />
  ) : null;
  const notices = (
    <>
      {live.unread === "list" ? (
        <ErrorNotice
          locale={locale}
          placement="refresh"
          message={labels.listFailed}
          retrying={live.busy}
          onRetry={live.retry}
        />
      ) : live.paused ? (
        <ErrorNotice
          locale={locale}
          placement="refresh"
          message={labels.paused}
          onRetry={live.kick}
        />
      ) : null}
      {ringFailed ? (
        <p className="comm-row-error" role="alert">
          {labels.ringFailed}
        </p>
      ) : null}
    </>
  );
  // The end of the open queue: what the room covers, with the offer of a recurring review in it. The matters come first.
  const foot =
    stateTab === "open" && !query && (!firstUse || queue.reviews.length > 0) ? (
      <CoverageLine
        covered={coverageOf(queue.reviews, queue.items)}
        labels={labels}
      >
        {review && !firstUse && !actions.choosing ? (
          <ReviewOffer labels={labels} offer={review} variant="row" />
        ) : null}
      </CoverageLine>
    ) : null;
  const loadMore = !queue.rest ? null : live.unread === "more" ? (
    <ErrorNotice
      locale={locale}
      placement="row"
      message={labels.moreFailed}
      retrying={live.busy}
      onRetry={live.retry}
    />
  ) : (
    <button
      type="button"
      className="sk-btn sk-btn--secondary comm-more"
      disabled={live.busy}
      onClick={() => {
        // The further rows land in their groups, which on a phone show the first few until asked.
        setWholeGroups(new Set(TURNS));
        live.loadMore();
      }}
    >
      {labels.loadMore}
    </button>
  );

  let body: ReactNode;
  if (query)
    body =
      rows.length === 0 ? (
        <p className="comm-hint" role="status">
          {labels.linkNoMatches(query)}
        </p>
      ) : (
        <div className="comm-groups">
          <Rows
            rows={shownOrder(rows, stateTab)}
            labels={labels}
            actions={actions}
          />
          {loadMore}
        </div>
      );
  else if (firstUse)
    body = (
      <EmptyState
        title={labels.firstUseTitle}
        hint={labels.firstUseHint}
        ask={{
          locale,
          example: labels.firstUseExample,
          onSend: sendMessage
            ? () => void sendMessage(labels.firstUseExample)
            : undefined,
        }}
      >
        {review ? (
          <ReviewOffer labels={labels} offer={review} variant="button" />
        ) : null}
      </EmptyState>
    );
  else if (rows.length === 0)
    body =
      stateTab === "open" ? (
        <EmptyState
          title={labels.allDone}
          hint={
            counts.deferred > 0
              ? nextReturn
                ? labels.returnsOn(
                    counts.deferred,
                    workDate(nextReturn, new Date(), labels.dateLocale, {
                      inline: true,
                    }),
                  )
                : labels.returnsLater(counts.deferred)
              : undefined
          }
        />
      ) : (
        <EmptyState title={labels.emptyOther} />
      );
  else if (stateTab !== "open")
    body = (
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div
        className="comm-groups"
        onKeyDown={moveFocus}
        aria-busy={live.busy || undefined}
      >
        <Rows
          rows={sortForState(rows, stateTab)}
          labels={labels}
          actions={actions}
        />
        {loadMore}
      </div>
    );
  else {
    const groups = groupByTurn(rows);
    const section = (turn: Turn, group: ItemRow[]) => {
      const whole = !actions.narrow || wholeGroups.has(turn);
      const shown = whole ? group : group.slice(0, GROUP_ROWS);
      const headId = `${ids}-${turn}`;
      return (
        <section key={turn} className="comm-group" aria-labelledby={headId}>
          <h3 className="comm-group__head" id={headId}>
            <Counted text={`${labels.turns[turn]} (${group.length})`} />
          </h3>
          <Rows rows={shown} labels={labels} actions={actions} />
          {group.length > shown.length ? (
            <button
              type="button"
              className="comm-show-all"
              onClick={() => setWholeGroups((prev) => new Set(prev).add(turn))}
            >
              {labels.showMore(group.length - shown.length)}
            </button>
          ) : null}
        </section>
      );
    };
    const fyi = groups.get("fyi");
    // A matter open beside the list keeps its fold open, so the chosen row is never hidden.
    const fyiShown =
      fyiOpen || Boolean(fyi?.some((row) => row.id === actions.openId));
    body = (
      // The list's own keys: ↑ ↓ and j k move between rows (Enter opens, the ring and Space act on their own).
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div
        className="comm-groups"
        onKeyDown={moveFocus}
        aria-busy={live.busy || undefined}
      >
        {(["mine", "others"] as const).map((turn) => {
          const group = groups.get(turn);
          return group ? section(turn, group) : null;
        })}
        {fyi ? (
          <section className="comm-group comm-group--fold">
            <h3 className="comm-group__head">
              <Fold
                text={`${labels.turns.fyi} (${fyi.length})`}
                open={fyiShown}
                onToggle={() => setFyiOpen(!fyiShown)}
              />
            </h3>
            {fyiShown ? (
              <Rows rows={fyi} labels={labels} actions={actions} />
            ) : null}
          </section>
        ) : null}
        {loadMore}
      </div>
    );
  }

  return (
    <div className="comm-queue">
      {create}
      {search ? (
        <input
          type="search"
          className="comm-search"
          aria-label={labels.search}
          placeholder={labels.search}
          // Opened by a press or by "/": the owner is about to type.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          value={search.query}
          onChange={(event) => search.onQuery(event.currentTarget.value)}
        />
      ) : null}
      {notices}
      {body}
      {foot}
    </div>
  );
}
