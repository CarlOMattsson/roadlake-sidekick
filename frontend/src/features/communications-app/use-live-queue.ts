import { useCallback, useEffect, useRef, useState } from "react";

import { createPoller, type Poller } from "./poller";
import { momentNow, serverClock, useServerAlarm } from "./server-clock";
import { checkedSince } from "./sources";
import {
  applyPoll,
  nextStateEnd,
  openingQueue,
  pollHadNews,
  queueOf,
  sameFilter,
  withEnded,
  withPage,
  withRows,
  type PollOutcome,
  type Queue,
} from "./queue-state";
import {
  DEFAULT_FILTER,
  type CommunicationsTransport,
  type ItemRow,
  type QueueFilter,
  type QueueRead,
} from "./transport";

/** Poll failures in a row after which the room says, quietly, that it is not updating. */
export const PAUSED_AFTER = 3;

export type LiveQueue = {
  phase: "reading" | "ready" | "failed";
  queue: Queue | undefined;
  cause?: unknown;
  /** A read of another filter or a further page is on its way; the rows held stay on screen. */
  busy: boolean;
  /** The poll has failed PAUSED_AFTER times in a row. */
  paused: boolean;
  /** What the owner asked for and did not get: a further page, or the whole list (another tab). */
  unread: "more" | "list" | undefined;
  /** Asks for it again. */
  retry: () => void;
  setFilter: (filter: QueueFilter) => void;
  loadMore: () => void;
  /** Reads the queue again in place (Try again, a resync). */
  reload: () => void;
  /** Rows a write answered with. */
  applyRows: (rows: readonly ItemRow[]) => void;
  /** The owner wrote something: poll at once, so Claude's answer to it shows soon. */
  kick: () => void;
  /** The owner typed or chose: keep the fast pace. */
  touch: () => void;
};

/** The read that failed: a further page, or the list of a filter. */
type Unread = "more" | { filter: QueueFilter };

/** Whether a document is shown (not a background tab). */
function documentShown(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState !== "hidden"
  );
}

/**
 * The queue of the room and its live refresh. `initial` is get_communications' answer that opened the room, if any;
 * without it the queue is read here. `onPoll` hears every poll, so the open matter can read itself again: one that says
 * to read it all again too, and a queue that was read in place of another (`"reread"`), whose cursor is past what no poll
 * told.
 * Polling runs while `active` and the document is shown, and only where the host offers the poll tool.
 */
export function useLiveQueue({
  api,
  initial,
  active,
  onPoll,
}: {
  api: CommunicationsTransport;
  initial: QueueRead | undefined;
  active: boolean;
  onPoll?: (outcome: PollOutcome | "reread") => void;
}): LiveQueue {
  const [state, setState] = useState<{
    phase: LiveQueue["phase"];
    queue?: Queue;
    cause?: unknown;
  }>(() =>
    initial
      ? { phase: "ready", queue: openingQueue(initial) }
      : { phase: "reading" },
  );
  // The server's time, which the drafts in the rows are timed by. A card can be drawn again from an old answer,
  // so a device that says it is later than the answer is believed: an approval then at most reads as ended too early.
  const [clock, setClock] = useState(() => {
    const now = momentNow();
    const told = serverClock(initial?.issued_at, now);
    return told && { ...told, server: Math.max(told.server, now.wall) };
  });
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  const [unread, setUnread] = useState<Unread | undefined>();
  // The queue as it is now, set at once with every change: a poll and a write that answer between two renders each
  // build on the other's result, never on a queue a render has not drawn yet.
  const queueRef = useRef(state.queue);
  const show = useCallback((queue: Queue) => {
    queueRef.current = queue;
    setState({ phase: "ready", queue });
  }, []);
  const filterRef = useRef<QueueFilter>(state.queue?.filter ?? DEFAULT_FILTER);
  // Bumped by every read of a whole queue: a poll or page that started before it answers for a queue no longer shown.
  const generation = useRef(0);
  // The owner asked for a further page and has not got it yet.
  const paging = useRef(false);
  const onPollRef = useRef(onPoll);
  useEffect(() => {
    onPollRef.current = onPoll;
  });
  const apiRef = useRef(api);
  useEffect(() => {
    apiRef.current = api;
  });

  /**
   * Reads a whole queue; every state change happens in the answer, so an effect may call it. Read again, the same filter
   * is read as far as it is shown, and one page further where the owner had just asked for more: a refresh takes no
   * rows away and swallows no tap. Resolves false when it failed.
   */
  const fetchQueue = useCallback(
    (filter: QueueFilter): Promise<boolean> => {
      const asked = ++generation.current;
      filterRef.current = filter;
      const sent = momentNow();
      const wanted = () => {
        const held = queueRef.current;
        return held && sameFilter(held.filter, filter)
          ? held.items.length + (paging.current ? 1 : 0)
          : 0;
      };
      const run = async () => {
        const answer = await apiRef.current.list(filter);
        let queue = queueOf(answer, filter);
        let cut = false;
        while (
          asked === generation.current &&
          queue.rest &&
          queue.items.length < wanted()
        ) {
          const page = await apiRef.current
            .list(filter, queue.rest.cursor)
            .catch(() => undefined);
          cut = page === undefined;
          if (!page) break;
          queue = withPage(queue, page);
        }
        if (asked !== generation.current) return;
        paging.current = false;
        setBusy(false);
        setUnread(cut ? "more" : undefined);
        setClock(serverClock(answer.issued_at, sent));
        const first = queueRef.current === undefined;
        show(queue);
        if (!first && apiRef.current.poll) onPollRef.current?.("reread");
      };
      return run().then(
        () => true,
        (cause: unknown) => {
          if (asked !== generation.current) return true;
          paging.current = false;
          setBusy(false);
          const held = queueRef.current;
          if (!held) setState({ phase: "failed", cause });
          else {
            // The rows shown stay, and so does their filter; what could not be read is said over them.
            filterRef.current = held.filter;
            setUnread({ filter });
          }
          return false;
        },
      );
    },
    [show],
  );
  const read = useCallback(
    (filter: QueueFilter) => {
      setBusy(true);
      return fetchQueue(filter);
    },
    [fetchQueue],
  );

  // The first read, when no result opened the room.
  const [startRead] = useState(() => initial === undefined);
  useEffect(() => {
    if (startRead) void fetchQueue(DEFAULT_FILTER);
  }, [startRead, fetchQueue]);

  // A poll carries matters and drafts, not reviews: when it says a matter was checked since the reviews held, they are
  // read again, and only they change (the rows held, further pages too, stay).
  const readReviews = useCallback(() => {
    const asked = generation.current;
    apiRef.current.list(filterRef.current).then(
      (answer) => {
        const current = queueRef.current;
        if (asked !== generation.current || !current) return;
        show({ ...current, reviews: answer.reviews });
      },
      () => undefined,
    );
  }, [show]);

  const draftEnd = nextStateEnd(state.queue);
  useServerAlarm(clock, draftEnd, () => {
    const held = queueRef.current;
    if (!held || !draftEnd) return;
    show(withEnded(held, draftEnd));
    if (active) void fetchQueue(filterRef.current);
  });

  const poller = useRef<Poller | null>(null);
  const tick = useCallback(async (): Promise<"news" | "calm"> => {
    const poll = apiRef.current.poll;
    const held = queueRef.current;
    if (!poll || !held) return "calm";
    const asked = generation.current;
    let answer;
    try {
      answer = await poll(held.pollCursor);
    } catch (error) {
      setFailures((n) => n + 1);
      throw error;
    }
    setFailures(0);
    if (answer.resync) {
      onPollRef.current?.({ resync: true });
      // Waited for, so the next poll holds the new cursor: a read slower than the time between two polls would otherwise
      // be begun again by each of them and never end. A failed one makes the polls more seldom, as a failed poll does.
      if (asked === generation.current && !(await read(filterRef.current)))
        throw new Error("The queue could not be read again");
      return "news";
    }
    if (asked !== generation.current) return "calm";
    // Applied to the queue as it is now: a write may have changed it while the poll was out.
    const current = queueRef.current ?? held;
    const outcome = applyPoll(current, answer);
    if (outcome.resync) return "news";
    show(outcome.queue);
    onPollRef.current?.(outcome);
    if (checkedSince(outcome.queue.reviews, answer.items)) readReviews();
    return pollHadNews(answer) ? "news" : "calm";
  }, [read, readReviews, show]);

  const [shown, setShown] = useState(documentShown);
  useEffect(() => {
    const onVisibility = () => setShown(documentShown());
    const onFocus = () => poller.current?.kick();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const ready = state.phase === "ready";
  const live = active && shown && ready && api.poll !== undefined;
  // The poller lives while the room is live; a new one starts at the base pace.
  useEffect(() => {
    if (!live) return undefined;
    const running = createPoller({ tick });
    poller.current = running;
    running.start();
    return () => {
      running.stop();
      poller.current = null;
    };
  }, [live, tick]);

  const setFilter = useCallback(
    (filter: QueueFilter) => {
      poller.current?.touch();
      void read(filter);
    },
    [read],
  );
  const loadMore = useCallback(() => {
    const first = queueRef.current;
    if (!first?.rest || paging.current) return;
    const asked = generation.current;
    paging.current = true;
    setBusy(true);
    const run = async () => {
      let held = first;
      // A page read from the filter's start may hold only what is shown: the owner asked for more than that.
      while (held.rest && held.items.length <= first.items.length) {
        const page = await apiRef.current.list(held.filter, held.rest.cursor);
        const current = queueRef.current;
        // A read of the whole queue began meanwhile: it reads the further page too.
        if (asked !== generation.current || !current) return;
        held = withPage(current, page);
        show(held);
      }
      paging.current = false;
      setBusy(false);
      setUnread(undefined);
    };
    run().catch(() => {
      if (asked !== generation.current) return;
      paging.current = false;
      setBusy(false);
      setUnread("more");
    });
  }, [show]);
  const retry = useCallback(() => {
    if (unread === "more") loadMore();
    else if (unread) void read(unread.filter);
  }, [loadMore, read, unread]);
  const reload = useCallback(() => {
    setFailures(0);
    void read(filterRef.current);
  }, [read]);
  const applyRows = useCallback(
    (rows: readonly ItemRow[]) => {
      const current = queueRef.current;
      if (current) show(withRows(current, rows));
    },
    [show],
  );
  const kick = useCallback(() => poller.current?.kick(), []);
  const touch = useCallback(() => poller.current?.touch(), []);

  return {
    phase: state.phase,
    queue: state.queue,
    cause: state.cause,
    busy,
    paused: failures >= PAUSED_AFTER,
    unread: unread && (unread === "more" ? "more" : "list"),
    retry,
    setFilter,
    loadMore,
    reload,
    applyRows,
    kick,
    touch,
  };
}
