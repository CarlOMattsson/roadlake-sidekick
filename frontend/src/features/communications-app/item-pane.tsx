import { useCallback, useId, useRef, useState, type ReactNode } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import type { RoomTarget } from "../mcp-apps/room-types";
import { LayerBack } from "../mcp-apps/ui/back-header";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { Fold } from "../mcp-apps/ui/fold";
import { MoreIcon, PlusIcon } from "../mcp-apps/ui/icons";
import { menuButtonKeys } from "../mcp-apps/ui/menu";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { ReceiptBar, useReceipt } from "../mcp-apps/ui/receipt";
import { ErrorNotice, SkeletonRows } from "../mcp-apps/ui/states";
import { endReplyHandovers } from "./claude-handover";
import type { CommunicationsLabels } from "./labels";
import { LinkSheet } from "./link-picker";
import { LINK_FIELD, LinksSection, linksOf } from "./links-section";
import {
  MatterAnswers,
  MatterChips,
  MatterState,
  waitingOn,
  type Answered,
} from "./matter-props";
import { MatterMenu } from "./matter-menu";
import { MatterNote, TitleEdit } from "./matter-note";
import { SourceSection } from "./source-section";
import {
  hasUnsaved,
  KeptText,
  TrashedLine,
  useFindTrashed,
  type UnsavedDraft,
} from "./trashed-matter";
import { undoOfMade, useMakeTask } from "./use-make-task";
import { useMatterEdits } from "./use-matter-edits";
import {
  isStale,
  type CommunicationsTransport,
  type ItemChangeRow,
  ItemChanges,
  LinkKind,
  MadeTask,
} from "./transport";
import type { OpenItem } from "./use-open-item";

type WriteOutcome = "saved" | "stale" | "failed" | undefined;

/** The matter in the trash: the trash record's version that Ångra restores at, and how the restore went. */
type Trashed = { id: string; version: number; busy: boolean; failed: boolean };

/**
 * The matter, in the order it is answered: the title (a tap edits it) and where it stands, what it is about (the note, the
 * source it lives in and its temporary text), the reply as its own card (`draft`, one column) or the draft itself
 * (`children`, two panes), then the owner's answers. The records it is linked to and "Make a task" follow, and how it is
 * sorted waits in a fold. Its ⋯ holds Edit, Link …, one Remove link per link, Move to trash and Memory and control. Every
 * write goes at the version read; one someone else got in first reads the matter again and says so, and a note being
 * written stays. A matter thrown away elsewhere while something was being written shows as in the trash, with Undo and
 * that text. Each change is confirmed in the receipt bar at the view's foot, with Undo where it can be undone.
 */
export function ItemPane({
  labels,
  locale,
  id: matterId,
  open,
  api,
  backRow,
  onClose,
  trashedElsewhere,
  onNavigate,
  onOpenLink,
  sendMessage,
  narrow,
  onWritten,
  draft,
  draftWaits,
  unsavedDraft,
  children,
}: {
  labels: CommunicationsLabels;
  locale: string;
  /** The matter's id, also once it can no longer be read. */
  id: string;
  open: OpenItem;
  /** What the matter reaches beyond itself: the link search, a new Task, the trash. Each absent where the host lacks it. */
  api: Pick<
    CommunicationsTransport,
    "search" | "createTask" | "trashTask" | "trash" | "eraseSourceText"
  >;
  /** One column: the Back row. No `onBack` where the matter was opened from outside the room: the shell's leads out. */
  backRow?: { label: string; onBack?: () => void };
  /** Leaves the matter, at every width. */
  onClose: () => void;
  /** The queue has heard that the matter is in the trash: then a matter that cannot be read is there. */
  trashedElsewhere: boolean;
  onNavigate?: (target: RoomTarget) => void;
  /** Opens the source through the host; resolves false when the host would not. */
  onOpenLink?: (url: string) => Promise<boolean>;
  sendMessage?: (text: string) => Promise<boolean>;
  /** One column (a phone): the source text starts folded, so the matter stays on one screen. */
  narrow: boolean;
  onWritten: () => void;
  /** The draft's card (one column), after what the matter is about. */
  draft?: ReactNode;
  /** A reply waits for the owner or is on its way. */
  draftWaits?: boolean;
  /** What of the reply is not saved: its text, its recipients and subject. */
  unsavedDraft?: UnsavedDraft;
  /** The draft under the matter (two panes). */
  children?: ReactNode;
}) {
  const id = useId();
  const m = labels.matterView;
  const item = open.read?.item;
  const receipt = useReceipt(item?.id);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<WriteOutcome>(undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [linking, setLinking] = useState(false);
  const [details, setDetails] = useState(false);
  const [trashed, setTrashed] = useState<Trashed | undefined>(undefined);
  const [trashFailed, setTrashFailed] = useState(false);
  const [eraseFailed, setEraseFailed] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const trashKey = useRef<PendingKey | undefined>(undefined);
  const restoreKey = useRef<PendingKey | undefined>(undefined);
  const eraseKey = useRef<PendingKey | undefined>(undefined);

  const moreShown = Boolean(item) && !trashed;
  const more = moreShown ? (
    <button
      ref={moreButton}
      type="button"
      className="sk-iconbtn"
      aria-label={m.more}
      aria-expanded={menuOpen}
      aria-controls={menuOpen ? `${id}-menu` : undefined}
      disabled={busy}
      onClick={() => setMenuOpen(!menuOpen)}
      onKeyDown={menuButtonKeys(menuOpen, setMenuOpen)}
    >
      <MoreIcon />
    </button>
  ) : null;
  // On a phone the Back to the queue with ⋯; beside the queue ⋯ stands at the title's end.
  const head = backRow ? <LayerBack {...backRow} actions={more} /> : null;
  async function write(
    changes: ItemChanges,
    clear?: ItemChangeRow["clear"],
    since?: number,
  ) {
    setBusy(true);
    setOutcome(undefined);
    const result = await open.write(changes, clear, since);
    setBusy(false);
    setOutcome(result);
    if (result === "saved") onWritten();
    return result;
  }
  const edits = useMatterEdits(matterId, item, write, (field) =>
    receipt.show({ message: field === "note" ? m.noteSaved : m.titleSaved }),
  );
  const { note, title } = edits;
  const unsaved = { ...edits.unsaved, ...unsavedDraft };
  const thrownAway = useCallback(
    (version: number) =>
      setTrashed({ id: matterId, version, busy: false, failed: false }),
    [matterId],
  );
  useFindTrashed(
    api.trash?.find,
    matterId,
    open.phase === "gone" && !trashed && hasUnsaved(unsaved),
    thrownAway,
  );
  const editTitle = () => {
    setMenuOpen(false);
    edits.editTitle();
  };
  /** Links `kind` to `to` (or removes it), with Ångra (`undo`) back to the link it had. */
  async function relink(
    kind: LinkKind,
    to: string | null,
    message: string,
    undo: (unlink: () => Promise<unknown>) => (() => unknown) | undefined = (
      unlink,
    ) => unlink,
  ): Promise<"saved" | "stale" | "failed"> {
    if (!item) return "failed";
    const field = LINK_FIELD[kind];
    const before = item[field];
    const result = await (to ? write({ [field]: to }) : write({}, [field]));
    if (result !== "saved") return result;
    setLinking(false);
    const onUndo = undo(() =>
      before ? write({ [field]: before }) : write({}, [field]),
    );
    receipt.show({ message, undo: onUndo && { label: labels.undo, onUndo } });
    return result;
  }
  const linkMade = (made: MadeTask, name: string) =>
    relink("task", made.id, m.taskMade(name), (unlink) =>
      undoOfMade(made, api.trashTask, {
        unlink,
        busy: setBusy,
        kept: (again) =>
          receipt.show({
            message: m.taskKept(name),
            tone: "warning",
            ...(again ? { undo: { label: labels.undo, onUndo: again } } : {}),
          }),
      }),
    );
  const task = useMakeTask(item, api.createTask, linkMade);
  function answered({ message, undo }: Answered) {
    receipt.show({
      message,
      undo: {
        label: labels.undo,
        onUndo: () => write(undo.changes, undo.clear),
      },
    });
  }
  async function trash() {
    if (!item || !api.trash) return;
    setMenuOpen(false);
    trashKey.current = keyFor(
      trashKey.current,
      JSON.stringify([item.id, item.version]),
    );
    setBusy(true);
    setTrashFailed(false);
    try {
      const version = await api.trash.move(
        item.id,
        item.version,
        trashKey.current.key,
      );
      trashKey.current = undefined;
      for (const one of open.read?.drafts ?? []) endReplyHandovers(one.id);
      open.dropSourceText();
      setTrashed({ id: item.id, version, busy: false, failed: false });
      onWritten();
    } catch {
      setTrashFailed(true);
    } finally {
      setBusy(false);
    }
  }
  /** Erases the temporary source text now. There is no Undo: Claude can read the source again. */
  async function eraseSourceText() {
    if (!item || !api.eraseSourceText) return;
    setMenuOpen(false);
    moreButton.current?.focus();
    eraseKey.current = keyFor(
      eraseKey.current,
      JSON.stringify([item.id, open.sourceText.rows.map((row) => row.id)]),
    );
    setBusy(true);
    setEraseFailed(false);
    try {
      const { key } = eraseKey.current;
      const { eraseSourceText: erase } = api;
      await open.eraseSourceText(() => erase(item.id, key));
      eraseKey.current = undefined;
    } catch {
      setEraseFailed(true);
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    if (!api.trash || !trashed) return;
    restoreKey.current = keyFor(
      restoreKey.current,
      JSON.stringify([trashed.id, trashed.version]),
    );
    setTrashed({ ...trashed, busy: true, failed: false });
    try {
      await api.trash.restore(
        trashed.id,
        trashed.version,
        restoreKey.current.key,
      );
      restoreKey.current = undefined;
      back();
    } catch (error) {
      if (!isStale(error)) {
        setTrashed({ ...trashed, busy: false, failed: true });
        return;
      }
      // Taken back, or thrown away again, elsewhere: the trash says which, and Ångra then names what is there now.
      restoreKey.current = undefined;
      const version = await api.trash.find?.(trashed.id).catch(() => undefined);
      if (version === undefined) back();
      else setTrashed({ ...trashed, version, busy: false, failed: false });
    }
  }
  /** Out of the trash: the matter is read again, and a save that found it gone is no longer news. */
  function back() {
    setTrashed(undefined);
    setOutcome(undefined);
    open.reload();
    onWritten();
  }

  if (trashed)
    return (
      <div className="comm-item">
        {head}
        <TrashedLine
          labels={labels}
          locale={locale}
          busy={trashed.busy}
          failed={trashed.failed}
          onUndo={() => void restore()}
        />
        <KeptText unsaved={unsaved} labels={labels} />
      </div>
    );

  if (open.phase === "gone")
    return (
      <div className="comm-item">
        {head}
        <MessageBox
          severity="info"
          title={trashedElsewhere ? m.trashed : labels.itemGone}
          action={
            trashedElsewhere
              ? { label: labels.toList, onClick: onClose }
              : { label: labels.retry, onClick: open.reload }
          }
        >
          {!trashedElsewhere
            ? labels.itemGoneBody
            : roomEnabled("control")
              ? m.trashedWhere(controlEntry(appLocale()).label)
              : null}
        </MessageBox>
        <KeptText unsaved={unsaved} labels={labels} />
      </div>
    );
  if (open.phase === "failed")
    return (
      <div className="comm-item">
        {head}
        <ErrorNotice
          locale={locale}
          message={labels.readFailed}
          cause={open.cause}
          onRetry={open.reload}
        />
      </div>
    );
  if (!item)
    return (
      <div className="comm-item" aria-busy="true">
        {head}
        <SkeletonRows rows={3} glyph={false} />
      </div>
    );

  const links = linksOf(item, labels);
  const linkable = Boolean(api.search);
  return (
    <article className="comm-item" aria-labelledby={`${id}-title`}>
      {head}
      {menuOpen ? (
        <MatterMenu
          id={`${id}-menu`}
          anchor={moreButton}
          labels={labels}
          links={links}
          busy={busy}
          onClose={() => setMenuOpen(false)}
          onEdit={editTitle}
          onLink={linkable ? () => setLinking(true) : undefined}
          onUnlink={(link) => {
            moreButton.current?.focus();
            void relink(link.kind, null, m.unlinked(link.name));
          }}
          onErase={
            api.eraseSourceText && open.sourceText.rows.length > 0
              ? () => void eraseSourceText()
              : undefined
          }
          onTrash={api.trash ? () => void trash() : undefined}
          onNavigate={onNavigate}
        />
      ) : null}
      {title !== undefined ? (
        <TitleEdit
          title={title}
          labels={labels}
          busy={busy}
          onTitle={edits.setTitle}
          onSave={() => void edits.saveTitle()}
        />
      ) : (
        <div className="comm-item__head">
          <h2 className="comm-item__title" id={`${id}-title`}>
            <button
              type="button"
              className="comm-item__title-btn"
              aria-describedby={`${id}-title-edit`}
              disabled={busy}
              onClick={editTitle}
            >
              {item.title}
            </button>
          </h2>
          <span className="comm-hidden" id={`${id}-title-edit`}>
            {m.edit}
          </span>
          {backRow ? null : more}
        </div>
      )}
      <MatterState item={item} labels={labels} open={open} ask={sendMessage} />
      {outcome === "stale" || edits.changedUnder ? (
        <MessageBox severity="warning" title={labels.itemChanged}>
          {note !== undefined ? labels.itemChangedBody : null}
        </MessageBox>
      ) : null}
      <MatterNote
        note={item.note ?? ""}
        labels={labels}
        busy={busy}
        draft={note}
        onDraft={edits.writeNote}
        onSave={() => void edits.saveNote()}
      />
      <SourceSection
        item={item}
        text={open.sourceText}
        labels={labels}
        narrow={narrow}
        onOpenLink={onOpenLink}
        sendMessage={sendMessage}
      />
      {draft}
      {children}
      {outcome === "failed" || trashFailed || eraseFailed ? (
        <p className="comm-row-error" role="alert">
          {trashFailed
            ? m.trashFailed
            : eraseFailed
              ? labels.source.clearFailed
              : labels.saveFailed}
        </p>
      ) : null}
      <MatterAnswers
        item={item}
        labels={labels}
        busy={busy}
        draftWaits={draftWaits}
        write={write}
        onAnswered={answered}
      />
      <LinksSection item={item} labels={labels} onNavigate={onNavigate} />
      {api.createTask && !item.task_id && item.state !== "resolved" ? (
        <button
          type="button"
          className="sk-action-row comm-action-row"
          disabled={busy || task.creating}
          aria-busy={task.creating || undefined}
          onClick={() => void task.make(item.title)}
        >
          <PlusIcon />
          {m.makeTask}
        </button>
      ) : null}
      {task.failed ? (
        <p className="comm-row-error" role="alert">
          {m.newTaskFailed}
        </p>
      ) : null}
      {/* A resolved matter needs nothing and is on nobody: what it was comes back with "Open again". */}
      {item.state === "resolved" ? null : (
        <div className="comm-details">
          <Fold
            text={m.details}
            open={details}
            onToggle={() => setDetails(!details)}
          />
          {details ? (
            <>
              <MatterChips
                item={item}
                labels={labels}
                busy={busy}
                write={write}
                onWait={() => {
                  const waiting = waitingOn(item, labels);
                  void write(waiting.changes).then((result) => {
                    if (result === "saved") answered(waiting);
                  });
                }}
              />
              {linkable ? (
                <button
                  type="button"
                  className="sk-action-row comm-action-row"
                  disabled={busy}
                  onClick={() => setLinking(true)}
                >
                  <PlusIcon />
                  {m.linkSomething}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      )}
      {linking && api.search ? (
        <LinkSheet
          item={item}
          labels={labels}
          search={api.search}
          createTask={api.createTask}
          busy={busy}
          onLink={(kind, to, name) => relink(kind, to, m.linked(name))}
          onMade={linkMade}
          onClose={() => setLinking(false)}
        />
      ) : null}
      <ReceiptBar receipt={receipt} />
    </article>
  );
}
