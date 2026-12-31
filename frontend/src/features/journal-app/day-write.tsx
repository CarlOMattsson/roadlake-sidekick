import { useCallback, useId, useState, type RefObject } from "react";
import type { JournalLabels } from "./labels";
import type { JournalDay, JournalFrame, JournalTransport } from "./transport";
import { KeyScope } from "../mcp-apps/ui/key-scope";
import { PlusIcon } from "../mcp-apps/ui/icons";
import type { RoomHeadButton } from "../mcp-apps/ui/room-head";
import { ownerNoon } from "../mcp-apps/app-timezone";
import { settledOf, statusRefused } from "../mcp-apps/operation-status";
import {
  checkUncertain,
  forgetWrite,
  holdsWrites,
  readAfterWrite,
  rememberUncertain,
  uncertainWrite,
  useUncertainWrites,
} from "../mcp-apps/uncertain-writes";
import { isStandInId } from "./use-queued-records";
import {
  dropDraft,
  hasWords,
  putDraft,
  useJournalDrafts,
  type EntryValues,
} from "./draft-store";
import {
  saveOutcomeUnknown,
  type DraftBinding,
  type SaveCheck,
} from "./entry-write";

/** The operation a new entry's save is asked about by (get_operation_status); its object is the entry's day. */
const NEW_ENTRY = "write_journal_entry";

/** A new entry on another day than today sits on that day (noon, owner zone); on today the server decides. */
function occurredAtFor(
  date: string,
  today: string,
  zone?: string,
): string | undefined {
  if (date === today) return undefined;
  return ownerNoon(date, zone);
}

type DayFrameValue = Extract<JournalFrame, { kind: "day" }>;

type DayWriteInput = {
  frame: DayFrameValue;
  transport: JournalTransport;
  onChange: (next: JournalFrame) => void;
  mounted: { current: boolean };
  today: string;
  /** The day is not shown (its read failed) or is a tagged list: there is nothing to write on. */
  failedDate?: string;
  filtered: boolean;
  /** Asks Claude about the day; absent where the host offers no messages. */
  onTellClaude?: (text?: string) => void;
  /** Asks Claude for more on a day that has notes; absent otherwise. */
  tellMore?: () => void;
  dayMessage: string;
  /** The view opens with the form for a new entry already open (the week view's +). */
  startComposing?: boolean;
};

/**
 * Writing by hand (see docs/decisions/log.md D-076: the journal is written by hand, no AI): the + menu, the open
 * form, and the line after a saved entry. With a transport that can write, + also holds writing by hand: together
 * with Claude it opens a two-item menu, alone it opens the form. Without a writing transport it is the old
 * "Tell Claude more".
 */
export function useDayWrite({
  frame,
  transport,
  onChange,
  mounted,
  today,
  failedDate,
  filtered,
  onTellClaude,
  tellMore,
  dayMessage,
  startComposing: composeFirst = false,
}: DayWriteInput) {
  const canWrite = transport.writeEntry !== undefined && !failedDate;
  const [addOpen, setAddOpen] = useState(false);
  const [composing, setComposing] = useState(composeFirst && canWrite);
  // Where the last new entry was saved: on the server, or on the phone (its outbox holds it until there is a network).
  const [created, setCreated] = useState<"server" | "phone" | false>(false);
  const panelId = useId();
  const { page } = frame;
  // What was begun and not saved, per day: the form of a day starts from its draft and keeps it as it is typed.
  const drafts = useJournalDrafts(transport.offline?.journalDrafts);
  const day = page.journal_date;
  const dayDraft = drafts.find((draft) => draft.date === day);
  // A save whose answer never came, per day: it stays open across rooms and views until a check settles it.
  const uncertain = useUncertainWrites(NEW_ENTRY);
  const dayUncertain = uncertain.get(day);
  const onDraftChange = useCallback(
    (values: EntryValues) => putDraft(day, values),
    [day],
  );
  // The form reads `initial` once, when it opens.
  const draft: DraftBinding = {
    initial: {
      title: dayDraft?.title ?? "",
      text: dayDraft?.text ?? "",
      memoryExcluded: dayDraft?.memoryExcluded,
    },
    onChange: onDraftChange,
    // The text goes; a save of it whose outcome is open stays, with its row, until a check settles it.
    onDiscard: () => {
      dropDraft(day);
      if (!holdsWrites(uncertainWrite(NEW_ENTRY, day)))
        forgetWrite(NEW_ENTRY, day);
    },
  };

  const tellClaudeAction = onTellClaude
    ? () => (tellMore ? tellMore() : onTellClaude(dayMessage))
    : undefined;
  function startComposing() {
    setCreated(false);
    setComposing(true);
  }
  const openAdd = canWrite
    ? () => {
        if (tellClaudeAction) setAddOpen((open) => !open);
        else startComposing();
      }
    : tellMore;
  // With a tag chosen the view is a list over many days and no day is shown, so + has no day to write on: pressing it
  // clears the filter, which brings the day back, and then opens what + opens on a day. The + itself never goes.
  // While an entry is being written there is no +: a second press has nothing to start.
  const addAction = composing
    ? undefined
    : filtered && openAdd
      ? () => {
          onChange({ ...frame, tags: [] });
          openAdd();
        }
      : openAdd;

  function writeEntry(
    values: EntryValues,
    idempotencyKey: string,
  ): Promise<void> {
    const write = transport.writeEntry;
    if (!write) return Promise.reject(new Error("no writeEntry"));
    const journalDate = page.journal_date;
    const occurredAt = occurredAtFor(journalDate, today, page.owner_timezone);
    return write(
      {
        journal_date: journalDate,
        title: values.title,
        source_text: values.text,
        ...(values.memoryExcluded ? { memory_excluded: true } : {}),
        ...(occurredAt ? { occurred_at: occurredAt } : {}),
      },
      idempotencyKey,
    )
      .catch((error: unknown) => {
        // No answer: the day keeps the save open, wherever its draft is offered, until Check status tells.
        if (saveOutcomeUnknown(error))
          rememberUncertain({
            operation: NEW_ENTRY,
            key: idempotencyKey,
            object: journalDate,
            before: page.entries.map((entry) => entry.id),
            title: values.title,
          });
        throw error;
      })
      .then(({ entry }) => {
        forgetWrite(NEW_ENTRY, journalDate);
        setComposing(false);
        dropDraft(journalDate);
        // Without a network the phone answers with a stand-in of the entry: saved there, not yet on the server.
        setCreated(isStandInId(entry.id) ? "phone" : "server");
        // The day is read again so the entry sits where the server puts it; if that read fails the entry is added here.
        return transport.getDay(journalDate).then(
          (next) => {
            if (mounted.current) onChange({ ...frame, page: next });
          },
          () => {
            if (mounted.current)
              onChange({
                ...frame,
                page: { ...page, entries: [...page.entries, entry] },
              });
          },
        );
      });
  }

  /**
   * A save of a new entry on `date` whose answer never came, looked for on the server (uncertain-writes.ts keeps it).
   * Where the host answers get_operation_status the server is asked by the save's key: recorded, never recorded (a new
   * save is safe) or still being saved. Otherwise, or when the phone is refused the question (403), the day is read and an entry with the
   * written title that the day did not hold before the save is that save (the day read names titles only, so the text
   * itself is not compared). Found, the draft is dropped, and on the day shown the form closes as after a save. A check
   * that cannot be made rejects, and the save stays open.
   */
  async function settleDay(date: string, title: string): Promise<SaveCheck> {
    let read: JournalDay | undefined;
    const found = await checkUncertain(NEW_ENTRY, date, async (held) => {
      const status = transport.writeStatus
        ? await transport.writeStatus(held.key).then(settledOf, (error) => {
            // Only a refusal sends the check to the day's own read; a question that could not be made leaves the save open.
            if (statusRefused(error)) return undefined;
            throw error;
          })
        : undefined;
      if (status === "not_done" || status === "in_progress") return status;
      // Read by the day alone, it may say "not made" only a few seconds after the save went out.
      if (status !== "recorded") await readAfterWrite(held);
      read = await transport.getDay(date);
      if (status === "recorded") return "recorded";
      const before = new Set(held.before);
      return read.entries.some(
        (entry) => !before.has(entry.id) && entry.title === title,
      )
        ? "recorded"
        : "not_done";
    });
    if (found === "failed" || found === "none")
      throw new Error("The save could not be checked");
    if (found === "not_done") {
      // Discarded meanwhile: nothing is left to save again, so nothing is kept.
      if (!drafts.some((draft) => draft.date === date && hasWords(draft)))
        forgetWrite(NEW_ENTRY, date);
      return "missing";
    }
    if (found === "in_progress") return "in_progress";
    dropDraft(date);
    if (mounted.current && date === day) {
      setComposing(false);
      setCreated("server");
      if (read) onChange({ ...frame, page: read });
    }
    return "found";
  }

  /** The open form's Check status: the save it sent with `idempotencyKey` (kept open by `writeEntry`). */
  function checkSaved(
    values: { title: string; text: string },
    idempotencyKey: string,
  ): Promise<SaveCheck> {
    if (uncertainWrite(NEW_ENTRY, day)?.key !== idempotencyKey)
      rememberUncertain({
        operation: NEW_ENTRY,
        key: idempotencyKey,
        object: day,
        before: page.entries.map((entry) => entry.id),
        title: values.title,
      });
    return settleDay(day, values.title);
  }

  /** Check status from the draft's row ("Continue writing"), for the day the draft belongs to. */
  function checkDraft(date: string, title: string) {
    settleDay(date, title.trim()).catch(() => undefined);
  }

  /** "Continue writing": the form opens on the draft's day, which `showDay` shows first when another day is shown. */
  function resume(
    date: string,
    showDay: (date: string, then: () => void) => void,
  ) {
    if (date === day && !failedDate) startComposing();
    else showDay(date, startComposing);
  }

  return {
    addOpen,
    setAddOpen,
    composing,
    setComposing,
    created,
    clearCreated: () => setCreated(false),
    panelId,
    canWrite,
    tellClaudeAction,
    addAction,
    startComposing,
    writeEntry,
    /**
     * What the entry form writes with (EntryTextForm `submit` and `checkSaved`), and the open outcome of the day's last
     * save when the form opens after it (`outcome`).
     */
    form: {
      submit: writeEntry,
      checkSaved,
      draft,
      ...(dayUncertain
        ? {
            outcome: {
              key: dayUncertain.key,
              state: dayUncertain.state,
            },
          }
        : {}),
    },
    /** Every day's draft, for "Continue writing" (draft-store.ts), and the open save of a day's draft by its day. */
    drafts,
    uncertain,
    checkDraft,
    resume,
    filtered,
  };
}

export type DayWrite = ReturnType<typeof useDayWrite>;

/**
 * The day's + in the room head (ui/room-head.tsx, fullscreen): the same press as `DayAddButton`, at the head's fixed
 * place. Absent when the day offers neither writing nor telling Claude.
 */
export function dayAddTool(
  write: DayWrite,
  t: JournalLabels,
  loading: boolean,
): RoomHeadButton | undefined {
  const { canWrite, tellClaudeAction, addOpen, addAction } = write;
  if (!addAction) return undefined;
  return {
    label: canWrite ? t.addEntry : t.tellClaude,
    expanded: canWrite && tellClaudeAction ? addOpen : undefined,
    controls:
      canWrite && tellClaudeAction && addOpen ? write.panelId : undefined,
    disabled: loading,
    onPress: addAction,
  };
}

/** The day's one primary on an inline card: the round ink + of the list views, 4 before ⋯. */
export function DayAddButton({
  write,
  buttonRef,
  labels: t,
  loading,
}: {
  write: DayWrite;
  buttonRef: RefObject<HTMLButtonElement | null>;
  labels: JournalLabels;
  loading: boolean;
}) {
  const { canWrite, tellClaudeAction, addOpen, addAction } = write;
  return (
    <button
      ref={buttonRef}
      type="button"
      className="sk-iconbtn sk-iconbtn--primary journal-day-add"
      aria-label={canWrite ? t.addEntry : t.tellClaude}
      title={canWrite ? t.addEntry : t.tellClaude}
      aria-expanded={canWrite && tellClaudeAction ? addOpen : undefined}
      aria-controls={
        canWrite && tellClaudeAction && addOpen ? write.panelId : undefined
      }
      aria-disabled={loading || undefined}
      onClick={() => {
        if (!loading) addAction?.();
      }}
    >
      <PlusIcon />
    </button>
  );
}

/**
 * Mounted only while open: a closed panel between the week and the content would part the strip from the
 * summary and heading that follow it (journal.css).
 */
export function DayAddPanel({
  write,
  buttonRef,
  labels: t,
}: {
  write: DayWrite;
  buttonRef: RefObject<HTMLButtonElement | null>;
  labels: JournalLabels;
}) {
  const { canWrite, tellClaudeAction, addOpen, filtered } = write;
  if (!(canWrite && tellClaudeAction && addOpen && !filtered)) return null;
  return (
    <KeyScope
      id={write.panelId}
      className="journal-add-panel"
      onEscape={() => {
        write.setAddOpen(false);
        buttonRef.current?.focus();
      }}
    >
      {/* Two real buttons, one way each: Claude asks, or the user writes. */}
      <button
        type="button"
        className="sk-btn--primary journal-add-choice"
        onClick={() => {
          write.setAddOpen(false);
          tellClaudeAction();
        }}
      >
        {t.tellClaude}
      </button>
      <button
        type="button"
        className="sk-btn--secondary journal-add-choice"
        onClick={() => {
          write.setAddOpen(false);
          write.startComposing();
        }}
      >
        {t.writeYourself}
      </button>
      <p className="journal-add-hint">{t.tellClaudeHint}</p>
    </KeyScope>
  );
}
