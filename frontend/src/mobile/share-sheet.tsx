/**
 * The share sheet: what the phone shows when another app shares text or a link to Sidekick (ADR-005, "Amendment
 * 2026-11-15"). It is a small full-frame form, not a room: the shared text, a title the owner may edit, a choice between a
 * Task, a new entry in today's journal and, when the server names the library among its rooms, the Library, and Save or
 * Cancel. Nothing is written before Save. A share with a link starts on the Library when it is offered, else on a Task.
 *
 * It writes through the rooms' own tools over the transport (`create_task`, `write_journal_entry`,
 * `capture_to_library`), so the companion routes, their scopes and their idempotency are the ones the forms already use:
 * a second Save of the same text sends the same key, so a lost answer never writes twice. When no answer comes, the
 * phone's outbox keeps the write (the journal text and the library capture encrypted) and the sheet says it is waiting
 * for the network. When the outbox cannot keep it, or a gateway answered in the server's place, the entry may or may not
 * have been saved: the sheet says so and holds everything it was sent with, and Try again sends that very request, so no
 * second entry is made with other words or another memory choice. A refusal is surely not saved and holds nothing. The
 * Library has no room in the app: a refusal (no right, room off, not accepted) says so in words and keeps the text. A phone that
 * is not paired never reaches this sheet: the pairing screen says the text waits (pairing-gate.tsx).
 *
 * With `notice` it is the Task form over a collected notification (notice-task-sheet.tsx): only a Task, and the note is
 * what notice-task.ts makes of the owner's choice.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { ownerToday } from "@/features/mcp-apps/app-timezone";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { keyFor, type PendingKey } from "@/features/mcp-apps/idempotency";
import { roomEnabled, roomNamed } from "@/features/mcp-apps/enabled-rooms";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { toolOffered } from "@/features/mcp-apps/tool-support";
import { Button } from "@/features/mcp-apps/ui/button";
import { KeyScope } from "@/features/mcp-apps/ui/key-scope";
import { AppFrame } from "@/features/mcp-apps/ui/layout";
import { Segmented } from "@/features/mcp-apps/ui/segmented";
import { ErrorNotice, maybeConnection } from "@/features/mcp-apps/ui/states";
import { useMounted } from "@/features/mcp-apps/ui/use-mounted";
import { KeepOutOfMemoryChoice } from "@/features/journal-app/entry-memory-choice";
import { MemoryChip } from "@/features/journal-app/entry-memory";
import { memoryLabelsFor } from "@/features/journal-app/memory-labels";
import { isQueuedRecordId } from "./companion-queued-records";
import { NoticeContextField } from "./notice-context-field";
import { noticeNote } from "./notice-task";
import { libraryCaptureArgs } from "./share-capture";
import { shareLabelsFor, type ShareLabels } from "./share-labels";
import type { SharedText } from "./sidekick-native";
import "./share-sheet.css";

type Kind = "task" | "journal" | "library";

/**
 * What the write tools answer: the entry or the Task, as stored, or as its stand-in while the write waits; for the
 * Library a receipt, whose content is never read (only the stand-in's id says it waits).
 */
type WrittenRecord = {
  entry?: { id?: unknown };
  task?: { id?: unknown };
  capture?: { id?: unknown };
};

/** A save as it was sent, before its key. */
type Save = { kind: Kind; tool: string; args: Record<string, unknown> };
/** With the key it went out under: a retry sends that one, whatever other sheets have saved meanwhile. */
type SentSave = Save & { signature: string; key: string };

/**
 * The keys of the saves whose outcome is not known, by what was sent. They outlive the sheet: closed while the outcome
 * was open, the same text shared and saved again is still the same save, whatever was saved in between. The open sheet
 * holds its own key too. In memory only; past the limit the one tried longest ago is dropped.
 */
const pendingKeys = new Map<string, PendingKey>();
const PENDING_MAX = 20;

function holdKey(pending: PendingKey) {
  // Set anew, so that the order of the map is the order of the last tries.
  pendingKeys.delete(pending.signature);
  pendingKeys.set(pending.signature, pending);
  if (pendingKeys.size > PENDING_MAX)
    pendingKeys.delete(pendingKeys.keys().next().value!);
}

/** The save is made, or surely is not: the same text saved again is a new save. A later key for it is left alone. */
function dropKey({ signature, key }: PendingKey) {
  if (pendingKeys.get(signature)?.key === key) pendingKeys.delete(signature);
}

/** The words for a save whose outcome is open. */
const OPEN_LINE = {
  task: "openTask",
  journal: "openJournal",
  library: "openLibrary",
} as const satisfies Record<Kind, keyof ShareLabels>;

/** A title takes 200 characters, for a task and for a journal entry alike. */
const TITLE_MAX = 200;

/** The words for a refusal of the Library save that is final; any other failure says the general line. */
function failureLine(labels: ShareLabels, kind: Kind, cause: unknown): string {
  if (kind !== "library" || !(cause instanceof HostToolError))
    return labels.failed;
  switch (cause.code) {
    case "forbidden":
      return labels.libraryForbidden;
    case "not_found":
      return labels.libraryOff;
    case "conflict":
    case "validation_error":
      return labels.libraryRefused;
    default:
      return labels.failed;
  }
}

export type ShareSheetProps = {
  transport: RoomTransport;
  share: SharedText;
  /** The text of a collected notification that may go with the Task; `share` then holds the suggested title. */
  notice?: { context: string };
  /** The save went through, or waits in the outbox. */
  onSaved?: () => void;
  /** Whether closing the sheet now would lose something: an edit, or a save not known to be made. */
  onDirty?: (dirty: boolean) => void;
  locale: AppLocale;
  /** Cancel, Done after a save, and system Back. */
  onClose: () => void;
  /** A save started (true) or ended (false). */
  onSaving?: (saving: boolean) => void;
};

export function ShareSheet({
  transport,
  share,
  notice,
  locale,
  onClose,
  onSaving,
  onSaved,
  onDirty,
}: ShareSheetProps) {
  const labels = shareLabelsFor(locale);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const journalOffered =
    !notice &&
    roomEnabled("journal") &&
    toolOffered(transport, "write_journal_entry");
  const libraryOffered =
    !notice &&
    roomNamed("library") &&
    toolOffered(transport, "capture_to_library");
  const heading = notice ? labels.noticeTitle : labels.title;
  // A notification's text goes along only when the owner says so.
  const [include, setInclude] = useState(false);
  const [context, setContext] = useState(notice?.context ?? "");
  // The owner's own choice, if any. Until then a link starts on the Library when it is offered, else on a Task; a choice
  // the server no longer offers (the rooms were read again) falls back the same way.
  const [chosen, setChosen] = useState<Kind | undefined>();
  const standard: Kind = libraryOffered && share.link ? "library" : "task";
  // A save that may have gone through: nothing it was sent with changes until its outcome is known.
  const [open, setOpen] = useState<SentSave | undefined>();
  const offered: Kind =
    chosen === "library" && !libraryOffered
      ? standard
      : chosen === "journal" && !journalOffered
        ? standard
        : (chosen ?? standard);
  const kind = open?.kind ?? offered;
  const [title, setTitle] = useState(share.title);
  // A new journal entry only: kept out of memory from its first save.
  const [keptOut, setKeptOut] = useState(false);
  const memoryLabels = memoryLabelsFor(locale);
  const [phase, setPhase] = useState<"editing" | "saving" | "saved">("editing");
  // The write got no answer and waits in the phone's outbox.
  const [queued, setQueued] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | undefined>();
  const [missingTitle, setMissingTitle] = useState(false);

  const dirty =
    phase !== "saved" &&
    (phase === "saving" ||
      open !== undefined ||
      title !== share.title ||
      include ||
      context !== (notice?.context ?? ""));
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);

  // The sheet replaces the room on screen: the focus moves to it, as it does for the settings.
  useEffect(() => {
    root.current?.focus();
  }, []);
  // A sheet that goes while it saves (the phone was unpaired) leaves nothing marked as saving.
  useEffect(() => () => onSaving?.(false), [onSaving]);

  function toSend(trimmed: string): Save {
    if (kind === "library")
      return {
        kind,
        tool: "capture_to_library",
        args: libraryCaptureArgs(share, trimmed),
      };
    if (kind === "journal")
      return {
        kind,
        tool: "write_journal_entry",
        args: {
          journal_date: ownerToday(),
          title: trimmed,
          source_text: share.text || trimmed,
          ...(keptOut ? { memory_excluded: true } : {}),
        },
      };
    // The shared text carries its own link; a text that only repeats the title adds nothing.
    const note = notice
      ? noticeNote(labels, { include, context })
      : share.text !== trimmed
        ? share.text
        : undefined;
    return {
      kind,
      tool: "create_task",
      args: { title: trimmed, ...(note ? { description: note } : {}) },
    };
  }

  async function save() {
    const trimmed = title.trim();
    if (!trimmed) {
      setMissingTitle(true);
      return;
    }
    setMissingTitle(false);
    setFailure(undefined);
    setPhase("saving");
    onSaving?.(true);
    // The day too is the one it was first sent for: a retry past midnight is still the same entry.
    let sent = open;
    if (!sent) {
      const next = toSend(trimmed);
      const signature = JSON.stringify([next.tool, next.args]);
      sent = { ...next, ...keyFor(pendingKeys.get(signature), signature) };
    }
    // An earlier try of this very save got no answer, in this sheet or in one since closed.
    const unsettled = open !== undefined || pendingKeys.has(sent.signature);
    holdKey({ signature: sent.signature, key: sent.key });
    try {
      const written = await transport.call<WrittenRecord>(sent.tool, {
        ...sent.args,
        idempotency_key: sent.key,
      });
      dropKey(sent);
      onSaved?.();
      if (!mounted.current) return;
      onSaving?.(false);
      setQueued(
        isQueuedRecordId(
          (written.entry ?? written.task ?? written.capture)?.id,
        ),
      );
      setPhase("saved");
    } catch (cause) {
      // After an open outcome only a refusal of the request itself settles it: the same request was refused then too.
      const refused =
        cause instanceof HostToolError && cause.code === "validation_error";
      if (refused || (!unsettled && !maybeConnection(cause))) dropKey(sent);
      if (!mounted.current) return;
      onSaving?.(false);
      const settled = open ? refused : !maybeConnection(cause);
      setOpen(settled ? undefined : sent);
      setFailure({ cause });
      setPhase("editing");
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (phase === "editing") void save();
  }

  if (phase === "saved")
    return (
      <AppFrame mode="full">
        <KeyScope
          ref={root}
          role="region"
          className="mobile-share"
          aria-label={heading}
          tabIndex={-1}
          lang={locale}
          onEscape={onClose}
        >
          <h1 className="mobile-share__title">{heading}</h1>
          <div role="status" className="mobile-share__saved">
            {queued
              ? labels.savedQueued
              : kind === "library"
                ? labels.savedLibrary
                : kind === "journal"
                  ? labels.savedJournal
                  : labels.savedTask}
            {kind === "journal" && keptOut ? (
              <MemoryChip labels={memoryLabels} />
            ) : null}
          </div>
          <div className="mobile-share__actions">
            <Button variant="primary" onClick={onClose}>
              {labels.done}
            </Button>
          </div>
        </KeyScope>
      </AppFrame>
    );

  const saving = phase === "saving";
  const held = saving || open !== undefined;
  return (
    <AppFrame mode="full">
      <KeyScope
        ref={root}
        role="region"
        className="mobile-share"
        aria-label={heading}
        tabIndex={-1}
        lang={locale}
        onEscape={saving ? undefined : onClose}
      >
        <h1 className="mobile-share__title">{heading}</h1>
        <form className="mobile-share__form" onSubmit={submit} noValidate>
          {journalOffered || libraryOffered ? (
            <Segmented
              label={labels.kindLabel}
              options={[
                { value: "task", label: labels.kindTask },
                ...(journalOffered
                  ? [{ value: "journal" as const, label: labels.kindJournal }]
                  : []),
                ...(libraryOffered
                  ? [{ value: "library" as const, label: labels.kindLibrary }]
                  : []),
              ]}
              value={kind}
              onChange={setChosen}
              disabled={held}
            />
          ) : null}
          {/* Under the choice it belongs to, and above the title: in view with the keyboard up. */}
          {kind === "journal" ? (
            <KeepOutOfMemoryChoice
              labels={memoryLabels}
              checked={keptOut}
              disabled={held}
              onChange={setKeptOut}
            />
          ) : null}
          <div className="mobile-share__field">
            <label className="mobile-share__label" htmlFor={`${id}-title`}>
              {labels.titleLabel}
            </label>
            <input
              id={`${id}-title`}
              className="mobile-share__input"
              type="text"
              maxLength={TITLE_MAX}
              enterKeyHint="done"
              autoComplete="off"
              aria-invalid={missingTitle || undefined}
              aria-describedby={missingTitle ? `${id}-title-error` : undefined}
              value={title}
              disabled={held}
              onChange={(event) => {
                setTitle(event.target.value);
                setMissingTitle(false);
              }}
            />
            {missingTitle ? (
              <p
                id={`${id}-title-error`}
                role="alert"
                className="mobile-share__error"
              >
                {labels.titleRequired}
              </p>
            ) : null}
          </div>
          {notice ? (
            <NoticeContextField
              labels={labels}
              include={include}
              context={context}
              disabled={held}
              onInclude={setInclude}
              onContext={setContext}
            />
          ) : null}
          {share.text ? (
            <div
              className="mobile-share__field"
              role="group"
              aria-labelledby={`${id}-text-label`}
            >
              <span className="mobile-share__label" id={`${id}-text-label`}>
                {labels.sharedLabel}
              </span>
              <p className="mobile-share__text">{share.text}</p>
            </div>
          ) : null}
          {failure ? (
            <ErrorNotice
              locale={locale}
              message={
                open
                  ? `${labels[OPEN_LINE[kind]]} ${labels.sameAgain}`
                  : kind === "journal" &&
                      keptOut &&
                      failure.cause instanceof HostToolError &&
                      failure.cause.code === "validation_error"
                    ? memoryLabels.entryKeepOutRefused
                    : failureLine(labels, kind, failure.cause)
              }
              cause={failure.cause}
              placement="row"
            />
          ) : null}
          <div className="mobile-share__actions">
            <Button
              type="submit"
              variant="primary"
              aria-disabled={saving || undefined}
            >
              {saving ? labels.saving : open ? labels.retry : labels.save}
            </Button>
            <Button variant="quiet" disabled={saving} onClick={onClose}>
              {open ? labels.close : labels.cancel}
            </Button>
          </div>
        </form>
      </KeyScope>
    </AppFrame>
  );
}
