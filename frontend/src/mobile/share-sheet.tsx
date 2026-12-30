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
type SentSave = { kind: Kind; tool: string; args: Record<string, unknown> };

/**
 * The key of the last save not known to be made. It outlives the sheet: closed while the outcome was open, the same text
 * shared and saved again is still the same save.
 */
let pendingKey: PendingKey | undefined;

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
  locale: AppLocale;
  /** Cancel, Done after a save, and system Back. */
  onClose: () => void;
  /** A save started (true) or ended (false). */
  onSaving?: (saving: boolean) => void;
};

export function ShareSheet({
  transport,
  share,
  locale,
  onClose,
  onSaving,
}: ShareSheetProps) {
  const labels = shareLabelsFor(locale);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const journalOffered =
    roomEnabled("journal") && toolOffered(transport, "write_journal_entry");
  const libraryOffered =
    roomNamed("library") && toolOffered(transport, "capture_to_library");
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

  // The sheet replaces the room on screen: the focus moves to it, as it does for the settings.
  useEffect(() => {
    root.current?.focus();
  }, []);
  // A sheet that goes while it saves (the phone was unpaired) leaves nothing marked as saving.
  useEffect(() => () => onSaving?.(false), [onSaving]);

  function toSend(trimmed: string): SentSave {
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
    return {
      kind,
      tool: "create_task",
      args: {
        title: trimmed,
        // The shared text carries its own link; a text that only repeats the title adds nothing.
        ...(share.text && share.text !== trimmed
          ? { description: share.text }
          : {}),
      },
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
    const sent = open ?? toSend(trimmed);
    pendingKey = keyFor(pendingKey, JSON.stringify([sent.tool, sent.args]));
    const { key } = pendingKey;
    try {
      const written = await transport.call<WrittenRecord>(sent.tool, {
        ...sent.args,
        idempotency_key: key,
      });
      if (pendingKey?.key === key) pendingKey = undefined;
      if (!mounted.current) return;
      onSaving?.(false);
      setQueued(
        isQueuedRecordId(
          (written.entry ?? written.task ?? written.capture)?.id,
        ),
      );
      setPhase("saved");
    } catch (cause) {
      if (!mounted.current) return;
      onSaving?.(false);
      // After an open outcome only a refusal of the request itself settles it: the same request was refused then too.
      const settled = open
        ? cause instanceof HostToolError && cause.code === "validation_error"
        : !maybeConnection(cause);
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
          aria-label={labels.title}
          tabIndex={-1}
          lang={locale}
          onEscape={onClose}
        >
          <h1 className="mobile-share__title">{labels.title}</h1>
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
        aria-label={labels.title}
        tabIndex={-1}
        lang={locale}
        onEscape={saving ? undefined : onClose}
      >
        <h1 className="mobile-share__title">{labels.title}</h1>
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
