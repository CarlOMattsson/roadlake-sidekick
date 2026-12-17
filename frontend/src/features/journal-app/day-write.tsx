import { useCallback, useId, useState, type RefObject } from "react";
import type { JournalLabels } from "./labels";
import type { JournalFrame, JournalTransport } from "./transport";
import { KeyScope } from "../mcp-apps/ui/key-scope";
import { PlusIcon } from "../mcp-apps/ui/icons";
import type { RoomHeadButton } from "../mcp-apps/ui/room-head";
import { ownerNoon } from "../mcp-apps/app-timezone";
import { isStandInId } from "./use-queued-records";
import { dropDraft, putDraft, useJournalDrafts } from "./draft-store";
import type { DraftBinding, SaveCheck } from "./entry-write";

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
  const onDraftChange = useCallback(
    (values: { title: string; text: string }) => putDraft(day, values),
    [day],
  );
  // The form reads `initial` once, when it opens.
  const draft: DraftBinding = {
    initial: { title: dayDraft?.title ?? "", text: dayDraft?.text ?? "" },
    onChange: onDraftChange,
    onDiscard: () => dropDraft(day),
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
    values: { title: string; text: string },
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
        ...(occurredAt ? { occurred_at: occurredAt } : {}),
      },
      idempotencyKey,
    ).then(({ entry }) => {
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
   * A save whose answer never came, looked for on the server. Where the host answers get_operation_status the server is
   * asked by the save's key: recorded, unknown (never recorded, safe to send again with the same key) or still being
   * saved. Otherwise, or when that question fails, the day is read again and an entry with the written title that the
   * day did not hold before is that save (the day read names titles only, so the text itself is not compared). Found,
   * the form closes as after a save and the day shows it.
   */
  async function checkSaved(
    values: { title: string; text: string },
    idempotencyKey: string,
  ): Promise<SaveCheck> {
    const journalDate = page.journal_date;
    const before = new Set(page.entries.map((entry) => entry.id));
    const status = transport.writeStatus
      ? await transport.writeStatus(idempotencyKey).catch(() => undefined)
      : undefined;
    if (status === "unknown") return "missing";
    if (status === "in_progress") return "in_progress";
    const next = await transport.getDay(journalDate);
    const found =
      status === "recorded" ||
      next.entries.some(
        (entry) => !before.has(entry.id) && entry.title === values.title,
      );
    if (!found) return "missing";
    dropDraft(journalDate);
    if (mounted.current) {
      setComposing(false);
      setCreated("server");
      onChange({ ...frame, page: next });
    }
    return "found";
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
    /** What the entry form writes with (EntryTextForm `submit` and `checkSaved`). */
    form: { submit: writeEntry, checkSaved, draft },
    /** Every day's draft, for "Continue writing" (draft-store.ts). */
    drafts,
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
