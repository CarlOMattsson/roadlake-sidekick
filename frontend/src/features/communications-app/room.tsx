/**
 * The Communications room (issue #61, phase 1; see docs/reference/mcp/communications.md). It holds
 * what waits on the owner in other services as the owner or Claude noted it: a queue of matters, the open matter, and
 * its reply draft, with the source it lives in and what Claude checked there. It reads nothing from those services and
 * sends nothing. Every read and write goes through
 * `props.transport` (the host's tools/call); the room has no credential and no URL.
 *
 * Inline it is a compact card. In the full view the layout follows the room's width: one column on a phone (queue,
 * matter, draft as layers), two panes from 600 px (queue | matter with its draft), three from 1000 px (queue | matter |
 * draft). While shown it polls poll_communications, so what Claude changes appears without a new turn.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { focusedMatter, matterTargetOf } from "../mcp-apps/matter-target";
import type { RoomProps, RoomTarget } from "../mcp-apps/room-types";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { AppFrame } from "../mcp-apps/ui/layout";
import { focusRecord } from "../mcp-apps/ui/reveal";
import { useReceipt } from "../mcp-apps/ui/receipt";
import { useRoomShortcuts } from "../mcp-apps/ui/shortcut-registry";
import { ErrorNotice } from "../mcp-apps/ui/states";
import { InlineCard } from "./inline-card";
import { communicationsLabels } from "./labels";
import { modelContextLine } from "./model-context";
import {
  OpenMatter,
  type Layout,
  type OpenFacts,
  type PollListener,
} from "./open-matter";
import { QueueFoot, QueueHead } from "./queue-head";
import { QueuePane, shownRows } from "./queue-pane";
import { opensReply, shownOrder } from "./queue-state";
import {
  createCommunicationsTransport,
  type ItemChangeRow,
  type QueueRead,
} from "./transport";
import { useLiveQueue } from "./use-live-queue";
import { useNewTitle } from "./use-new-title";
import { useNextReturn, useQueueActions } from "./use-queue-actions";
import { useReviewOffer } from "./use-review-offer";
import { useRoomTools } from "./use-room-tools";
import { usePaneStart } from "./use-pane-start";
import { useQueueFolds } from "./use-queue-folds";
import { useRoomWidth } from "./use-room-width";

import "../mcp-apps/ui/tokens.css";
import "../mcp-apps/ui/family.css";
import "./communications.css";

/** A queue as this version reads it. A card the host kept from before the sources names no reviews: it is read again. */
function isQueueRead(value: unknown): value is QueueRead {
  const data = value as Partial<QueueRead> | null | undefined;
  return (
    typeof data?.poll_cursor === "string" &&
    Array.isArray(data.items) &&
    Array.isArray(data.reviews) &&
    typeof data.counts === "object"
  );
}

/** A new tool result starts the room again: the queue, the open matter and the choice are of that result. */
export function CommunicationsRoom(props: RoomProps) {
  return <Room key={props.resultId ?? 0} {...props} />;
}

function Room(props: RoomProps) {
  const locale = appLocale();
  const labels = communicationsLabels(locale);
  const full = props.mode === "full";
  const active = props.active !== false;
  const api = useMemo(
    () =>
      createCommunicationsTransport(
        props.transport.call,
        props.transport.supportsTool,
        props.transport.holdsDecision,
      ),
    [
      props.transport.call,
      props.transport.supportsTool,
      props.transport.holdsDecision,
    ],
  );
  const review = useReviewOffer(api, labels, full && active);
  const [errorShown, setErrorShown] = useState(props.initialError === true);
  const initial = isQueueRead(props.initial) ? props.initial : undefined;
  const listener = useRef<PollListener | undefined>(undefined);
  const listen = useCallback((next: PollListener | undefined) => {
    listener.current = next;
  }, []);
  const live = useLiveQueue({
    api,
    initial: errorShown ? undefined : initial,
    // An inline card shows what it was given; only the full view refreshes itself (one room, not every card).
    active: active && full && !errorShown,
    onPoll: (outcome) => listener.current?.(outcome),
  });

  // Another room's write (a restore from the trash, say) reads the queue again in place.
  const seenRefresh = useRef(props.refreshKey);
  useEffect(() => {
    if (props.refreshKey === seenRefresh.current) return;
    seenRefresh.current = props.refreshKey;
    live.reload();
  }, [props.refreshKey, live]);

  const [openId, setOpenId] = useState<string | undefined>(() =>
    focusedMatter(props.initial),
  );
  // The layer itself was opened on this matter: a link in another room, a card. Back leads there, not to the queue, for
  // as long as the owner has not gone on to the queue or another matter.
  const [entry, setEntry] = useState(openId);
  const entered =
    openId !== undefined && entry === openId && props.onBack !== undefined;
  const backStep = useRef<(() => void) | undefined>(undefined);
  const onStep = useCallback((step: (() => void) | undefined) => {
    backStep.current = step;
  }, []);
  // An App Tool asked for this matter's draft in view: how many times, so another ask shows it again.
  const [draftAsk, setDraftAsk] = useState<
    { id: string; n: number } | undefined
  >(() => {
    const row = initial?.items.find((one) => one.id === openId);
    return row && opensReply(row) ? { id: row.id, n: 1 } : undefined;
  });
  const newTitle = useNewTitle();
  // A title still held opens its field again, in a room that starts over too.
  const [creating, setCreating] = useState(newTitle[0] !== "");
  // The words the list is searched for; undefined while the search is closed. It stands while a matter is open.
  const [search, setSearch] = useState<string>();
  const [facts, setFacts] = useState<OpenFacts | undefined>();
  const createKey = useRef<PendingKey | undefined>(undefined);
  const { ref, root, layout } = useRoomWidth();
  const panes = usePaneStart(openId, layout);
  const folds = useQueueFolds();
  const queue = live.queue;
  const stateTab = queue?.filter.states[0] ?? "open";
  // A receipt belongs to its tab: another tab ends it, and a row it held settles.
  const receipt = useReceipt(stateTab);
  const actions = useQueueActions({ api, live, labels, receipt });
  const selected = actions.chosen;
  const nextReturn = useNextReturn(
    api,
    full &&
      active &&
      stateTab === "open" &&
      queue !== undefined &&
      queue.items.length === 0,
    queue?.counts.deferred ?? 0,
  );

  // The model-context line: ids and versions only, on a change of what is open or chosen.
  const filterKey = JSON.stringify(queue?.filter ?? null);
  const selectedKey = [...selected].join(",");
  const transport = props.transport;
  useEffect(() => {
    if (!full || !queue) return;
    void transport.updateModelContext(
      modelContextLine({
        filter: queue.filter,
        open: facts,
        selected: selectedKey ? selectedKey.split(",") : [],
      }),
    );
    // Sent on a change of the filter, the open matter, its versions or the choice; not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full, filterKey, facts, selectedKey, transport]);

  // App Tools (SIDEKICK_MCP_APP_TOOLS, the bridge decides): a read of what is open, and four that move the view. They
  // get what the room shows and the same state changes the owner's taps make, and no transport.
  useRoomTools(
    props.transport.registerTool,
    full && active,
    queue
      ? {
          view: {
            filter: queue.filter,
            open: facts,
            selected: selectedKey ? selectedKey.split(",") : [],
          },
          openId,
          shown: shownOrder(
            shownRows(queue.items, actions.held, stateTab),
            stateTab,
          ).map((row) => ({
            id: row.id,
            hasDraft: row.draft !== null && row.draft.state !== "cancelled",
          })),
          open: (id, focus) => {
            live.touch();
            if (id !== openId) setEntry(undefined);
            setOpenId(id);
            setDraftAsk((prev) =>
              focus === "draft" ? { id, n: (prev?.n ?? 0) + 1 } : undefined,
            );
          },
          select: actions.select,
          showState: (state) =>
            live.setFilter({ ...queue.filter, states: [state] }),
        }
      : undefined,
  );

  const onFacts = useCallback((next: OpenFacts | undefined) => {
    setFacts((prev) =>
      prev?.id === next?.id &&
      prev?.version === next?.version &&
      prev?.draft?.version === next?.draft?.version &&
      prev?.draft?.digest === next?.draft?.digest
        ? prev
        : next,
    );
  }, []);

  function openItem(id: string) {
    live.touch();
    // A matter that is about its reply opens on the reply, where the way on is.
    const row = queue?.items.find((one) => one.id === id);
    setDraftAsk(row && opensReply(row) ? { id, n: 1 } : undefined);
    setEntry(undefined);
    setOpenId(id);
  }

  /** Back to the queue: the focus goes to the row of the matter that was open (ui/reveal.ts). */
  function closeItem() {
    if (openId) focusRecord(openId);
    setDraftAsk(undefined);
    setEntry(undefined);
    setOpenId(undefined);
  }

  async function create(title: string): Promise<boolean> {
    const row: ItemChangeRow = { changes: { title } };
    createKey.current = keyFor(createKey.current, title);
    try {
      const saved = await api.saveItems([row], createKey.current.key);
      createKey.current = undefined;
      const rows = saved.items.map((one) => one.item);
      live.applyRows(rows);
      live.kick();
      return true;
    } catch {
      return false;
    }
  }

  // Keys of the full view (desktop spec): j k move between rows, x chooses the row in focus (and starts choosing
  // several), e goes to the draft, Esc goes back on a phone or ends the choice.
  const rowInFocus = () =>
    (document.activeElement as HTMLElement | null)
      ?.closest<HTMLElement>("li[data-item]")
      ?.getAttribute("data-item") ?? undefined;
  const step = (by: number) => {
    const buttons = Array.from(
      root?.querySelectorAll<HTMLButtonElement>(".comm-list [data-sk-open]") ??
        [],
    );
    const at = buttons.findIndex((button) => button === document.activeElement);
    buttons[
      at === -1 ? 0 : Math.max(0, Math.min(buttons.length - 1, at + by))
    ]?.focus();
  };
  useRoomShortcuts(
    {
      j: () => step(1),
      k: () => step(-1),
      x: () => {
        const id = rowInFocus();
        if (!id) return;
        actions.choose(id, !selected.has(id));
        if (actions.choosing) return;
        actions.startChoosing();
        // The row is drawn again as a box: the focus goes onto its box, not onto nothing.
        requestAnimationFrame(() =>
          root
            ?.querySelector<HTMLElement>(
              `li[data-item="${CSS.escape(id)}"] [data-sk-open]`,
            )
            ?.focus(),
        );
      },
      e: () =>
        root?.querySelector<HTMLTextAreaElement>("[data-draft-body]")?.focus(),
      Escape: () => {
        // The step the Back row takes: inside the room, or out of it.
        if (layout === "one" && openId)
          (backStep.current ?? props.onBack ?? closeItem)();
        else if (actions.choosing) actions.endChoosing();
        else setSearch(undefined);
      },
    },
    {
      id: "communications",
      title: labels.title,
      labels: {
        j: labels.keyNext,
        k: labels.keyPrevious,
        x: labels.keyChoose,
        e: labels.keyDraft,
        Escape: labels.keyBack,
      },
    },
    { enabled: full && active },
  );

  if (errorShown && !queue)
    return (
      <section className="sidekick-communications" aria-label={labels.title}>
        <AppFrame mode={full ? "full" : "inline"}>
          <ErrorNotice
            locale={locale}
            subject="communications"
            onRetry={() => {
              setErrorShown(false);
              live.reload();
            }}
          />
        </AppFrame>
      </section>
    );

  if (!full) {
    const canOpen =
      props.fullscreenAvailable === true || props.onModeGranted !== undefined;
    const openFull = (itemId?: string) => {
      // A matter is another place than the queue the card stands for, so the queue lies under it.
      const target: RoomTarget = itemId
        ? matterTargetOf(itemId, { data: initial ?? {} })
        : {
            room: "communications",
            ...(queue
              ? { data: { ...(initial ?? {}), focus_item_id: undefined } }
              : {}),
          };
      if (props.fullscreenAvailable === true)
        props.transport
          .requestDisplayMode("fullscreen")
          .then((mode) => {
            if (mode === "fullscreen") props.onModeGranted?.("full", target);
          })
          .catch(() => undefined);
      else props.onModeGranted?.("full", target);
    };
    return (
      <section className="sidekick-communications" aria-label={labels.title}>
        <AppFrame mode="inline">
          <InlineCard
            labels={labels}
            queue={queue}
            onOpen={canOpen ? openFull : undefined}
          />
        </AppFrame>
      </section>
    );
  }

  const one = layout === "one";
  const showQueue = !one || openId === undefined;
  return (
    <section
      className="sidekick-communications"
      aria-label={labels.title}
      data-layout={layout}
      ref={ref}
    >
      <AppFrame mode="full">
        {showQueue ? (
          <QueueHead
            labels={labels}
            locale={locale}
            live={live}
            actions={actions}
            creating={creating}
            onCreate={() => setCreating(true)}
            searching={search !== undefined}
            onSearch={(open) => setSearch(open ? (search ?? "") : undefined)}
            hostSettings={props.hostSettings}
            onNavigate={props.onNavigate}
          />
        ) : null}
        <div className="comm-panes" ref={panes}>
          {showQueue ? (
            <div className="comm-pane comm-pane--queue" data-pane="queue">
              <QueuePane
                labels={labels}
                locale={locale}
                live={live}
                search={
                  search === undefined
                    ? undefined
                    : { query: search, onQuery: setSearch }
                }
                actions={{
                  openId,
                  narrow: one,
                  choosing: actions.choosing,
                  chosen: actions.chosen,
                  held: actions.held,
                  ringBusy: actions.ringBusy,
                  onOpen: openItem,
                  onChoose: actions.choose,
                  onRing: actions.ring,
                }}
                creating={creating}
                newTitle={newTitle}
                onCloseCreate={() => {
                  newTitle[1]("");
                  setCreating(false);
                }}
                onCreate={create}
                ringFailed={actions.ringFailed}
                nextReturn={nextReturn}
                folds={folds}
                sendMessage={props.sendMessage}
                review={review}
              />
            </div>
          ) : null}
          {openId ? (
            <OpenMatter
              key={openId}
              api={api}
              id={openId}
              labels={labels}
              locale={locale}
              layout={layout}
              onRows={live.applyRows}
              onWritten={live.kick}
              onClose={closeItem}
              entered={entered}
              onStep={onStep}
              onNavigate={props.onNavigate}
              onOpenLink={props.transport.openLink}
              sendMessage={props.sendMessage}
              listen={listen}
              onFacts={onFacts}
              refreshKey={props.refreshKey}
              showDraft={draftAsk?.id === openId ? draftAsk?.n : 0}
            />
          ) : !one ? (
            <div
              className="comm-pane comm-pane--item comm-pane--empty"
              data-pane="item"
            >
              <p className="comm-hint">{labels.pickItem}</p>
            </div>
          ) : null}
        </div>
        <QueueFoot
          labels={labels}
          live={live}
          actions={actions}
          receipt={receipt}
        />
      </AppFrame>
    </section>
  );
}

export type { Layout };
