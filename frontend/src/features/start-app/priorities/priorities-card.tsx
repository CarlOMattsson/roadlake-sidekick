import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Card } from "../../mcp-apps/ui/card";
import { workDate } from "../../mcp-apps/ui/due";
import { Fold } from "../../mcp-apps/ui/fold";
import { MoreIcon } from "../../mcp-apps/ui/icons";
import { Menu, menuButtonKeys } from "../../mcp-apps/ui/menu";
import { MessageBox } from "../../mcp-apps/ui/message-box";
import { ReceiptBar, useReceipt } from "../../mcp-apps/ui/receipt";
import { RoomSurfaceContext } from "../../mcp-apps/ui/room-context";
import { RoomHead } from "../../mcp-apps/ui/room-head";
import {
  EmptyState,
  ErrorNotice,
  SkeletonRows,
} from "../../mcp-apps/ui/states";
import type { PrioritiesLabels } from "./labels";
import {
  TIERS,
  findEntry,
  isEmptyBoard,
  isFull,
  linkRef,
  linksOf,
  modelContextLine,
  periodText,
  type PrioritiesBoard,
  type PriorityEntry,
  type PriorityHistoryEntry,
  type PriorityTier,
} from "./model";
import { TierSection, type TierEnv } from "./tier-section";
import type { PrioritiesTransport } from "./transport";
import { usePrioritiesBoard, type PrioritiesBoardState } from "./use-board";
import "./priorities.css";

/**
 * The priorities card (issue #62, design §6.1): the owner's board of three tiers, Viktigast, Viktigt and Inte nu, at
 * most three entries each, changed here without a new turn of the model. Every tap sends one change to set_priorities
 * against the version it read; the answer is the board as the server holds it now.
 *
 * Inline (in the conversation) it is a card that keeps nine entries on one phone screen: the title and when the owner
 * last looked, ⋯ (Stämmer fortfarande, Tidigare, Uppdatera), and the three tiers with one line per entry. The full view
 * (from Start's "Viktigast nu" row) adds the notes, the full tier's sentence and a foot with Stämmer fortfarande and
 * the Tidigare fold. A stale version reads the board again and shows it under a notice (the conflict view).
 */
export function PrioritiesCard({
  api,
  t,
  mode,
  initial,
  refreshKey,
  sendMessage,
  updateModelContext,
}: {
  api: PrioritiesTransport;
  t: PrioritiesLabels;
  mode: "inline" | "full";
  initial?: PrioritiesBoard;
  refreshKey?: number;
  sendMessage?: (text: string) => Promise<boolean>;
  /** The host's ui/update-model-context: the card says the board's new version, never a title. */
  updateModelContext?: (text: string) => Promise<unknown>;
}) {
  const onChanged = useCallback(
    (board: PrioritiesBoard) => {
      updateModelContext?.(modelContextLine(board)).catch(() => undefined);
    },
    [updateModelContext],
  );
  const state = usePrioritiesBoard({ api, initial, refreshKey, onChanged });
  const receipt = useReceipt();
  const surface = useContext(RoomSurfaceContext);
  const inBar = mode === "full" && Boolean(surface.headSlot);
  const roomy = mode === "full";
  const ids = useId();
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [announce, setAnnounce] = useState("");
  const focusAfter = useRef<
    { tier: PriorityTier; title: string; position?: number } | undefined
  >(undefined);
  const card = useRef<HTMLDivElement>(null);
  const { board, send } = state;

  // After a move the entry has a new id in its new tier (the server opens a new row): its ⋯ takes the focus again, so
  // the keyboard stays where the owner was.
  useEffect(() => {
    const want = focusAfter.current;
    if (!want || !board) return;
    focusAfter.current = undefined;
    const entries = board[want.tier];
    const index =
      want.position !== undefined
        ? want.position - 1
        : entries.map((entry) => entry.title).lastIndexOf(want.title);
    const entry = entries[index];
    if (!entry) return;
    const row = card.current?.querySelector<HTMLElement>(
      `[data-entry-id="${CSS.escape(entry.id)}"] .prio-row__more`,
    );
    row?.focus();
  }, [board]);

  const remove = (entry: PriorityEntry, tier: PriorityTier) => {
    void send([{ op: "remove", id: entry.id }], entry.id).then((done) => {
      if (!done) return;
      receipt.show({
        message: t.removed(entry.title),
        undo: {
          label: t.undo,
          onUndo: () => restore(entry, tier),
        },
      });
    });
  };
  const restore = (entry: PriorityEntry, tier: PriorityTier) =>
    send(
      [
        {
          op: "add",
          tier,
          title: entry.title,
          ...(entry.note ? { note: entry.note } : {}),
          // The links come back as the server holds an added link: to be confirmed again.
          ...(linksOf(entry).length > 0
            ? { links: linksOf(entry).map(linkRef) }
            : {}),
        },
      ],
      `restore:${entry.id}`,
      tier,
    ).then((done) => {
      if (done) receipt.show({ message: t.restored(entry.title) });
      return done;
    });
  const confirm = () => {
    void send([{ op: "confirm" }], "confirm").then((done) => {
      if (done) receipt.show({ message: t.confirmed });
    });
  };
  const onMoved = (
    entry: PriorityEntry,
    tier: PriorityTier,
    position?: number,
  ) => {
    focusAfter.current = { tier, title: entry.title, position };
    setAnnounce(
      position !== undefined
        ? t.movedPlace(entry.title, position)
        : t.movedTo(entry.title, t.tiers[tier]),
    );
  };

  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const menuId = `${ids}-more`;
  const closeMore = () => setMoreOpen(false);
  const historyOpen = state.history !== undefined;
  const toggleHistory = () =>
    historyOpen ? state.closeHistory() : state.loadHistory();
  const moreButtonEl = (
    <button
      ref={moreButton}
      type="button"
      className="sk-iconbtn sk-room-head__tool prio-more"
      aria-label={t.moreActions}
      aria-expanded={moreOpen}
      aria-controls={menuId}
      onClick={() => setMoreOpen(!moreOpen)}
      onKeyDown={menuButtonKeys(moreOpen, setMoreOpen)}
    >
      <MoreIcon />
    </button>
  );
  const menu = (
    <Menu id={menuId} open={moreOpen} anchor={moreButton} onClose={closeMore}>
      {board && state.canWrite ? (
        <button
          type="button"
          className="sk-menu-item"
          disabled={state.busy !== undefined}
          onClick={() => {
            closeMore();
            confirm();
          }}
        >
          {t.confirm}
        </button>
      ) : null}
      {board ? (
        <button
          type="button"
          className="sk-menu-item"
          aria-pressed={historyOpen}
          onClick={() => {
            closeMore();
            toggleHistory();
          }}
        >
          {t.history}
        </button>
      ) : null}
      <button
        type="button"
        className="sk-menu-item"
        onClick={() => {
          closeMore();
          state.refresh();
        }}
      >
        {t.refresh}
      </button>
    </Menu>
  );

  const reviewed = board?.reviewed_at
    ? t.reviewed(
        workDate(board.reviewed_at, new Date(), t.dateLocale, {
          relative: false,
          weekday: false,
        }),
      )
    : undefined;

  const head = (
    <div className="prio-head">
      <div className="prio-head__text">
        <h2 className="prio-head__title" tabIndex={-1}>
          {t.title}
        </h2>
        {reviewed ? <p className="prio-head__meta">{reviewed}</p> : null}
      </div>
      {inBar ? null : moreButtonEl}
    </div>
  );

  const body = (
    <BoardBody
      state={state}
      t={t}
      roomy={roomy}
      editing={editing}
      setEditing={setEditing}
      remove={remove}
      onMoved={onMoved}
      onAnnounce={setAnnounce}
      sendMessage={sendMessage}
    />
  );

  const foot =
    roomy && board ? (
      <div className="prio-foot">
        {state.canWrite ? (
          <button
            type="button"
            className="sk-btn sk-btn--secondary sk-btn--compact"
            disabled={state.busy !== undefined}
            aria-busy={state.busy === "confirm" || undefined}
            onClick={confirm}
          >
            {t.confirm}
          </button>
        ) : null}
        <Fold
          text={t.history}
          open={historyOpen}
          onToggle={toggleHistory}
          controls={`${ids}-history`}
        />
      </div>
    ) : historyOpen ? (
      <Fold
        text={t.history}
        open
        onToggle={toggleHistory}
        controls={`${ids}-history`}
      />
    ) : null;

  const history =
    board && state.history ? (
      <HistoryList
        id={`${ids}-history`}
        read={state.history}
        board={board}
        t={t}
        busy={state.busy}
        canWrite={state.canWrite}
        onRestore={(entry) => void restore(entry, entry.tier)}
        onRetry={state.loadHistory}
      />
    ) : null;

  const content = (
    <>
      {inBar ? (
        <RoomHead
          scope="sidekick-start"
          keysTitle={t.title}
          tabs={<span className="sk-shell-tabs-fill" aria-hidden="true" />}
          more={
            <>
              {moreButtonEl}
              {menu}
            </>
          }
        />
      ) : null}
      {head}
      {inBar ? null : menu}
      {body}
      {foot}
      {history}
      <p className="start-visually-hidden" aria-live="polite">
        {announce}
      </p>
      <ReceiptBar receipt={receipt} />
    </>
  );

  if (mode === "inline")
    return (
      <Card
        as="section"
        className="sidekick-start start-priorities"
        aria-label={t.title}
      >
        <div className="prio-board" ref={card}>
          {content}
        </div>
      </Card>
    );
  return (
    <article
      className="sidekick-start start-priorities start-priorities--full"
      aria-label={t.title}
    >
      <div className="prio-board" ref={card}>
        {content}
      </div>
    </article>
  );
}

/** The board under the head: waiting, failed, or the three tiers (with the conflict notice over them). */
function BoardBody({
  state,
  t,
  roomy,
  editing,
  setEditing,
  remove,
  onMoved,
  onAnnounce,
  sendMessage,
}: {
  state: PrioritiesBoardState;
  t: PrioritiesLabels;
  roomy: boolean;
  editing: string | undefined;
  setEditing: (key: string | undefined) => void;
  remove: TierEnv["onRemove"];
  onMoved: TierEnv["onMoved"];
  onAnnounce: TierEnv["onAnnounce"];
  sendMessage?: (text: string) => Promise<boolean>;
}): ReactNode {
  const read = state.state;
  if (read.phase === "reading")
    return (
      <div className="prio-wait" aria-busy="true">
        <SkeletonRows rows={3} heading glyph={false} />
      </div>
    );
  if (read.phase === "failed")
    return (
      <ErrorNotice
        locale={t.dateLocale}
        subject="start:priorities"
        cause={read.cause}
        onRetry={state.retryRead}
      />
    );
  const board = read.value;
  const env: TierEnv = {
    board,
    t,
    send: state.canWrite ? state.send : undefined,
    busy: state.busy,
    problem: state.problem,
    roomy,
    editing,
    onEditing: setEditing,
    onRemove: remove,
    onMoved,
    onAnnounce,
  };
  return (
    <>
      {state.problem?.kind === "conflict" ? (
        <MessageBox severity="warning" title={t.conflict}>
          {t.conflictBody}
        </MessageBox>
      ) : null}
      {isEmptyBoard(board) ? (
        <EmptyState
          title={t.empty}
          hint={t.emptyHint}
          ask={
            sendMessage
              ? {
                  locale: t.dateLocale,
                  example: t.emptyAsk,
                  onSend: () =>
                    void sendMessage(t.emptyAsk).catch(() => undefined),
                }
              : undefined
          }
        />
      ) : null}
      <div className="prio-tiers">
        {TIERS.map((tier) => (
          <TierSection key={tier} tier={tier} env={env} />
        ))}
      </div>
    </>
  );
}

/**
 * "Tidigare": the latest ended entries, each with the tier it stood in and its period ("Viktigast · 12 sep – 3 nov"),
 * and "Lägg tillbaka" while its tier has room and the entry is not on the board again.
 */
function HistoryList({
  id,
  read,
  board,
  t,
  busy,
  canWrite,
  onRestore,
  onRetry,
}: {
  id: string;
  read: NonNullable<PrioritiesBoardState["history"]>;
  board: PrioritiesBoard;
  t: PrioritiesLabels;
  busy?: string;
  canWrite: boolean;
  onRestore: (entry: PriorityHistoryEntry) => void;
  onRetry: () => void;
}) {
  if (read.phase === "reading")
    return (
      <div id={id} className="prio-history" aria-busy="true">
        <SkeletonRows rows={2} glyph={false} />
      </div>
    );
  if (read.phase === "failed")
    return (
      <div id={id} className="prio-history">
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.historyFailed}
          onRetry={onRetry}
        />
      </div>
    );
  const now = new Date();
  // An entry moved to another tier or relinked stands on the board again under its new row: "Tidigare" lists what ended.
  const shown = read.value.filter((entry) => !findEntry(board, entry.id));
  if (shown.length === 0)
    return (
      <div id={id} className="prio-history">
        <p className="prio-history__empty">{t.historyEmpty}</p>
      </div>
    );
  const onBoard = new Set(
    TIERS.flatMap((tier) => board[tier].map((entry) => entry.title)),
  );
  return (
    <ul id={id} className="prio-history" aria-label={t.history}>
      {shown.map((entry) => {
        const back =
          canWrite && !isFull(board, entry.tier) && !onBoard.has(entry.title);
        return (
          <li key={entry.id} className="prio-history__row">
            <span className="prio-history__text">
              <span className="prio-history__title">{entry.title}</span>
              <span className="prio-history__meta">
                {`${t.tiers[entry.tier]} · ${periodText(entry.active_from, entry.active_until, t.dateLocale, now)}`}
              </span>
            </span>
            {back ? (
              <button
                type="button"
                className="sk-btn sk-btn--quiet sk-btn--compact"
                aria-label={t.restoreEntry(entry.title)}
                disabled={busy !== undefined}
                onClick={() => onRestore(entry)}
              >
                {t.restore}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
