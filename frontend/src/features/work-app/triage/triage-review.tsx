import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useOpenViewPart } from "../../mcp-apps/open-view";
import type { RoomProps } from "../../mcp-apps/room-types";
import { BackMenu } from "../../mcp-apps/ui/back-menu";
import { MessageBox } from "../../mcp-apps/ui/message-box";
import { Progress } from "../../mcp-apps/ui/progress";
import { ReceiptBar, useReceipt } from "../../mcp-apps/ui/receipt";
import { ShortcutHelpOpenerContext } from "../../mcp-apps/ui/shortcut-registry";
import { finePointer, layerIsOpen } from "../../mcp-apps/ui/shortcuts";
import { ErrorNotice, Skeleton } from "../../mcp-apps/ui/states";
import { useOnePress } from "../../mcp-apps/ui/use-one-press";
import { useSettled } from "../../mcp-apps/ui/use-settled";
import { useWidthLayout } from "../../mcp-apps/ui/use-width-layout";
import { useAppTools } from "../../mcp-apps/use-app-tools";
import type { WorkLabels } from "../shared/labels";
import type { WorkTransport } from "../transport/transport";
import { ROW_SETTLE_MS, triageActions } from "./triage-actions";
import { Chapters, type TriageLayout } from "./triage-chapters";
import { Decide } from "./triage-decide";
import {
  AllDecided,
  Ended,
  FinishAsk,
  Investigating,
  NoRun,
} from "./triage-ends";
import { inGroup } from "./triage-group";
import { GroupHead, GroupPanel, GroupUndoNote } from "./triage-group-panel";
import type { TriageLabels } from "./triage-labels";
import { choicesOut, decidable, decidedIn, isOver } from "./triage-model";
import { Reasoning, RowBlocked, RowNotice, YourTask } from "./triage-open-row";
import { TriageRowItem } from "./triage-row";
import {
  currentRow,
  heldPage,
  overviewOf,
  standsOn,
  type Made,
} from "./triage-state";
import type {
  FinishTo,
  TriageOverview,
  TriageRow,
  TriageTransport,
} from "./triage-transport";
import { triageViewTools } from "./triage-view-tools";
import { useLostBand } from "./use-lost-band";
import { outcomeWord, useTriage } from "./use-triage";
import { useTriageKeys } from "./use-triage-keys";
import { useTriageLive } from "./use-triage-live";
import "./triage.css";

/** From this many rem of its own width the review has its chapters beside the rows, so large text gets one column. */
const WIDE_REM = 40;

function layoutFor(width: number): TriageLayout {
  const rem =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return width / rem >= WIDE_REM ? "wide" : "narrow";
}

/**
 * The review of a triage run in full: Claude has gone through many Tasks and proposed what to do with each, and the
 * owner decides row by row, with the reason in view. It talks to its transport alone and knows nothing of the host, so the same
 * view can stand in a side panel, a full window and a page of its own; its layout follows the width it is given.
 */
export function TriageReview({
  room,
  api,
  initial,
  failure,
  labels: t,
  work,
  workLabels,
}: {
  room: RoomProps;
  api: TriageTransport;
  initial?: TriageOverview;
  failure?: unknown;
  labels: TriageLabels;
  work: WorkTransport;
  workLabels: WorkLabels;
}) {
  const { transport, sendMessage, onNavigate } = room;
  const active = room.active ?? true;
  const { ref, root, layout } = useWidthLayout<TriageLayout>(
    layoutFor,
    "narrow",
  );
  useOnePress(root);
  const list = useRef<HTMLUListElement>(null);
  const receipt = useReceipt();
  const undoLater = useRef<(made: Made) => void>(() => undefined);
  const onSaved = useCallback(
    (rows: readonly TriageRow[], made: Made) => {
      const [row] = rows;
      if (!row) return;
      receipt.show({
        message: made.group
          ? t.groupSaved(made.group.length)
          : t.saved(outcomeWord(row, t), made.title),
        undo: { label: t.undo, onUndo: () => undoLater.current(made) },
      });
    },
    [receipt, t],
  );
  // What the view itself holds of the run shown: a receipt with Undo, a question, or the decisions unfolded.
  const holds = useRef(false);
  const triage = useTriage({
    api,
    initial,
    failure,
    runId: room.toolArgs?.id,
    labels: t,
    onSaved,
    occupied: useCallback(() => holds.current, []),
  });
  useEffect(() => {
    undoLater.current = (made) => void triage.undo(made);
  });
  useTriageLive(api, triage, active);

  const { state } = triage;
  const lostBand = useLostBand(root, state.lost !== undefined);
  const overview = overviewOf(state);
  const run = overview?.run ?? undefined;
  const ended = run !== undefined && isOver(run);
  const [unfolded, setUnfolded] = useState(false);
  const [asking, setAsking] = useState<"closed" | "cancelled">();
  useEffect(() => {
    holds.current =
      receipt.current !== null || asking !== undefined || (ended && unfolded);
  });
  // Another run begins as any other: nothing of the last one stays, and a focus that went with it goes to the head.
  const head = useRef<HTMLHeadingElement>(null);
  const shownRun = useRef(run?.id);
  const clearReceipt = receipt.clear;
  useEffect(() => {
    const before = shownRun.current;
    shownRun.current = run?.id;
    if (before === undefined || before === run?.id) return;
    setUnfolded(false);
    setAsking(undefined);
    clearReceipt();
    if (document.activeElement === document.body)
      head.current?.focus({ preventScroll: true });
  }, [run?.id, clearReceipt]);
  const showsRows =
    run !== undefined &&
    !run.text_erased &&
    overview !== undefined &&
    overview.chapters.length > 0 &&
    (run.state === "ready" || (ended && unfolded));

  // Another room wrote, or Claude opened the same run again: read in place.
  const { refreshKey, resultId } = room;
  const { refresh, readFailed, openRun, showRun } = triage;
  const seen = useRef({ refreshKey, resultId });
  useEffect(() => {
    if (
      seen.current.refreshKey === refreshKey &&
      seen.current.resultId === resultId
    )
      return;
    const opened = seen.current.resultId !== resultId;
    seen.current = { refreshKey, resultId };
    // Claude opened another run than the one shown here.
    if (opened && initial?.run && initial.run.id !== shownRun.current)
      openRun(initial);
    refresh().catch(readFailed);
  }, [refreshKey, resultId, initial, openRun, refresh, readFailed]);

  const { openLink } = transport;
  const openSource = useMemo(
    () => (url: string) => {
      if (openLink) void openLink(url);
      // Without a host to ask, the page opens it as its own links do.
      else window.open(url, "_blank", "noopener,noreferrer");
    },
    [openLink],
  );
  const still = useSettled(standsOn(state));
  const actions = triageActions(triage, t, openSource, still);
  const decides = api.decides && run?.state === "ready";
  const undoable = api.decides && run !== undefined && !run.text_erased;
  const standing = currentRow(state);
  // Not while a group is looked at: its rows stand in the place of the one stood on.
  useOpenViewPart(
    "review",
    active && showsRows && !state.group ? standing?.task.id : undefined,
  );
  useTriageKeys({
    actions,
    list,
    labels: t,
    enabled: active && showsRows,
    decides,
    choosing: standing !== undefined && choicesOut(state, standing),
    opened: state.openId !== undefined,
  });
  useAppTools(
    transport.registerTool,
    active,
    {
      state,
      busy: () =>
        state.busy !== undefined ||
        state.changing !== undefined ||
        state.group !== undefined ||
        asking !== undefined ||
        layerIsOpen(),
      // As the owner's own move: the row comes into view with the focus, and a press on it waits as on any new row.
      open: (itemId) => triage.stand(itemId, true, true),
      go: (key) => triage.go(key, true),
    },
    triageViewTools,
  );

  /** From the chapter: the receipt, which offers the same, goes. */
  function undoGroup(made: Made, skipChanged = false) {
    receipt.clear();
    void triage.undo(made, skipChanged);
  }
  function finish(to: FinishTo) {
    setAsking(undefined);
    void triage.finish(to);
  }
  function close() {
    // The button comes up under the press that decided the last row.
    if (!still(ROW_SETTLE_MS)) return;
    if (run && run.proposed > 0) setAsking("closed");
    else finish("closed");
  }

  const help = useContext(ShortcutHelpOpenerContext);
  const items = [
    ...(help && finePointer() && showsRows
      ? [{ label: help.label, onChoose: help.open }]
      : []),
    ...(api.decides && run?.state === "ready"
      ? [{ label: t.close, onChoose: close }]
      : []),
    ...(api.decides && run && !ended
      ? [
          {
            label: t.cancelRun,
            danger: true,
            onChoose: () => setAsking("cancelled"),
          },
        ]
      : []),
  ];
  const chat = sendMessage && {
    onSend: (text: string) => void sendMessage(text),
  };

  const renderRow = (row: TriageRow) => {
    const id = row.item_id;
    const saving = state.busy?.itemId === id ? state.busy.what : null;
    const newer = heldPage(state)?.newer[id] !== undefined;
    const note = state.notice?.itemId === id ? state.notice.text : undefined;
    return (
      <TriageRowItem
        key={id}
        row={row}
        state={state}
        actions={actions}
        labels={t}
        quick={layout === "wide" && decides && !newer}
        undoable={undoable}
        onStand={(open) => triage.stand(id, open)}
      >
        <RowNotice
          newer={newer}
          text={note}
          labels={t}
          onShowNewer={() => triage.showNewer(id)}
        />
        {inGroup(row) && undoable ? (
          <p className="triage-quiet">
            {row.outcome?.decision_undone ? t.leftInGroup : t.inGroupHint}
          </p>
        ) : null}
        {row.state === "proposed" ? (
          <RowBlocked row={row} labels={t} onAsk={sendMessage} />
        ) : null}
        <div className="triage-open__columns">
          <div className="triage-open__main">
            {row.proposal ? (
              <Reasoning
                row={row}
                proposal={row.proposal}
                labels={t}
                onOpenLink={openLink}
              />
            ) : (
              <p className="triage-quiet">{t.noProposal}</p>
            )}
            {decides && decidable(row) && !newer ? (
              <Decide
                row={row}
                actions={actions}
                labels={t}
                saving={saving}
                changing={state.changing}
                onChange={triage.change}
                work={work}
                workLabels={workLabels}
                searchTasks={api.searchTasks}
              />
            ) : null}
          </div>
          <YourTask
            row={row}
            detail={state.details[id]}
            labels={t}
            onRetry={() => triage.readDetail(id)}
            onOpenTask={
              onNavigate &&
              (() =>
                onNavigate({
                  room: "work",
                  view: "task",
                  id: row.task.id,
                  label: row.task.title ?? undefined,
                }))
            }
          />
        </div>
      </TriageRowItem>
    );
  };

  return (
    <section
      ref={ref}
      className="sidekick-work triage"
      data-layout={layout}
      aria-label={t.title}
    >
      {items.length > 0 ? <BackMenu label={t.title} items={items} /> : null}
      <header className="triage-head">
        <h2 ref={head} tabIndex={-1}>
          {t.title}
        </h2>
        {run && showsRows && !ended ? (
          <Progress
            done={decidedIn(run)}
            total={run.task_total - run.not_investigated}
            label={t.progress(
              decidedIn(run),
              run.task_total - run.not_investigated,
            )}
          />
        ) : null}
      </header>
      {state.lost ? (
        <div ref={lostBand} className="triage-lost">
          {state.lost.unsure?.group && state.lost.retrying ? (
            <MessageBox severity="info" title={t.groupChecking} />
          ) : (
            <MessageBox
              severity="error"
              title={t.lost}
              action={{
                label: t.retry,
                busyLabel: t.retrying,
                busy: state.lost.retrying,
                onClick: triage.retry,
              }}
            >
              {state.lost.unsure?.group
                ? t.lostUnsureGroup
                : state.lost.unsure
                  ? t.lostUnsure
                  : t.lostText}
            </MessageBox>
          )}
        </div>
      ) : null}
      {state.newer ? (
        <MessageBox
          severity="info"
          title={t.newerRun}
          action={{
            label: t.showNewerRun,
            // The answer to a write under way is about the run shown now.
            onClick: () => {
              if (!state.busy) showRun(state.newer!);
            },
          }}
        />
      ) : null}
      {state.notice && !state.notice.itemId ? (
        <MessageBox severity="warning" title={state.notice.text} />
      ) : null}
      {asking && run ? (
        <FinishAsk
          text={asking === "closed" ? t.closeAsk(run.proposed) : t.cancelAsk}
          yes={asking === "closed" ? t.close : t.cancelRun}
          labels={t}
          onYes={() => finish(asking)}
          onNo={() => setAsking(undefined)}
        />
      ) : null}
      {!api.decides && run?.state === "ready" ? (
        <MessageBox severity="info" title={t.readOnly} />
      ) : null}
      {state.read.phase === "failed" ? (
        <ErrorNotice
          locale={t.dateLocale}
          subject="work:triage"
          cause={state.read.cause}
          onRetry={triage.retry}
        />
      ) : state.read.phase === "reading" ? (
        <Skeleton />
      ) : !run ? (
        <NoRun labels={t} {...chat} />
      ) : run.state === "investigating" ? (
        <Investigating
          run={run}
          labels={t}
          busy={state.busy?.what}
          decides={api.decides}
          onFinish={finish}
          {...chat}
        />
      ) : ended ? (
        <Ended
          run={run}
          labels={t}
          shown={unfolded}
          {...(!run.text_erased && decidedIn(run) > 0
            ? { onShow: () => setUnfolded(true) }
            : {})}
          {...chat}
        />
      ) : run.not_investigated > 0 ? (
        <p className="triage-quiet">
          {t.notInvestigated(run.not_investigated)}
        </p>
      ) : null}
      {showsRows ? (
        <Chapters
          state={state}
          labels={t}
          layout={layout}
          list={list}
          onGo={triage.go}
          onRetry={triage.retry}
          renderRow={renderRow}
          headActions={
            <GroupHead
              triage={triage}
              labels={t}
              decides={decides && api.groups()}
              undoable={undoable}
              still={still}
              onUndo={undoGroup}
            />
          }
          note={<GroupUndoNote state={state} labels={t} onUndo={undoGroup} />}
          panel={
            state.group && decides
              ? (chapter) => (
                  <GroupPanel
                    triage={triage}
                    look={state.group!}
                    chapter={chapter}
                    labels={t}
                    onOpenLink={openLink}
                  />
                )
              : undefined
          }
          end={
            ended ? null : (
              <AllDecided
                run={run}
                busy={state.busy?.what}
                labels={t}
                onClose={close}
              />
            )
          }
        />
      ) : null}
      <p className="work-visually-hidden" role="status">
        {/* Two equal texts after each other are told twice: the key makes the second a new node. */}
        <span key={state.said.n}>{state.said.text}</span>
      </p>
      <ReceiptBar receipt={receipt} />
    </section>
  );
}
