/**
 * The queue the room holds, and how a read, a poll and the room's own writes change it. Pure functions, no React.
 *
 * The poll looks back a little before its cursor, so the same row can come twice: a matter is taken only when its
 * `version` or `changed_at` differs from the one held, a draft only when its `version` or `digest` does. `removed` takes
 * matters out (the trash), and `resync` says the room must read the queue again (more changed than one poll carries).
 */
import {
  DEFAULT_FILTER,
  type Counts,
  type DraftState,
  type DraftSummary,
  type ItemRow,
  type PollRead,
  type QueueFilter,
  type QueueRead,
  type Review,
} from "./transport";

export type Queue = {
  /** The rows of the filter, newest change first. */
  items: readonly ItemRow[];
  counts: Counts;
  /** Where the next poll starts (get_communications' `poll_cursor`, then each poll's `cursor`). */
  pollCursor: string;
  /**
   * Where the rest of the filter is read, or null when all of it is held. The server takes a cursor only with the
   * arguments it was given for, so it is one of a read with this very filter; without one the filter is read from its
   * start.
   */
  rest: { cursor?: string } | null;
  filter: QueueFilter;
  /** The latest review of each source: what the room covers. */
  reviews: readonly Review[];
};

/** What a poll did to the queue. `resync`: drop the queue and read it again. */
export type PollOutcome =
  | { resync: true }
  | {
      resync: false;
      queue: Queue;
      /** Ids of matters (or their drafts) that changed in this poll, whether they are in the filter or not. */
      changed: ReadonlySet<string>;
      /** Draft summaries of this poll, by matter id: the open item's draft compares its own copy with them. */
      drafts: ReadonlyMap<string, DraftSummary>;
      removed: ReadonlySet<string>;
    };

export function queueOf(read: QueueRead, filter: QueueFilter): Queue {
  return {
    items: sortRows(read.items),
    counts: read.counts,
    pollCursor: read.poll_cursor,
    rest: restOf(read),
    filter,
    reviews: read.reviews,
  };
}

function restOf(read: QueueRead): Queue["rest"] {
  return read.next_cursor ? { cursor: read.next_cursor } : null;
}

/**
 * The open matters of the answer that opened the room. Claude asked for it, with arguments the room is not told: it may
 * hold later matters too, or only some of the open ones, and its cursor is no use to the room. The server's own count
 * says whether open matters are missing.
 */
export function openingQueue(read: QueueRead): Queue {
  const items = read.items.filter((row) => inFilter(row, DEFAULT_FILTER));
  return {
    ...queueOf({ ...read, items }, DEFAULT_FILTER),
    rest: items.length < read.counts.open_total ? {} : null,
  };
}

/** A further page of the same filter: rows not held yet are added, the cursor moves on. */
export function withPage(queue: Queue, read: QueueRead): Queue {
  const held = new Set(queue.items.map((row) => row.id));
  return {
    ...queue,
    items: sortRows([
      ...queue.items,
      ...read.items.filter((row) => !held.has(row.id)),
    ]),
    counts: read.counts,
    rest: restOf(read),
  };
}

/** Newest change first; the id decides between two equal times, so the order never flickers. */
export function sortRows(rows: readonly ItemRow[]): ItemRow[] {
  return [...rows].sort((a, b) =>
    a.changed_at === b.changed_at
      ? a.id.localeCompare(b.id)
      : a.changed_at < b.changed_at
        ? 1
        : -1,
  );
}

/** Whether a row belongs to the filter as the server would read it. */
export function inFilter(row: ItemRow, filter: QueueFilter): boolean {
  return (
    filter.states.includes(row.state) &&
    (filter.attention === undefined || row.attention === filter.attention) &&
    (filter.responsibility === undefined ||
      row.responsibility === filter.responsibility)
  );
}

export function sameFilter(a: QueueFilter, b: QueueFilter): boolean {
  return (
    a.attention === b.attention &&
    a.responsibility === b.responsibility &&
    a.states.join() === b.states.join()
  );
}

/** Whether `next` is news against `held`: another version or another change time. */
export function rowIsNews(held: ItemRow | undefined, next: ItemRow): boolean {
  return (
    held === undefined ||
    held.version !== next.version ||
    held.changed_at !== next.changed_at
  );
}

/** Whether a draft summary is news against the one held. */
export function draftIsNews(
  held: Pick<DraftSummary, "version" | "digest"> | null | undefined,
  next: Pick<DraftSummary, "version" | "digest">,
): boolean {
  return (
    held === null ||
    held === undefined ||
    held.version !== next.version ||
    held.digest !== next.digest
  );
}

/**
 * Puts rows the room holds fresher (a write's answer, a poll) into the queue: a row of the filter is replaced or added,
 * a row that left the filter is taken out. A row no newer than the one held is ignored.
 */
export function withRows(queue: Queue, rows: readonly ItemRow[]): Queue {
  const byId = new Map(queue.items.map((row) => [row.id, row]));
  let touched = false;
  for (const row of rows) {
    const held = byId.get(row.id);
    if (held && !rowIsNews(held, row)) continue;
    if (held && held.version > row.version) continue;
    touched = true;
    if (inFilter(row, queue.filter)) byId.set(row.id, row);
    else byId.delete(row.id);
  }
  return touched ? { ...queue, items: sortRows([...byId.values()]) } : queue;
}

/** A draft summary on the row of its matter. A closed draft (cancelled) leaves the row without an open draft. */
function withDraft(row: ItemRow, draft: DraftSummary): ItemRow {
  const held = row.draft;
  if (held && held.id === draft.id && !draftIsNews(held, draft)) return row;
  if (held && held.id === draft.id && held.version > draft.version) return row;
  if (draft.closed_at !== null || draft.state === "cancelled")
    return held && held.id !== draft.id ? row : { ...row, draft: null };
  return { ...row, draft };
}

/** How long an attempt may go without a report: its outcome is then unknown (the server's own limit, ADR-015 §4). */
const ATTEMPT_MS = 10 * 60_000;

/**
 * When a draft's state ends by itself on the server's clock (ISO), or null: an approval after a day, an attempt nobody
 * reported on after ten minutes (a draft is moved when its attempt starts and not changed while that one waits). No
 * poll says so, since nothing is written when it happens.
 */
export function stateEnd(
  state: DraftState,
  approvalEndsAt: string | null,
  updatedAt: string,
): string | null {
  if (state === "approved") return approvalEndsAt;
  const started = Date.parse(updatedAt);
  return state === "delivery_pending" && !Number.isNaN(started)
    ? new Date(started + ATTEMPT_MS).toISOString()
    : null;
}

/** What the server reads the draft as from then on. */
export function stateAfter(state: DraftState): DraftState {
  if (state === "approved") return "ready_for_review";
  return state === "delivery_pending" ? "delivery_unknown" : state;
}

function rowEnd({ draft }: ItemRow): string | null {
  return (
    draft &&
    stateEnd(draft.state, draft.approval_expires_at ?? null, draft.updated_at)
  );
}

/** When the next of the rows' drafts changes state by itself, or null. */
export function nextStateEnd(queue: Queue | undefined): string | null {
  const ends = (queue?.items ?? []).flatMap((row) => rowEnd(row) ?? []);
  return ends.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
}

/** The rows as the server reads them once it is `end`. */
export function withEnded(queue: Queue, end: string): Queue {
  return {
    ...queue,
    items: queue.items.map((row) => {
      const ends = rowEnd(row);
      return row.draft && ends && Date.parse(ends) <= Date.parse(end)
        ? {
            ...row,
            draft: {
              ...row.draft,
              state: stateAfter(row.draft.state),
              approval_expires_at: null,
            },
          }
        : row;
    }),
  };
}

export function applyPoll(queue: Queue, poll: PollRead): PollOutcome {
  if (poll.resync) return { resync: true };
  const removed = new Set(poll.removed);
  const changed = new Set<string>([
    ...poll.items.map((row) => row.id),
    ...poll.drafts.map((draft) => draft.item_id),
  ]);
  let next = withRows(queue, poll.items);
  const drafts = new Map(poll.drafts.map((draft) => [draft.item_id, draft]));
  if (drafts.size > 0) {
    let draftTouched = false;
    const items = next.items.map((row) => {
      const draft = drafts.get(row.id);
      if (!draft) return row;
      const updated = withDraft(row, draft);
      if (updated !== row) draftTouched = true;
      return updated;
    });
    if (draftTouched) next = { ...next, items };
  }
  if (removed.size > 0)
    next = {
      ...next,
      items: next.items.filter((row) => !removed.has(row.id)),
    };
  return {
    resync: false,
    queue: { ...next, counts: poll.counts, pollCursor: poll.cursor },
    changed,
    drafts,
    removed,
  };
}

/** Whether a poll brought anything at all (a calm poll lets the poller slow down). */
export function pollHadNews(poll: PollRead): boolean {
  return (
    poll.resync ||
    poll.items.length > 0 ||
    poll.drafts.length > 0 ||
    poll.removed.length > 0
  );
}

/**
 * Whose move a matter is (design 1.3), the queue's one division of the open matters:
 * - `mine`: it needs something (not for information only), and it is on the owner, shared or not set, or it is on
 *   someone else but its follow-up day has come (chasing them is the owner's move);
 * - `others`: on someone else, with a follow-up day ahead or none;
 * - `fyi`: for information only.
 */
export type Turn = "mine" | "others" | "fyi";
export const TURNS: readonly Turn[] = ["mine", "others", "fyi"];

/** Whether the follow-up day has come. `today` is the owner's day as YYYY-MM-DD, so string order is day order. */
function followUpCame(row: ItemRow, today: string): boolean {
  return row.follow_up_on !== null && row.follow_up_on <= today;
}

export function turnOf(row: ItemRow, today: string): Turn {
  if (row.attention === "fyi") return "fyi";
  if (row.responsibility !== "other" || followUpCame(row, today)) return "mine";
  return "others";
}

/** sortRows' order (the newest change first, the id between equals) as a comparator. */
function byChange(a: ItemRow, b: ItemRow): number {
  return a.changed_at === b.changed_at
    ? a.id.localeCompare(b.id)
    : a.changed_at < b.changed_at
      ? 1
      : -1;
}

/** The earlier day or instant first; a row without one last. */
function byDay(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

/** The priority board's tier as a rank: top, important, no tier, not now. */
function byTier(a: ItemRow, b: ItemRow): number {
  const rank = (row: ItemRow): number =>
    row.priority_tier === "top"
      ? 0
      : row.priority_tier === "important"
        ? 1
        : row.priority_tier === "not_now"
          ? 3
          : 2;
  return rank(a) - rank(b);
}

/**
 * The order within a group (design 1.3). Mine: a follow-up whose day has come first (the oldest first), then a draft to
 * review, then the tier (top, important, none, not now), then the newest change. Others: the nearest follow-up first, none last. For information: the newest change.
 */
function turnOrder(turn: Turn, today: string) {
  return (a: ItemRow, b: ItemRow): number => {
    if (turn === "mine") {
      const cameA = followUpCame(a, today);
      const cameB = followUpCame(b, today);
      if (cameA !== cameB) return cameA ? -1 : 1;
      if (cameA) {
        const day = byDay(a.follow_up_on, b.follow_up_on);
        if (day !== 0) return day;
      }
      const readyA = a.draft?.state === "ready_for_review";
      const readyB = b.draft?.state === "ready_for_review";
      if (readyA !== readyB) return readyA ? -1 : 1;
      const tier = byTier(a, b);
      if (tier !== 0) return tier;
    }
    if (turn === "others") {
      const day = byDay(a.follow_up_on, b.follow_up_on);
      if (day !== 0) return day;
    }
    return byChange(a, b);
  };
}

/** The open matters by whose move they are, in TURNS' order, each group in its own order; an empty group is absent. */
export function groupByTurn(
  rows: readonly ItemRow[],
  today: string,
): Map<Turn, ItemRow[]> {
  const found = new Map<Turn, ItemRow[]>();
  for (const row of rows) {
    const turn = turnOf(row, today);
    const group = found.get(turn);
    if (group) group.push(row);
    else found.set(turn, [row]);
  }
  const groups = new Map<Turn, ItemRow[]>();
  for (const turn of TURNS) {
    const group = found.get(turn);
    if (group) groups.set(turn, group.sort(turnOrder(turn, today)));
  }
  return groups;
}

/**
 * The order of a list that is not grouped: Later by the day the matter comes back (the nearest first), Resolved by when
 * it was resolved (the latest first), the change order between equals.
 */
export function sortForState(
  rows: readonly ItemRow[],
  state: ItemRow["state"],
): ItemRow[] {
  const order =
    state === "deferred"
      ? (a: ItemRow, b: ItemRow) =>
          byDay(a.deferred_until, b.deferred_until) || byChange(a, b)
      : state === "resolved"
        ? (a: ItemRow, b: ItemRow) =>
            byDay(b.resolved_at, a.resolved_at) || byChange(a, b)
        : byChange;
  return [...rows].sort(order);
}

/** The rows of one tab in the order they are shown: the open ones group by group, the others as sortForState. */
export function shownOrder(
  rows: readonly ItemRow[],
  state: ItemRow["state"],
  today: string,
): ItemRow[] {
  return state === "open"
    ? [...groupByTurn(rows, today).values()].flat()
    : sortForState(rows, state);
}
