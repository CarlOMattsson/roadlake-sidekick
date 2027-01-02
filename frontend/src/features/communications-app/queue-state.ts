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
  type ItemChanges,
  type ItemRow,
  type PollRead,
  type QueueFilter,
  type QueueRead,
  type Review,
} from "./transport";
import { isDue } from "./days";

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
  return [...rows].sort(byChange);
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

/**
 * Whether `next` is news against `held`: another version or change time, or another turn (an approval that ran out, or a
 * new day, moves the turn and writes nothing).
 */
export function rowIsNews(held: ItemRow | undefined, next: ItemRow): boolean {
  return (
    held === undefined ||
    held.version !== next.version ||
    held.changed_at !== next.changed_at ||
    held.turn !== next.turn ||
    held.turn_reason !== next.turn_reason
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

/**
 * The row with another draft than the one its turn was read with. The turn follows what the reply now says; where that is
 * nothing, a turn that was about the reply falls back to who the matter was set on. Its next read says the rest.
 */
function withTurnOf(row: ItemRow, draft: DraftSummary | null): ItemRow {
  const next = { ...row, draft };
  const reason = replyReason(draft);
  if (!reason && !ABOUT_REPLY.includes(reasonOf(row))) return next;
  const them = !reason && row.responsibility === "other";
  return {
    ...next,
    turn: them ? "them" : "me",
    turn_reason: reason ?? "set",
  };
}

/**
 * "Open again". A resolved matter is given back to the owner, so the side is named; the server reads an opening that
 * names none as Undo, which puts the matter back where it stood.
 */
export function openedAgain(
  row: Pick<ItemRow, "state" | "responsibility">,
): ItemChanges {
  if (row.state !== "resolved") return { state: "open" };
  const { responsibility } = row;
  return {
    state: "open",
    responsibility: responsibility === "other" ? "me" : responsibility,
  };
}

/** A draft summary on the row of its matter. A closed draft (cancelled) leaves the row without an open draft. */
function withDraft(row: ItemRow, draft: DraftSummary): ItemRow {
  const held = row.draft;
  if (held && held.id === draft.id && !draftIsNews(held, draft)) return row;
  if (held && held.id === draft.id && held.version > draft.version) return row;
  if (draft.closed_at !== null || draft.state === "cancelled")
    // A row without it already says what the server makes of the matter.
    return held?.id === draft.id ? withTurnOf(row, null) : row;
  return withTurnOf(row, draft);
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
            turn: "me" as const,
            turn_reason:
              row.draft.state === "approved"
                ? ("approval_lapsed" as const)
                : ("delivery_unknown" as const),
            draft: {
              ...row.draft,
              state: stateAfter(row.draft.state),
              approval_expires_at: null,
              ...(row.draft.state === "approved"
                ? { approval_lapsed_at: ends }
                : {}),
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

/** Where an open matter stands in the queue: on the owner, on someone else, or for information only. */
export type Turn = "mine" | "others" | "fyi";
export const TURNS: readonly Turn[] = ["mine", "others", "fyi"];
/** The server's reasons. `approved_not_sent`: the reply is approved and nothing has gone. */
export type TurnReason = ItemRow["turn_reason"] | "approved_not_sent";

/** Why it is the owner's (or the others') turn, the most pressing first: the order of the matters that wait on the owner. */
const REASONS: readonly TurnReason[] = [
  "delivery_failed",
  "delivery_unknown",
  "approval_lapsed",
  "approval_withdrawn",
  "approved_not_sent",
  "follow_up_overdue",
  "draft_to_review",
  "draft_at_service",
  "reply_sent",
  "set",
];

/** The reasons that are about the reply itself: the row then opens the reply, where the way on is. */
const ABOUT_REPLY: readonly TurnReason[] = [
  "delivery_failed",
  "delivery_unknown",
  "approval_lapsed",
  "approval_withdrawn",
  "approved_not_sent",
  "draft_to_review",
  "draft_at_service",
];

/** What the reply itself says of why it is the owner's turn, in the server's order; undefined when it says nothing. */
function replyReason(draft: DraftSummary | null): TurnReason | undefined {
  if (!draft) return undefined;
  const { state, approval_lapsed_at: lapsed } = draft;
  if (state === "ready_for_review" && lapsed) return "approval_lapsed";
  if (
    (state === "ready_for_review" || state === "editing") &&
    draft.approval_withdrawn_at
  )
    return "approval_withdrawn";
  return REASON_OF_STATE[state];
}
const REASON_OF_STATE: Partial<Record<DraftState, TurnReason>> = {
  failed: "delivery_failed",
  delivery_unknown: "delivery_unknown",
  approved: "approved_not_sent",
  ready_for_review: "draft_to_review",
  provider_draft: "draft_at_service",
};

/**
 * The server's reason. One this version has no words for reads as "set"; a server from before it gave any leaves it to
 * the reply, else to who the matter was set on.
 */
export function reasonOf(row: ItemRow): TurnReason {
  const given = row.turn_reason as TurnReason | undefined;
  if (given === undefined) return replyReason(row.draft) ?? "set";
  return REASONS.includes(given) ? given : "set";
}

export function turnOf(row: ItemRow): Turn {
  const reason = reasonOf(row);
  if (row.attention === "fyi" && (reason === "set" || reason === "reply_sent"))
    return "fyi";
  const turn = row.turn as ItemRow["turn"] | undefined;
  const set =
    row.responsibility === "other" && !ABOUT_REPLY.includes(reason)
      ? "them"
      : "me";
  return (turn ?? set) === "them" ? "others" : "mine";
}

/** Whether the matter's reply is what it waits for. */
export function opensReply(row: ItemRow): boolean {
  return (
    row.state === "open" &&
    row.draft !== null &&
    (row.draft?.state === "approved" || ABOUT_REPLY.includes(reasonOf(row)))
  );
}

/** How many open matters wait on the owner and on others: the server's own numbers, never a count of the rows held. */
export function waitingCounts(counts: Counts): { me: number; them: number } {
  const held: Partial<Counts> = counts;
  return {
    me: held.waiting_on_me ?? counts.open_by_responsibility.me,
    them: held.waiting_on_them ?? counts.open_by_responsibility.other,
  };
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

/** The follow-up day when it is still to come: one that has passed without being late was answered by a later reply. */
function dayAhead(row: ItemRow, now: Date): string | null {
  return isDue(row.follow_up_on, now) ? null : row.follow_up_on;
}

/**
 * The order within a group, as the server pages it. On the owner: by the reason's rank, a late follow-up by its day;
 * what only waits (`set`) by the nearest day to come, none last. On others: the nearest return day first, those without
 * one by the longest wait. The newest change between equals.
 */
function turnOrder(turn: Turn, now: Date) {
  return (a: ItemRow, b: ItemRow): number => {
    const reason = reasonOf(a);
    const ranked =
      turn === "mine"
        ? REASONS.indexOf(reason) - REASONS.indexOf(reasonOf(b))
        : 0;
    if (ranked !== 0) return ranked;
    let order = 0;
    if (turn === "others")
      order =
        byDay(dayAhead(a, now), dayAhead(b, now)) ||
        (dayAhead(a, now) ? 0 : byDay(a.waiting_since, b.waiting_since));
    else if (reason === "follow_up_overdue")
      order = byDay(a.follow_up_on, b.follow_up_on);
    else if (turn === "mine" && reason === "set")
      order = byDay(dayAhead(a, now), dayAhead(b, now));
    return order || byChange(a, b);
  };
}

/** The open matters by whose move they are, in TURNS' order, each group in its own order; an empty group is absent. */
export function groupByTurn(
  rows: readonly ItemRow[],
  now: Date = new Date(),
): Map<Turn, ItemRow[]> {
  const groups = new Map<Turn, ItemRow[]>();
  for (const turn of TURNS) {
    const group = rows.filter((row) => turnOf(row) === turn);
    if (group.length > 0) groups.set(turn, group.sort(turnOrder(turn, now)));
  }
  return groups;
}

/** The matters whose title, person, project or task holds every typed word. */
export function matching(
  rows: readonly ItemRow[],
  query: string,
): readonly ItemRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    const text = [
      row.title,
      row.contact_name,
      row.project_title,
      row.task_title,
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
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
): ItemRow[] {
  return state === "open"
    ? [...groupByTurn(rows).values()].flat()
    : sortForState(rows, state);
}
