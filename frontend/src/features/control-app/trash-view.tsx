import { useEffect, useRef, useState } from "react";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { EmptyState } from "../mcp-apps/ui/states";
import { ReceiptBar, useReceipt } from "../mcp-apps/ui/receipt";
import type { RoomTarget } from "../mcp-apps/room-types";
import {
  receiptText,
  kindName,
  trashedWhen,
  type ControlLabels,
} from "./labels";
import {
  ControlRow,
  INLINE_ROWS,
  NoticeLine,
  RowList,
  ViewOpenLink,
  rowLimit,
  confirmationNotice,
  type Notice,
} from "./control-parts";
import { ControlTable } from "./control-table";
import { focusRowNear } from "./focus-row";
import { roomOfKind } from "./kind-room";
import { openTargetOf } from "./open-target";
import {
  EmptyFoot,
  EraseQuestion,
  TrashChanged,
  stayedTitles,
  useEmptyFocus,
  trashChange,
  type TrashChange,
} from "./trash-empty";
import { emptyPlan, emptyScope } from "./trash-scope";
import {
  errorReason,
  writeFailure,
  type TrashItem,
  type TrashList,
  type TrashTransport,
} from "./transport";
import { useFrameAtLeast } from "./use-wide-frame";
import { useReportedData } from "./use-reported-data";
import { whenText } from "./when";

/**
 * Trash as an inline card. Each row has a visible Restore button (restore_from_trash with the
 * version the list showed). A stale version or a vanished item reads the list again and says so.
 * Where the transport has `erase` and `empty` (the phone; Claude has neither) a Task row also has "Delete permanently",
 * and the view has an emptying button after the list: "Empty the trash" when every record is a Task, else "Delete 2 tasks
 * permanently" (trash-scope.ts). Each asks first, inline, naming what goes (the Task's own title, or how many Tasks go
 * and, by title, which records stay in the trash) and that it cannot be undone, and calls the transport only after the
 * owner chose the red button. Emptying names the Tasks it was asked over, and the server removes nothing when they
 * changed meanwhile. Any other record (a contact, a journal entry, a shopping item) never gets the button: the server cannot
 * remove it, only restore it, and its row says so ("Kan bara återställas"). The summary on top says how many can be
 * restored and, when it is fewer, how many of them are Tasks that can be deleted for good.
 *
 * A restore or a delete that is saved takes the row out of the list at once and says what happened in the receipt bar
 * ("”Kalle” har återställts i Kontakter", "Raderad för gott: Pitchen"); a restored record the room can open has "Visa" in
 * the bar. It has no Undo: no tool puts an item back in the trash. A failure stays in its row until the next action.
 *
 * The inline card lists three rows; its one main link, "Öppna Borttaget › · 4 till", opens the full view.
 */
export function TrashView({
  initial,
  transport,
  labels,
  now = () => new Date(),
  onData,
  onModelContext,
  onOpen,
  onOpenFull,
  full = false,
}: {
  initial: TrashList;
  transport: TrashTransport;
  labels: ControlLabels;
  now?: () => Date;
  /** Tells the card what this view holds now, so a switch away and back shows it, not the first read. */
  onData?: (data: TrashList) => void;
  /** Called once a restore is saved, with a generic sentence for the host model. */
  onModelContext?: (summary: string) => void;
  /** Opens a restored record in its room; absent: the receipt offers no link. */
  onOpen?: (target: RoomTarget) => void;
  /** Opens this view in fullscreen (the inline card's main link); absent: the card has no link and lists every row. */
  onOpenFull?: () => void;
  /** The full view lists every row read so far; the inline card lists three behind its open link. */
  full?: boolean;
}) {
  const [more, setMore] = useState<"idle" | "busy" | "failed">("idle");
  // Counts the reads that replace the list, so a page that was asked for before one lands on nothing.
  const readTicket = useRef(0);
  const [list, change] = useReportedData(initial, onData, () => {
    setMore("idle");
    readTicket.current++;
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | undefined>();
  // The row a failed restore was on: its notice stands in that row, where the owner is looking, not at the top of the list.
  const [failedRow, setFailedRow] = useState<string | null>(null);
  // Emptying removed nothing because the trash changed: what differs from the Tasks the question named (null: unknown).
  const [changed, setChanged] = useState<{ change: TrashChange | null }>();
  // What a saved restore or delete did, in the bar at the foot of the view; the row itself is gone from the list at once.
  const receipt = useReceipt();
  // The question asked before anything is removed for good: one Task, or the whole trash.
  const [confirming, setConfirming] = useState<Confirming>(null);
  const pending = useRef<PendingKey | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const eraseButtons = useRef(new Map<string, HTMLButtonElement>());
  /** The row a write was on. Focus moves there once the write is over, since its button may be gone. */
  const focusIndex = useRef<number | null>(null);
  // The full view is a table from 48rem; narrower it is rows.
  const table = useFrameAtLeast(rootRef) && full;

  useEffect(() => {
    const index = focusIndex.current;
    const root = rootRef.current;
    if (busy !== null || index === null || !root) return;
    focusIndex.current = null;
    const active = document.activeElement;
    if (
      active?.isConnected &&
      active !== document.body &&
      !root.contains(active)
    )
      return;
    focusRowNear(root, index, noticeRef.current ?? headingRef.current);
  }, [busy, list]);

  const { changedRef, emptyButton, refocusEmpty } = useEmptyFocus(
    changed,
    confirming,
  );

  /** Closes the question and gives the focus back to the button that asked it. */
  function cancelConfirm() {
    const asked = confirming;
    setConfirming(null);
    if (asked?.what === "all") refocusEmpty();
    else if (asked)
      queueMicrotask(() => eraseButtons.current.get(asked.id)?.focus());
  }

  /** Shows the first page as it is now: `known` when it was just read, else read here. Undefined when the read failed. */
  async function reload(known?: TrashList): Promise<TrashList | undefined> {
    readTicket.current++;
    setMore("idle");
    // A failed read keeps the old rows; the notice already told the owner what happened.
    const fresh = known ?? (await transport.trash().catch(() => undefined));
    if (fresh) change(() => fresh);
    return fresh;
  }

  /** Takes away what the last action said, before the next one. */
  function clearNotice() {
    setNotice(undefined);
    setFailedRow(null);
    setChanged(undefined);
  }

  /** Appends the page after the last one read; a row the list already holds is not shown twice. */
  async function loadMore() {
    if (!list.next_cursor || more === "busy") return;
    const ticket = readTicket.current;
    setMore("busy");
    try {
      const page = await transport.trash(list.next_cursor);
      if (ticket !== readTicket.current) return;
      change((current) => {
        const seen = new Set(current.items.map((row) => row.id));
        return {
          items: [
            ...current.items,
            ...page.items.filter((row) => !seen.has(row.id)),
          ],
          has_more: page.has_more,
          next_cursor: page.next_cursor,
        };
      });
      setMore("idle");
    } catch {
      if (ticket === readTicket.current) setMore("failed");
    }
  }

  async function restore(item: TrashItem) {
    if (busy) return;
    focusIndex.current = list.items.findIndex((row) => row.id === item.id);
    setBusy(item.id);
    clearNotice();
    pending.current = keyFor(
      pending.current,
      `${item.kind}:${item.id}:${item.version}`,
    );
    try {
      await transport.restore(item, pending.current.key);
      pending.current = undefined;
      onModelContext?.(labels.modelNote.restored);
      const target = onOpen && openTargetOf(item);
      const room = roomOfKind(item.kind);
      receipt.show({
        message: labels.restored(item.label, room && labels.rooms[room]),
        ...(target
          ? { action: { label: labels.show, onClick: () => onOpen?.(target) } }
          : {}),
      });
      change((current) => ({
        ...current,
        items: current.items.filter((row) => row.id !== item.id),
      }));
    } catch (error) {
      setFailedRow(item.id);
      const failure = writeFailure(error);
      if (failure === "conflict" || failure === "not_found") {
        pending.current = undefined;
        setNotice({
          text:
            failure === "conflict"
              ? labels.restoreConflict(item.label)
              : labels.restoreGone,
        });
        await reload();
      } else {
        setNotice({
          text:
            failure === "forbidden"
              ? labels.restoreForbidden
              : labels.restoreFailed,
          retry: failure === "forbidden" ? undefined : () => void restore(item),
        });
      }
    } finally {
      setBusy(null);
    }
  }

  /** Removes one Task for good, after the owner said yes in the row's question. */
  async function erase(item: TrashItem) {
    if (busy || !transport.erase) return;
    focusIndex.current = list.items.findIndex((row) => row.id === item.id);
    setBusy(item.id);
    clearNotice();
    pending.current = keyFor(
      pending.current,
      `erase:${item.id}:${item.version}`,
    );
    try {
      await transport.erase(item, pending.current.key);
      pending.current = undefined;
      setConfirming(null);
      receipt.show({ message: receiptText(labels.erased, item.label) });
      change((current) => ({
        ...current,
        items: current.items.filter((row) => row.id !== item.id),
      }));
    } catch (error) {
      setConfirming(null);
      setFailedRow(item.id);
      const failure = writeFailure(error);
      const refused = confirmationNotice(failure, labels.locale);
      if (refused) {
        setNotice(refused);
      } else if (failure === "conflict" || failure === "not_found") {
        pending.current = undefined;
        setNotice({
          text:
            failure === "conflict" ? labels.eraseConflict : labels.restoreGone,
        });
        await reload();
      } else {
        setNotice({
          text:
            failure === "forbidden"
              ? labels.eraseForbidden
              : labels.eraseFailed,
          retry: failure === "forbidden" ? undefined : () => void erase(item),
        });
      }
    } finally {
      setBusy(null);
    }
  }

  /**
   * The trash changed while the question stood open: nothing was removed. It says so, shows the list as it is now, and
   * keeps which Tasks differ from the ones the question named (`asked`) for "Show the change".
   */
  async function emptyRefused(asked: readonly TrashItem[], fresh?: TrashList) {
    setConfirming(null);
    clearNotice();
    setChanged({ change: trashChange(asked, await reload(fresh), labels) });
  }

  /**
   * Removes every Task in the trash for good, after the owner said yes; then reads the list again and says what went.
   * The call names the Tasks the question was asked over (`expected`, id and version as listed), so the server removes
   * nothing when they are no longer what the trash holds (conflict `trash_changed`): the list is read again, shows
   * what is there now, and the owner asks again.
   *
   * A trash with more Tasks than `expected` may name (over 1000, or too many pages to read them all) is emptied without
   * the list. Then, as before the server took one, the first page is read once more first and nothing is removed when
   * its Tasks changed; a change past the first page, or in the moment before the call, is not caught.
   */
  async function emptyAll(tasks: readonly TrashItem[]) {
    if (busy || !transport.empty) return;
    setBusy(EMPTYING);
    clearNotice();
    try {
      const plan = await emptyPlan(list, tasks, transport.trash);
      if ("changed" in plan) return await emptyRefused(tasks, plan.changed);
      pending.current = keyFor(pending.current, plan.signature);
      const result = await transport.empty(pending.current.key, plan.expected);
      pending.current = undefined;
      setConfirming(null);
      // The Tasks that had to stay are named from the list read again (stayedTitles).
      const fresh = await reload();
      receipt.show({
        message: labels.emptyDone(
          result.removed,
          result.kept,
          stayedTitles(tasks, fresh, labels),
        ),
      });
    } catch (error) {
      if (errorReason(error) === "trash_changed") {
        pending.current = undefined;
        return await emptyRefused(tasks);
      }
      setConfirming(null);
      setFailedRow(EMPTYING);
      const failure = writeFailure(error);
      const forbidden = failure === "forbidden";
      setNotice(
        confirmationNotice(failure, labels.locale) ?? {
          text: forbidden ? labels.eraseForbidden : labels.emptyFailed,
          retry: forbidden ? undefined : () => void emptyAll(tasks),
        },
      );
    } finally {
      setBusy(null);
    }
  }

  const items = list.items;
  // What emptying removes (the Tasks) and whether that is the whole trash; the button, its question and the receipt
  // all name this one set.
  const { tasks, whole, several } = emptyScope(list);
  const canErase = transport.erase !== undefined;
  // A failure stays at the top only when its row is gone (the list was read again and no longer holds it).
  const failureInRow =
    notice !== undefined &&
    failedRow !== null &&
    items.some((row) => row.id === failedRow);
  // Only some rows can go for good (the phone): the summary says how many, and the rest says why on its own row.
  const someErasable = canErase && tasks.length !== items.length;
  const hidden = Math.max(0, items.length - INLINE_ROWS);
  // The foot of the list (the next page, the note on what cannot be deleted) belongs to the full view; the inline card
  // leaves what it does not list behind its open link.
  const showFoot = full || !onOpenFull || hidden === 0;
  const emptyShown = showFoot && transport.empty !== undefined && several;
  // A fresh read that takes the emptying button away takes its open question with it, so the rows answer again.
  if (confirming?.what === "all" && !emptyShown) setConfirming(null);
  // The failure of emptying the trash stands with the button that asked, after the list; at the top when the button is
  // gone (the list read again holds no Task).
  const emptyFailure =
    notice !== undefined && failedRow === EMPTYING && emptyShown;
  /** A row's title, its buttons and what stands under it (a question or a failure), for the row list and the table. */
  function rowOf(item: TrashItem) {
    const title = item.label ?? labels.hiddenTitle;
    const erasable = canErase && item.kind === "task";
    return {
      title,
      erasable,
      // A record the server cannot remove for good says so where it stands, not in a note at the foot.
      note: canErase && !erasable ? labels.restoreOnly : undefined,
      action: (
        <>
          <button
            type="button"
            className="sk-btn--secondary sk-btn--compact control-row-btn"
            aria-label={labels.restoreLabel(title)}
            disabled={busy !== null || confirming !== null}
            onClick={() => void restore(item)}
          >
            {busy === item.id && confirming === null
              ? labels.restoring
              : labels.restore}
          </button>
          {erasable ? (
            <button
              type="button"
              className="sk-btn--danger sk-btn--compact control-row-btn control-erase-btn"
              aria-label={labels.eraseLabel(title)}
              disabled={busy !== null || confirming !== null}
              ref={(node) => {
                if (node) eraseButtons.current.set(item.id, node);
                else eraseButtons.current.delete(item.id);
              }}
              onClick={() => setConfirming({ what: "task", id: item.id })}
            >
              {labels.erase}
            </button>
          ) : null}
        </>
      ),
      below:
        confirming?.what === "task" && confirming.id === item.id ? (
          <EraseQuestion
            labels={labels}
            title={title}
            erasing={busy === item.id}
            busy={busy !== null}
            onYes={() => void erase(item)}
            onNo={cancelConfirm}
          />
        ) : failureInRow && failedRow === item.id ? (
          <NoticeLine notice={notice} locale={labels.locale} />
        ) : undefined,
    };
  }
  return (
    <>
      <div className="control-view control-view--trash" ref={rootRef}>
        {/* The `trash` tab names the view (designsystem §5): the heading is for assistive technology only, and is
          where focus rests when the row it was on is gone. With rows, the view's first content is one meta line (the
          deleted count). */}
        <h2 ref={headingRef} tabIndex={-1} className="control-sr-only">
          {labels.trashTitle}
        </h2>
        {items.length > 0 ? (
          <p className="control-meta control-meta--wrap">
            {labels.trashMeta(items.length, list.has_more)}
          </p>
        ) : null}
        {items.length > 0 && someErasable ? (
          <p className="control-meta control-meta--wrap control-meta--follow">
            {labels.trashEraseMeta(tasks.length, list.has_more)}
          </p>
        ) : null}
        {notice && !failureInRow && !emptyFailure ? (
          <div ref={noticeRef} tabIndex={-1}>
            <NoticeLine notice={notice} locale={labels.locale} />
          </div>
        ) : null}
        {/* What became of an emptying that removed nothing stands over the list it was read again into, and takes the
          focus, so the outcome is met before the rows and buttons that ask again. */}
        {changed ? (
          <div ref={changedRef} tabIndex={-1}>
            <TrashChanged labels={labels} change={changed.change} />
          </div>
        ) : null}
        {items.length === 0 ? (
          <EmptyState title={labels.trashEmpty} hint={labels.trashEmptyHint} />
        ) : table ? (
          <ControlTable
            label={labels.trashTitle}
            heads={[
              labels.columns.what,
              labels.columns.room,
              labels.columns.deleted,
            ]}
            actionHead={labels.columns.action}
            wideAction={canErase && items.some((row) => row.kind === "task")}
            groups={[
              {
                key: "all",
                heading: "",
                rows: items.map((item) => {
                  const { title, action, below } = rowOf(item);
                  const room = roomOfKind(item.kind);
                  return {
                    key: item.id,
                    kind: item.kind,
                    kindName: kindName(labels, item.kind),
                    title,
                    cells: [
                      room ? labels.rooms[room] : "",
                      whenText(item.trashed_at, now(), labels.locale),
                    ],
                    action,
                    below,
                  };
                }),
              },
            ]}
          />
        ) : (
          <RowList
            items={items}
            keyOf={(item) => item.id}
            label={labels.trashTitle}
            limit={rowLimit(full, onOpenFull)}
            divided={canErase}
            renderRow={(item) => {
              const { title, note, action, below } = rowOf(item);
              const when = whenText(item.trashed_at, now(), labels.locale);
              return (
                <ControlRow
                  primary={title}
                  secondary={`${kindName(labels, item.kind)} · ${trashedWhen(labels, when, item.kind)}`}
                  {...(note ? { note } : {})}
                  stackedAction={canErase}
                  action={action}
                  below={below}
                />
              );
            }}
          />
        )}
        {showFoot && list.has_more && list.next_cursor ? (
          <div className="control-page-more">
            {more === "failed" ? (
              <NoticeLine
                locale={labels.locale}
                notice={{
                  text: labels.trashMoreFailed,
                  retry: () => void loadMore(),
                }}
              />
            ) : null}
            <button
              type="button"
              className="control-more sk-more"
              disabled={more === "busy"}
              onClick={() => void loadMore()}
            >
              {more === "busy" ? labels.loading : labels.trashMore}
            </button>
          </div>
        ) : null}
        {emptyShown ? (
          <EmptyFoot
            labels={labels}
            list={list}
            tasks={tasks}
            whole={whole}
            asking={confirming?.what === "all"}
            busy={busy !== null}
            held={busy !== null || confirming !== null}
            erasing={busy === EMPTYING}
            buttonRef={emptyButton}
            onAsk={() => {
              clearNotice();
              setConfirming({ what: "all" });
            }}
            onYes={() => void emptyAll(tasks)}
            onNo={cancelConfirm}
          >
            {emptyFailure ? (
              <div ref={noticeRef} tabIndex={-1}>
                <NoticeLine notice={notice} locale={labels.locale} />
              </div>
            ) : null}
          </EmptyFoot>
        ) : null}
        <ViewOpenLink
          labels={labels}
          view="trash"
          hidden={hidden}
          moreRead={list.has_more}
          full={full}
          onOpenFull={onOpenFull}
        />
      </div>
      <ReceiptBar receipt={receipt} />
    </>
  );
}

/** The question that stands open: one Task to delete for good, or all of them. */
type Confirming = { what: "task"; id: string } | { what: "all" } | null;

/** `busy` while the whole trash is being emptied (no row has this id). */
const EMPTYING = "empty";
