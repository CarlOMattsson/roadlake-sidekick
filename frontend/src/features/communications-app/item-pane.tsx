import { useCallback, useId, useRef, useState, type ReactNode } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import type { RoomTarget } from "../mcp-apps/room-types";
import { BackHeader } from "../mcp-apps/ui/back-header";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { MoreIcon } from "../mcp-apps/ui/icons";
import { Menu, MenuItem, menuButtonKeys } from "../mcp-apps/ui/menu";
import { MessageBox } from "../mcp-apps/ui/message-box";
import { ReceiptBar, useReceipt } from "../mcp-apps/ui/receipt";
import { ErrorNotice, SkeletonRows } from "../mcp-apps/ui/states";
import { endReplyHandovers } from "./claude-handover";
import { dayText } from "./days";
import type { CommunicationsLabels } from "./labels";
import { LinkSheet } from "./link-picker";
import { LinksSection, linksOf } from "./links-section";
import { MatterAnswers, MatterChips, MatterState } from "./matter-props";
import { MatterNote, TitleEdit } from "./matter-note";
import { SourceSection } from "./source-section";
import {
  hasUnsaved,
  KeptText,
  TrashedLine,
  useFindTrashed,
} from "./trashed-matter";
import { useMatterEdits } from "./use-matter-edits";
import {
  isStale,
  type CommunicationsTransport,
  type ItemChangeRow,
  ItemChanges,
  LinkKind,
} from "./transport";
import type { OpenItem } from "./use-open-item";

/** The field of a matter that holds each kind of link. */
const LINK_FIELD = {
  contact: "contact_id",
  project: "project_id",
  task: "task_id",
} as const satisfies Record<LinkKind, string>;

type WriteOutcome = "saved" | "stale" | "failed" | undefined;

/** The matter in the trash: the trash record's version that Ångra restores at, and how the restore went. */
type Trashed = { id: string; version: number; busy: boolean; failed: boolean };

/**
 * The matter (design 2026-12-01 §2.3): it reads like a letter and is decided like a decision card. The title (a tap
 * edits it), who and what it is about as rows that open the record, where it stands as read text, the source it lives
 * in with its temporary text (source-section.tsx), the reply draft as
 * its own card (`draft`, one column), the property chips, and the answers Later ⌄ and Resolved. Its ⋯ holds Edit,
 * Link …, one Remove link per link, Move to trash and Memory and control. Every write goes at the
 * version read; one someone else got in first reads the matter again and says so, and a note being written stays. A
 * matter thrown away elsewhere while something was being written shows as in the trash, with Ångra and that text.
 * Each change is confirmed in the receipt bar at the view's foot, with Ångra where it can be undone.
 */
export function ItemPane({
  labels,
  locale,
  id: matterId,
  open,
  api,
  onBack,
  onClose,
  trashedElsewhere,
  onNavigate,
  onOpenLink,
  sendMessage,
  narrow,
  onWritten,
  draft,
  draftWaits,
  replySent,
  unsavedReply,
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
    "search" | "createTask" | "trash" | "eraseSourceText"
  >;
  /** The phone's way back to the queue; absent beside the queue. */
  onBack?: () => void;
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
  /** The draft's card (one column), between the note and the chips. */
  draft?: ReactNode;
  /** A reply waits for the owner or is on its way. */
  draftWaits?: boolean;
  /** The matter's latest reply has been sent. */
  replySent?: boolean;
  /** The reply's text while it is not saved. */
  unsavedReply?: string;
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
  const head = onBack ? (
    <BackHeader label={labels.back} onBack={onBack} actions={more} />
  ) : null;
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
  const edits = useMatterEdits(item, write, (field) =>
    receipt.show({ message: field === "note" ? m.noteSaved : m.titleSaved }),
  );
  const { note, title } = edits;
  const unsaved = { ...edits.unsaved, reply: unsavedReply };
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
  /** Links `kind` to `to` (or removes it), with Ångra back to the link it had. */
  async function relink(
    kind: LinkKind,
    to: string | null,
    message: string,
  ): Promise<"saved" | "stale" | "failed"> {
    if (!item) return "failed";
    const field = LINK_FIELD[kind];
    const before = item[field];
    const result = await (to ? write({ [field]: to }) : write({}, [field]));
    if (result !== "saved") return result;
    setLinking(false);
    receipt.show({
      message,
      undo: {
        label: labels.undo,
        onUndo: () =>
          before ? write({ [field]: before }) : write({}, [field]),
      },
    });
    return result;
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
          action={{ label: labels.toList, onClick: onClose }}
        >
          {trashedElsewhere && roomEnabled("control")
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
  const control =
    onNavigate && roomEnabled("control") ? controlEntry(appLocale()) : null;
  const linkable = Boolean(api.search);
  return (
    <article className="comm-item" aria-labelledby={`${id}-title`}>
      {head}
      {menuOpen ? (
        <Menu
          id={`${id}-menu`}
          anchor={moreButton}
          onClose={() => setMenuOpen(false)}
        >
          <MenuItem label={m.edit} disabled={busy} onChoose={editTitle} />
          {linkable ? (
            <MenuItem
              label={m.linkMenu}
              disabled={busy}
              onChoose={() => {
                setMenuOpen(false);
                setLinking(true);
              }}
            />
          ) : null}
          {links.map((link) => (
            <MenuItem
              key={link.kind}
              label={labels.removeLink(link.name)}
              disabled={busy}
              onChoose={() => {
                setMenuOpen(false);
                moreButton.current?.focus();
                void relink(link.kind, null, m.unlinked(link.name));
              }}
            />
          ))}
          {api.eraseSourceText && open.sourceText.rows.length > 0 ? (
            <MenuItem
              label={labels.source.clear}
              disabled={busy}
              onChoose={() => void eraseSourceText()}
            />
          ) : null}
          {api.trash ? (
            <MenuItem
              label={m.trash}
              disabled={busy}
              danger
              onChoose={() => void trash()}
            />
          ) : null}
          {control ? (
            <MenuItem
              label={control.label}
              onChoose={() => {
                setMenuOpen(false);
                onNavigate?.(control.target);
              }}
            />
          ) : null}
        </Menu>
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
          {onBack ? null : more}
        </div>
      )}
      <MatterState item={item} labels={labels} />
      {outcome === "stale" || edits.changedUnder ? (
        <MessageBox severity="warning" title={labels.itemChanged}>
          {note !== undefined ? labels.itemChangedBody : null}
        </MessageBox>
      ) : null}
      <LinksSection
        item={item}
        labels={labels}
        busy={busy}
        onNavigate={onNavigate}
        onLink={linkable ? () => setLinking(true) : undefined}
      />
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
      {outcome === "failed" || trashFailed || eraseFailed ? (
        <p className="comm-row-error" role="alert">
          {trashFailed
            ? m.trashFailed
            : eraseFailed
              ? labels.source.clearFailed
              : labels.saveFailed}
        </p>
      ) : null}
      {/* A resolved matter needs nothing and is on nobody: what it was comes back with "Open again". */}
      {item.state === "resolved" ? null : (
        <MatterChips
          item={item}
          labels={labels}
          busy={busy}
          replySent={replySent}
          write={write}
          onWho={(from, followUp) => {
            if (!followUp) return;
            receipt.show({
              message: m.waiting(dayText(followUp, labels.dateLocale)),
              undo: {
                label: labels.undo,
                onUndo: () => write({ responsibility: from }, ["follow_up_on"]),
              },
            });
          }}
        />
      )}
      <MatterAnswers
        item={item}
        labels={labels}
        busy={busy}
        draftWaits={draftWaits}
        write={write}
        onAnswered={(changes) => {
          const back = item.state;
          receipt.show({
            message:
              changes.state === "resolved"
                ? m.resolved
                : changes.state === "deferred" && changes.deferred_until
                  ? m.deferred(
                      dayText(changes.deferred_until, labels.dateLocale),
                    )
                  : m.reopened,
            undo: {
              label: labels.undo,
              onUndo: () =>
                back === "deferred" && item.deferred_until
                  ? write({ state: back, deferred_until: item.deferred_until })
                  : write({ state: back }),
            },
          });
        }}
      />
      {children}
      {linking && api.search ? (
        <LinkSheet
          item={item}
          labels={labels}
          search={api.search}
          createTask={api.createTask}
          busy={busy}
          onLink={(kind, to, name) => relink(kind, to, m.linked(name))}
          onClose={() => setLinking(false)}
        />
      ) : null}
      <ReceiptBar receipt={receipt} />
    </article>
  );
}
