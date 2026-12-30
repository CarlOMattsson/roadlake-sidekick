import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { WorkView } from "./view/work-view";
import { WorkFullscreen } from "./fullscreen/work-fullscreen";
import { RoomMessageContext } from "../mcp-apps/ui/room-context";
import { HierarchySummary } from "./inline/inline-summary";
import { workEn, workSv } from "./shared/labels";
import { cardLabelsFor } from "./shared/card-labels";
import { workShellLabelsFor } from "./shell/work-shell-labels";
import {
  inlineSummaryLabelsEn,
  inlineSummaryLabelsSv,
} from "./inline/inline-summary-labels";
import { appLocale } from "../mcp-apps/app-locale";
import { toolResultCause } from "../mcp-apps/ui/states";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type { RoomProps, RoomTarget } from "../mcp-apps/room-types";
import { createWorkTransport } from "./transport/work-transport";
import { UnsortedView } from "./unsorted/unsorted-view";
import {
  rootFromToolResult,
  type WorkFrame,
  type WorkTransport,
} from "./transport/transport";
import { toolOffered } from "../mcp-apps/tool-support";
import type { ListRefresh } from "./inline/inline-refresh";
import { firstReadFor } from "./shared/first-read";
import type { WorkTab } from "./shell/work-shell";
import { ReviewWalkCard } from "./review/review-walk-card";
import { reviewWalkLabelsFor } from "./review/review-walk-labels";
import { createReviewTransport } from "./review/review-walk-transport";
import { triageLabelsFor } from "./triage/triage-labels";
import { TriageRoom } from "./triage/triage-room";
import type { TriageOverview } from "./triage/triage-transport";

/**
 * What the room holds. `seen*` say which result this state was derived from: a changed resultId,
 * initial or initialError is a new result, and the state is derived again from the previous one.
 */
type RoomState = {
  seenId?: number;
  seenInitial?: unknown;
  seenError?: boolean;
  /** Until the first tool result of this room; a room mounted hidden has none and reads for itself. */
  received: boolean;
  frame?: WorkFrame;
  /** The error result that opened an error frame, shaped as the bridge throws it: why the read failed. */
  cause?: Error;
  /** Set while Try again reads the first list again after an error result. */
  retrying: boolean;
  /** Counts the tool results that opened a frame; WorkFullscreen is keyed by it so its first tab is re-read. */
  resultNumber: number;
  /** Set while the host answers the fullscreen request; the inline Open shows it is busy, and a second press waits. */
  opening: boolean;
  /**
   * One card, one screen: inline, every root is a bounded summary. When the host offers no fullscreen,
   * Open expands the full view inline instead, so nothing is out of reach. A new result clears it.
   */
  expandedInline: boolean;
  /** The refresh control of an inline board or agenda card: where the owner's last read stands. A new result clears it. */
  listRefresh: Pick<ListRefresh, "phase" | "at">;
};

/** A frame that is a list the card can read again: the agenda or the board. */
type ListFrame = Extract<WorkFrame, { kind: "agenda" | "board" }>;

const LIST_TOOL = {
  agenda: "get_work_agenda",
  board: "get_work_board",
} as const;

/** Reads the list of a frame again, with the filters it was read with. */
function readListAgain(
  transport: WorkTransport,
  open: ListFrame,
): Promise<unknown> {
  return open.kind === "agenda"
    ? transport.getWorkAgenda(open.filters)
    : transport.getWorkBoard(open.filters);
}

/** The state with the page of the open list frame replaced by a newer read; its filters stay. */
function withPage(
  prev: RoomState,
  open: ListFrame,
  page: unknown,
  listRefresh = prev.listRefresh,
): RoomState {
  return { ...prev, frame: { ...open, page }, listRefresh } as RoomState;
}

const NO_RESULT: RoomState = {
  received: false,
  retrying: false,
  resultNumber: 0,
  opening: false,
  expandedInline: false,
  listRefresh: { phase: "idle" },
};

function resultChanged(state: RoomState, props: RoomProps): boolean {
  return (
    props.resultId !== state.seenId ||
    props.initial !== state.seenInitial ||
    props.initialError !== state.seenError
  );
}

/**
 * Every tool result that opens the room re-roots it; anything else is ignored. An error result
 * (isError) opens the error frame, not nothing.
 */
function applyResult(prev: RoomState, props: RoomProps): RoomState {
  const seen = {
    ...prev,
    seenId: props.resultId,
    seenInitial: props.initial,
    seenError: props.initialError,
    received: true,
  };
  const next = rootFromToolResult(props.initial, props.initialError === true);
  if (!next) return seen;
  return {
    ...seen,
    frame: next,
    cause: next.kind === "error" ? toolResultCause(props.initial) : undefined,
    retrying: false,
    expandedInline: false,
    listRefresh: { phase: "idle" },
    resultNumber: prev.resultNumber + 1,
  };
}

function startState(props: RoomProps): RoomState {
  return resultChanged(NO_RESULT, props)
    ? applyResult(NO_RESULT, props)
    : NO_RESULT;
}

/** The tab a named start view stands for; other names are ignored. */
function startTabOf(view: string | undefined): WorkTab | undefined {
  return view === "agenda" || view === "board" || view === "hierarchy"
    ? view
    : undefined;
}

/** The tabs the host can serve; absent, or a list that names none of ours, is all of them. */
function tabsOf(views: readonly string[] | undefined): WorkTab[] | undefined {
  if (!views) return undefined;
  const tabs = (["agenda", "board", "hierarchy"] as const).filter((tab) =>
    views.includes(tab),
  );
  return tabs.length > 0 ? tabs : undefined;
}

/**
 * The work room: the Work app as one component. Fullscreen opens the tab shell for the three list and
 * board kinds; other kinds keep their view. Inline, every root is a bounded summary with Open. Mounted
 * without a result (hidden), fullscreen starts the tab shell, which reads its first tab itself.
 */
export function WorkRoom(props: RoomProps) {
  const [state, setState] = useState(() => startState(props));
  if (resultChanged(state, props)) {
    setState(applyResult(state, props));
  }
  const { call, supportsTool, supportsCall, offline } = props.transport;
  const transport = useMemo(
    () => createWorkTransport(call, { supportsTool, supportsCall }, offline),
    [call, supportsTool, supportsCall, offline],
  );
  const reviewTransport = useMemo(
    () => createReviewTransport(transport, call),
    [transport, call],
  );
  const locale = appLocale();
  // Work's row to a task review: only where the host can answer for a run and show the view.
  const { availableViews } = props;
  const triage = useMemo(
    () =>
      toolOffered({ supportsTool }, "get_triage_run") &&
      (availableViews === undefined || availableViews.includes("triage"))
        ? {
            read: () => call<TriageOverview>("get_triage_run", {}),
            labels: triageLabelsFor(locale),
          }
        : undefined,
    [call, supportsTool, availableViews, locale],
  );
  const labels = locale.startsWith("sv") ? workSv : workEn;
  const cardLabels = cardLabelsFor(locale);
  const inlineLabels = locale.startsWith("sv")
    ? inlineSummaryLabelsSv
    : inlineSummaryLabelsEn;
  const fullscreen = props.mode === "full";
  const { frame } = state;
  const { onNavigate } = props;
  // In the full view of a host that routes, Tasks and Projects open as steps on the shell's stack.
  const onRoute = fullscreen ? onNavigate : undefined;
  // A Journal entry under a Contact opens in the journal room. Without a host that routes, or with the room off, none is offered.
  const onOpenJournalEntry =
    onNavigate && roomEnabled("journal")
      ? (entry: { id: string; title: string }) =>
          onNavigate({ room: "journal", view: "entry", id: entry.id })
      : undefined;

  // An inline card that is mounted again after a write in the full view (refreshKey above 0) has no id to
  // read it by: the agenda and the board read themselves again with the filters the result carried.
  const inlineRefresh = !fullscreen && (props.refreshKey ?? 0) > 0;
  const openFrame = useEffectEvent(() => state.frame);
  useEffect(() => {
    const open = openFrame();
    if (!inlineRefresh || (open?.kind !== "agenda" && open?.kind !== "board"))
      return undefined;
    let live = true;
    readListAgain(transport, open)
      .then((page) => {
        if (!live) return;
        setState((prev) =>
          prev.frame === open ? withPage(prev, open, page) : prev,
        );
      })
      .catch(() => {
        // The card keeps what it shows; the next read corrects it.
      });
    return () => {
      live = false;
    };
  }, [inlineRefresh, transport]);

  // The newest refresh from an inline card's corner; an older answer never frees the control of a newer read.
  const refreshTicket = useRef(0);
  /**
   * The owner's refresh of an inline board or agenda card: reads the list again with its filters and replaces its page.
   * A failed read keeps what the card shows and leaves the control as the retry. An answer for a frame the room has
   * left since (a new result arrived) is dropped.
   */
  function refreshList() {
    const open = state.frame;
    if (state.listRefresh.phase === "busy") return;
    if (open?.kind !== "agenda" && open?.kind !== "board") return;
    const ticket = ++refreshTicket.current;
    setState((prev) => ({
      ...prev,
      listRefresh: { ...prev.listRefresh, phase: "busy" },
    }));
    const settle = (next: (prev: RoomState) => RoomState) =>
      setState((prev) => {
        if (prev.frame === open) return next(prev);
        return ticket === refreshTicket.current &&
          prev.listRefresh.phase === "busy"
          ? { ...prev, listRefresh: { ...prev.listRefresh, phase: "idle" } }
          : prev;
      });
    readListAgain(transport, open)
      .then((page) => {
        const at = Date.now();
        settle((prev) => withPage(prev, open, page, { phase: "idle", at }));
      })
      .catch(() =>
        settle((prev) => ({
          ...prev,
          listRefresh: { ...prev.listRefresh, phase: "failed" },
        })),
      );
  }

  function expandInline(target?: RoomTarget) {
    setState((prev) => ({ ...prev, expandedInline: true }));
    // The shell then draws the full view, with the room strip, at the target when there is one.
    props.onModeGranted?.("full", target);
  }
  /** Asks the host for fullscreen; the host may refuse, and the card then stays inline. */
  function requestFullscreen(target?: RoomTarget) {
    if (state.opening) return;
    setState((prev) => ({ ...prev, opening: true }));
    props.transport
      .requestDisplayMode("fullscreen")
      .then((mode) => {
        if (mode === "fullscreen" && target)
          props.onModeGranted?.("full", target);
      })
      .catch(() => undefined)
      .finally(() => setState((prev) => ({ ...prev, opening: false })));
  }

  /**
   * Try again after an error result, which carries no data: what can be read again is the Task or Project the host
   * named, else the first list of the card's view (the Projects or the agenda, as the fullscreen shell reads its first
   * tab), and the heading says so. A failure keeps the error card with what the new failure says.
   */
  const firstRead = firstReadFor(props.view, props.toolArgs);
  function retryFirstList() {
    if (state.retrying) return;
    setState((prev) => ({ ...prev, retrying: true }));
    firstRead
      .read(transport)
      .then((next) =>
        setState((prev) =>
          prev.frame?.kind === "error"
            ? {
                ...prev,
                frame: next,
                cause: undefined,
                retrying: false,
                resultNumber: prev.resultNumber + 1,
              }
            : { ...prev, retrying: false },
        ),
      )
      .catch((cause: unknown) =>
        setState((prev) => ({
          ...prev,
          cause: cause instanceof Error ? cause : prev.cause,
          retrying: false,
        })),
      );
  }

  // The corner button of an inline board or agenda card, only where the host lets the app call the tool that reads it.
  const listRefresh: ListRefresh | undefined =
    !fullscreen &&
    props.toolCalls !== false &&
    (frame?.kind === "agenda" || frame?.kind === "board") &&
    toolOffered(props.transport, LIST_TOOL[frame.kind])
      ? { ...state.listRefresh, onRefresh: refreshList }
      : undefined;

  // The "To sort" page is a step on the shell's stack (no Back of its own); it holds no result.
  if (fullscreen && onRoute && props.view === "unsorted") {
    return (
      <section className="sidekick-work work-unsorted-page">
        <h2 className="work-unsorted-heading">{labels.unsortedHeading}</h2>
        <UnsortedView transport={transport} labels={labels} />
      </section>
    );
  }

  // A triage run: a step on the shell's stack in full, a card of its own in the conversation.
  if (props.view === "triage")
    return (
      <TriageRoom
        room={props}
        work={transport}
        workLabels={labels}
        onOpen={() =>
          props.fullscreenAvailable === true
            ? requestFullscreen()
            : expandInline()
        }
      />
    );

  // The review queue is one card in every mode: it walks the queue itself, a Task at a time. An error result of the
  // queue opens the same card on its error, and Försök igen reads the queue.
  if (
    frame?.kind === "review" ||
    (frame?.kind === "error" && props.view === "review")
  ) {
    return (
      <section className="sidekick-work" aria-label={labels.title}>
        <ReviewWalkCard
          key={state.resultNumber}
          initial={frame.kind === "review" ? frame.page : undefined}
          cause={frame.kind === "error" ? (state.cause ?? true) : undefined}
          transport={reviewTransport}
          labels={reviewWalkLabelsFor(locale)}
          onModelContext={(text) =>
            void props.transport.updateModelContext(text)
          }
        />
      </section>
    );
  }

  // Fullscreen opens the tab shell for the three list and board kinds; other kinds keep their view.
  const fullscreenTab =
    fullscreen &&
    (!state.received ||
      frame?.kind === "agenda" ||
      frame?.kind === "board" ||
      frame?.kind === "hierarchy" ||
      // An error result keeps the tab row: the start tab shows the read error under it.
      frame?.kind === "error");
  if (fullscreenTab) {
    return (
      <RoomMessageContext.Provider value={props.sendMessage}>
        <WorkFullscreen
          key={state.resultNumber}
          transport={transport}
          initial={frame}
          failure={frame?.kind === "error" ? { cause: state.cause } : undefined}
          startTab={startTabOf(props.view)}
          tabs={tabsOf(props.availableViews)}
          labels={labels}
          shellLabels={workShellLabelsFor(locale)}
          cardLabels={cardLabels}
          inlineLabels={inlineLabels}
          locale={locale}
          onOpenJournalEntry={onOpenJournalEntry}
          onRoute={onRoute}
          supportsTool={props.transport.supportsTool}
          triage={triage}
          hostSettings={props.hostSettings}
          refreshKey={props.refreshKey}
          active={props.active ?? true}
        />
      </RoomMessageContext.Provider>
    );
  }

  // "Open" on a work_changes card, a hierarchy summary or a root frame of WorkView: fullscreen when the
  // host offers it, else the full view expands inline (one card, one screen until the owner asks).
  const openAt = (target?: RoomTarget) =>
    props.fullscreenAvailable === true
      ? requestFullscreen(target)
      : expandInline(target);
  const openAction =
    fullscreen || state.expandedInline ? undefined : () => openAt();
  if (frame?.kind === "hierarchy" && openAction) {
    // Inline: the hierarchy is only summarised here, Open asks for fullscreen or expands it. Expanded, the work view
    // below shows the Projects list, and a Project or Process opens on its stack.
    return (
      <RoomMessageContext.Provider value={props.sendMessage}>
        <section className="sidekick-work" aria-label={labels.title}>
          <HierarchySummary
            frame={frame}
            labels={inlineLabels}
            onOpen={openAction}
          />
        </section>
      </RoomMessageContext.Provider>
    );
  }
  return (
    <RoomMessageContext.Provider value={props.sendMessage}>
      <WorkView
        transport={transport}
        initial={frame}
        failure={
          frame?.kind === "error"
            ? {
                cause: state.cause,
                subject: firstRead.subject,
                onRetry: retryFirstList,
                retrying: state.retrying,
              }
            : undefined
        }
        labels={labels}
        cardLabels={cardLabels}
        inlineLabels={inlineLabels}
        fullscreen={openAction}
        openRecord={openAction && openAt}
        opening={state.opening}
        onModelContext={(summary) =>
          void props.transport.updateModelContext(summary)
        }
        shortcuts={fullscreen}
        onOpenJournalEntry={onOpenJournalEntry}
        onRoute={onRoute}
        onLeave={onRoute && props.onBack}
        openedFrom={props.from}
        supportsTool={props.transport.supportsTool}
        refreshKey={props.refreshKey}
        listRefresh={listRefresh}
        // Fullscreen has no card: the room strip says where the user is, and the page itself is the frame.
        chrome={!fullscreen}
      />
    </RoomMessageContext.Provider>
  );
}
