import { useId, useRef, useState } from "react";
import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import {
  BackHeaderActions,
  useBackHeaderSlot,
} from "../mcp-apps/ui/back-header";
import { MoreIcon } from "../mcp-apps/ui/icons";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { Menu, menuButtonKeys } from "../mcp-apps/ui/menu";
import { ErrorNotice } from "../mcp-apps/ui/states";
import { EntryInfo, type ControlView } from "./entry-info";
import type { MemoryStatusRead } from "./memory-transport";
import type { JournalLabels } from "./labels";
import {
  writeFailure,
  type JournalEntry,
  type JournalTransport,
  type WriteFailure,
} from "./transport";
import "./journal.css";

/** What the entry view knows about a deletion: nothing yet, one under way, or one that went to the trash. */
export type EntryTrash = {
  /** The trash record's version when the entry is in the trash; Undo needs it. Absent: the entry is not deleted. */
  trashed?: { version: number };
  busy: boolean;
  /** How the last delete or Undo failed. Cleared by the next try. */
  failure?: { action: "trash" | "restore"; how: WriteFailure };
  /** Moves the entry to the trash. The same entry and version reuse the idempotency key, so a retry cannot delete twice. */
  trash: () => void;
  /** Takes the entry back out of the trash; `restored` runs after the server has done it. */
  restore: (restored: () => void) => void;
  /** The host offers both move_to_trash and restore_from_trash, so a delete can be offered with its Undo. */
  offered: boolean;
};

/**
 * The delete-with-Undo of one entry: move_to_trash at the entry's version, restore_from_trash at the trash
 * version it answered with. No question first, because the trash and Undo make it reversible (the same rule
 * as the other rooms). `onConflict` runs when the version was stale; the parent reads the entry again.
 */
export function useEntryTrash(
  transport: JournalTransport,
  entry: JournalEntry | undefined,
  onConflict: () => void,
): EntryTrash {
  const [trashed, setTrashed] = useState<{ version: number }>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<EntryTrash["failure"]>();
  const pendingKey = useRef<PendingKey | undefined>(undefined);

  function trash() {
    const write = transport.trashEntry;
    if (!write || !entry || busy) return;
    const pending = keyFor(
      pendingKey.current,
      JSON.stringify(["trash", entry.id, entry.version]),
    );
    pendingKey.current = pending;
    setBusy(true);
    setFailure(undefined);
    write(entry.id, entry.version, pending.key)
      .then((result) => {
        pendingKey.current = undefined;
        setTrashed({ version: result.version });
      })
      .catch((error: unknown) => {
        const how = writeFailure(error);
        setFailure({ action: "trash", how });
        if (how === "conflict") onConflict();
      })
      .finally(() => setBusy(false));
  }

  function restore(restored: () => void) {
    const write = transport.restoreEntry;
    if (!write || !entry || !trashed || busy) return;
    const pending = keyFor(
      pendingKey.current,
      JSON.stringify(["restore", entry.id, trashed.version]),
    );
    pendingKey.current = pending;
    setBusy(true);
    setFailure(undefined);
    write(entry.id, trashed.version, pending.key)
      .then(() => {
        pendingKey.current = undefined;
        setTrashed(undefined);
        restored();
      })
      .catch((error: unknown) =>
        setFailure({ action: "restore", how: writeFailure(error) }),
      )
      .finally(() => setBusy(false));
  }

  const offered = Boolean(transport.trashEntry && transport.restoreEntry);
  return { trashed, busy, failure, trash, restore, offered };
}

/**
 * The entry's ⋯ with its items: "Keep out of memory" (or "Bring back into memory") where the transport can, then
 * "Delete entry" where it can, and last "About this entry" (EntryInfo), also for an entry that has no item (one only
 * on the phone). In the shell's Back row the ⋯ sits at the end of the row (pen, then ⋯); with no shell Back it sits
 * on its own row above the date. The menu is a popover under ⋯ with a mouse or in a wide frame, else (a phone) the panel
 * under the heading. Escape closes it and gives the focus back to ⋯.
 */
export function EntryMenu({
  labels: t,
  disabled,
  onTrash,
  onToggleMemory,
  memoryExcluded,
  queued = false,
  readMemoryStatus,
  onOpenControl,
}: {
  labels: JournalLabels;
  disabled: boolean;
  /** Moves the entry to the trash. Absent, or for an entry only on the phone: the menu has no such item. */
  onTrash?: () => void;
  /** Where the entry waits in the phone's outbox, if it does (EntryInfo). */
  queued?: boolean | "phone";
  /** Keeps the entry out of Claude's memory, or brings it back. Absent, or only on the phone: no such item. */
  onToggleMemory?: () => void;
  /** The entry is out of memory now (the item offers to bring it back); undefined when the server did not say. */
  memoryExcluded?: boolean;
  /** Reads the memory's settings for the information; absent where the host does not answer it. */
  readMemoryStatus?: () => Promise<MemoryStatusRead>;
  /** Opens a view of the Control room from the information; absent where the shell cannot. */
  onOpenControl?: (view: ControlView) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // An entry only on the phone has no record on the server yet, so nothing can be chosen for it.
  const trash = queued === "phone" ? undefined : onTrash;
  const toggleMemory = queued === "phone" ? undefined : onToggleMemory;
  const button = useRef<HTMLButtonElement>(null);
  const inShell = useBackHeaderSlot();
  const more = (
    <button
      ref={button}
      type="button"
      className="sk-iconbtn"
      aria-label={t.entryMoreActions}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      disabled={disabled}
      onClick={() => setOpen(!open)}
      onKeyDown={menuButtonKeys(open, setOpen)}
    >
      <MoreIcon />
    </button>
  );
  return (
    <>
      {inShell ? (
        <BackHeaderActions>{more}</BackHeaderActions>
      ) : (
        <div className="journal-entry-bar">{more}</div>
      )}
      {open && (
        <Menu id={panelId} anchor={button} onClose={() => setOpen(false)}>
          {toggleMemory && (
            <button
              type="button"
              className="sk-menu-item"
              onClick={() => {
                setOpen(false);
                toggleMemory();
              }}
            >
              {memoryExcluded
                ? t.entryBringBackIntoMemory
                : t.entryKeepOutOfMemory}
            </button>
          )}
          {trash && (
            <button
              type="button"
              className="sk-menu-item sk-menu-item--danger"
              onClick={() => {
                setOpen(false);
                trash();
              }}
            >
              {t.deleteEntry}
            </button>
          )}
          <EntryInfo
            labels={t}
            queued={queued}
            memoryExcluded={memoryExcluded}
            readMemoryStatus={readMemoryStatus}
            onOpenControl={
              onOpenControl &&
              ((view) => {
                setOpen(false);
                onOpenControl(view);
              })
            }
          />
        </Menu>
      )}
    </>
  );
}

/**
 * What the entry view shows after a delete: the entry is in the trash, Undo takes it back, and where the trash
 * is. A failed Undo says so and the same button tries again.
 */
export function EntryTrashed({
  labels: t,
  state,
  onRestore,
}: {
  labels: JournalLabels;
  state: EntryTrash;
  onRestore: () => void;
}) {
  const failed =
    state.failure?.action === "restore" ? state.failure : undefined;
  return (
    <div className="journal-trashed">
      <div className="journal-undo">
        <p role="status">{t.entryTrashed}</p>
        <button
          type="button"
          className="sk-btn--secondary"
          disabled={state.busy}
          onClick={onRestore}
        >
          {t.undo}
        </button>
      </div>
      {roomEnabled("control") && (
        <p className="journal-muted">
          {t.entryTrashedWhere(controlEntry(appLocale()).label)}
        </p>
      )}
      {failed && (
        <ErrorNotice
          placement="row"
          locale={t.dateLocale}
          message={
            failed.how === "forbidden" ? t.forbiddenWrite : t.entryRestoreFailed
          }
          retrying={state.busy}
          onRetry={failed.how === "forbidden" ? undefined : onRestore}
        />
      )}
    </div>
  );
}

/** The line under a failed delete, with a retry that reuses the attempt's idempotency key. */
export function EntryTrashFailure({
  labels: t,
  how,
  busy,
  onRetry,
}: {
  labels: JournalLabels;
  how: WriteFailure;
  busy: boolean;
  onRetry: () => void;
}) {
  return (
    <ErrorNotice
      placement="row"
      locale={t.dateLocale}
      message={
        how === "forbidden"
          ? t.forbiddenWrite
          : how === "conflict"
            ? t.entryReloadedConflict
            : t.entryTrashFailed
      }
      retrying={busy}
      onRetry={how === "forbidden" ? undefined : onRetry}
    />
  );
}
