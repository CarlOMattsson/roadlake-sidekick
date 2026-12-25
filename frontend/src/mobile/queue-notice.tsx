/**
 * What the phone could not send of what the user did without a network: a write that waited longer than seven days, or
 * that the server refused. They stand in a card headed with `failed`, each as a short line (the names, or what was
 * written and its title, then `expired` or `rejected`), with the way out: `retry` puts it back in the outbox, `remove`
 * removes it; for a Task, Project or journal entry the words the user wrote stay on the line, with `copy` to take them
 * away, so they are never lost with the write. Nothing the user queued disappears unseen. Drawn over the rooms (it is
 * the phone's own, like the push note), only while something failed or a link saved to the library waits for the network
 * (the library has no room that could draw it as waiting, so it is told here, with its title). A refused read draws
 * nothing; a refused retry or remove says so on its line and leaves it where it is.
 *
 * A purchase is named by its item, and its line leads to the list the item is on (`onShowItem`). While the item's own row is
 * on screen and tells of it (`shownElsewhere`), the card leaves it out: one thing to settle is told in one place.
 */
import { useCallback, useEffect, useId, useState } from "react";

import { MemoryChip } from "@/features/journal-app/entry-memory";
import { memoryLabelsFor } from "@/features/journal-app/memory-labels";
import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { useRead } from "@/features/mcp-apps/ui/use-read";
import type {
  FailedWrite,
  QueuedRecordWrite,
  SidekickNativePlugin,
} from "./sidekick-native";
import "./queue-notice.css";

export type QueueNoticeLabels = {
  /** The heading of the card: what kind of writes these are. */
  failed: string;
  /** What an add of items without a name reads as. */
  items: string;
  /** The names of the first items, then how many more (the names, then the count of the rest). */
  more: (names: string, count: number) => string;
  /** A purchase, by the state it asked for; with the item's name when the phone has it. */
  bought: string;
  putBack: string;
  boughtNamed: (name: string) => string;
  putBackNamed: (name: string) => string;
  /** What a record write was, before its title. */
  createTask: string;
  updateTask: string;
  updateProject: string;
  writeJournal: string;
  updateJournal: string;
  /** A link or text saved to the library from the share sheet. */
  captureLibrary: string;
  /** The heading over what waits for the network (the library saves): they are sent when there is one. */
  waiting: string;
  /** Puts the words the user wrote on the clipboard, and says so when it did. */
  copy: string;
  copied: string;
  /** Why, in a sentence of its own. Ends with a full stop (designsystem §1.6). */
  expired: string;
  rejected: string;
  /** After `rejected`, for a new journal entry that is to be kept out of memory: a server from before the choice refuses it. */
  keptOut: string;
  retry: string;
  remove: string;
  /** For a purchase: opens the list the item is on, and settles it with the item as it is. */
  showItem: string;
  leave: string;
  /** The retry or remove was refused. */
  actionFailed: string;
  /** The phone answered, but the write was not put back in the queue (it was gone, or too old to send safely). */
  notRetried: string;
  /** The phone answered, but the write was not removed (it was already gone, or the queue could not be saved). */
  notRemoved: string;
};

export const queueNoticeLabelsSv: QueueNoticeLabels = {
  failed: "Det här skickades inte",
  items: "varor",
  more: (names, count) => `${names} och ${count} till`,
  bought: "Köp av en vara",
  putBack: "En vara som lades tillbaka på listan",
  boughtNamed: (name) => `Köpt: ${name}`,
  putBackNamed: (name) => `Tillbaka på listan: ${name}`,
  createTask: "Ny uppgift",
  updateTask: "Ändrad uppgift",
  updateProject: "Ändrat projekt",
  writeJournal: "Ny dagboksanteckning",
  updateJournal: "Ändrad dagboksanteckning",
  captureLibrary: "Till biblioteket",
  waiting: "Väntar på nätet",
  copy: "Kopiera texten",
  copied: "Kopierad.",
  expired: "Den låg i kön i över 7 dagar.",
  rejected: "Servern tog inte emot den.",
  keptOut: "Är servern äldre än appen, uppdatera den och försök igen.",
  retry: "Försök igen",
  remove: "Ta bort",
  showItem: "Visa på listan",
  leave: "Låt vara",
  actionFailed: "Det gick inte. Försök igen om en stund.",
  notRetried:
    "Den kunde inte läggas i kön igen. Ta bort den och lägg till på nytt.",
  notRemoved: "Den kunde inte tas bort. Försök igen om en stund.",
};

export const queueNoticeLabelsEn: QueueNoticeLabels = {
  failed: "These weren’t sent",
  items: "items",
  more: (names, count) => `${names} and ${count} more`,
  bought: "Marking an item as bought",
  putBack: "Putting an item back on the list",
  boughtNamed: (name) => `Bought: ${name}`,
  putBackNamed: (name) => `Back on the list: ${name}`,
  createTask: "New task",
  updateTask: "Edited task",
  updateProject: "Edited project",
  writeJournal: "New journal entry",
  updateJournal: "Edited journal entry",
  captureLibrary: "To the library",
  waiting: "Waiting for a network",
  copy: "Copy the text",
  copied: "Copied.",
  expired: "It waited in the queue for over 7 days.",
  rejected: "The server didn’t accept it.",
  keptOut: "If the server is older than the app, update it and try again.",
  retry: "Try again",
  remove: "Remove",
  showItem: "Show on the list",
  leave: "Leave it",
  actionFailed: "That didn’t work. Try again in a moment.",
  notRetried:
    "It couldn’t be put back in the queue. Remove it and add it again.",
  notRemoved: "It couldn’t be removed. Try again in a moment.",
};

export function queueNoticeLabelsFor(locale: AppLocale): QueueNoticeLabels {
  return locale === "en" ? queueNoticeLabelsEn : queueNoticeLabelsSv;
}

/** At most this many names are listed; the rest are counted. */
const NAMES_SHOWN = 3;

function nameOf(item: Record<string, unknown>): string | undefined {
  return typeof item.name === "string" && item.name.trim() !== ""
    ? item.name.trim()
    : undefined;
}

function recordLabel(
  kind: Exclude<FailedWrite["kind"], "add" | "purchase">,
  labels: QueueNoticeLabels,
): string {
  switch (kind) {
    case "create_task":
      return labels.createTask;
    case "update_task":
      return labels.updateTask;
    case "update_project":
      return labels.updateProject;
    case "write_journal_entry":
      return labels.writeJournal;
    case "update_journal_entry":
      return labels.updateJournal;
    case "capture_to_library":
      return labels.captureLibrary;
  }
}

/** What the write was, in the user's words: the names of the added items, or the purchase. */
export function describeWrite(
  write: FailedWrite,
  labels: QueueNoticeLabels,
): string {
  if (write.kind === "purchase") {
    if (write.title)
      return (write.purchased ? labels.boughtNamed : labels.putBackNamed)(
        write.title,
      );
    return write.purchased ? labels.bought : labels.putBack;
  }
  if (write.kind !== "add") {
    const what = recordLabel(write.kind, labels);
    return write.title ? `${what}: ${write.title}` : what;
  }
  const names = (write.items ?? []).flatMap((item) => nameOf(item) ?? []);
  if (names.length === 0) return labels.items;
  if (names.length <= NAMES_SHOWN) return names.join(", ");
  return labels.more(
    names.slice(0, NAMES_SHOWN).join(", "),
    names.length - NAMES_SHOWN,
  );
}

/**
 * A refused purchase or edit was written against a version that has since changed, or names something that is gone, so
 * sending it again would be refused again: it can only be removed (a refused Task, Project or journal entry has its words
 * on the line to copy). So can a write whose key is older than the server's idempotency window: sent again
 * it would be a new write (a second add). Everything else can be tried again, and so can a refused new entry that was to
 * be kept out of memory: an updated server takes the same request.
 */
function canRetry(write: FailedWrite): boolean {
  if (write.retryable === false) return false;
  if (write.memoryExcluded) return true;
  return !(write.kind !== "add" && write.reason === "rejected");
}

export type QueueNoticeProps = {
  native: Pick<
    SidekickNativePlugin,
    "queuedWrites" | "retryQueuedWrite" | "removeQueuedWrite" | "addListener"
  >;
  locale: AppLocale;
  /** Changes when the app comes back to the foreground: a run of the outbox may have ended meanwhile. */
  refreshKey: number;
  /** The keys of the failed writes a room on screen tells of itself. */
  shownElsewhere?: ReadonlySet<string>;
  /** Opens the shopping list `listId`, where the item's row tells of its refused purchase. */
  onShowItem?: (listId: string) => void;
  /**
   * A write was put back in the queue or removed here: the phone tells no one of it, so whoever shows or counts the
   * queue has to be told.
   */
  onChanged?: () => void;
};

export function QueueNotice({
  native,
  locale,
  refreshKey,
  shownElsewhere,
  onShowItem,
  onChanged,
}: QueueNoticeProps) {
  const headingId = useId();
  const [busy, setBusy] = useState<string | undefined>();
  const [refused, setRefused] = useState<
    { key: string; message: keyof QueueNoticeLabels } | undefined
  >();
  const [tick, setTick] = useState(0);
  // The write whose words were last put on the clipboard.
  const [copied, setCopied] = useState<string | undefined>();

  // A run of the outbox ending (it may have refused something) reads again.
  useEffect(() => {
    const handle = native.addListener("queueChanged", () =>
      setTick((n) => n + 1),
    );
    return () => {
      void handle.then((h) => h.remove()).catch(() => undefined);
    };
  }, [native]);

  // Both counters only count up, so the sum changes whenever either does. A refused read draws nothing.
  const readQueue = useCallback(() => native.queuedWrites(), [native]);
  const [queue] = useRead(readQueue, refreshKey + tick);
  const failed: FailedWrite[] =
    queue.phase === "ready"
      ? (queue.value.failed ?? []).filter(
          (write) => !shownElsewhere?.has(write.key),
        )
      : [];
  // Saves to the library that wait for the network: no room draws them, so they are told here.
  const waiting: QueuedRecordWrite[] =
    queue.phase === "ready"
      ? (queue.value.records ?? []).filter(
          (record) => record.kind === "capture_to_library",
        )
      : [];

  /**
   * Runs a retry or a remove. The plugin answers `done: false` when it did not do it (the write was gone, too old to
   * send safely, or the queue could not be saved): that is said on the line too, then the list is read again.
   */
  const perform = useCallback(
    (
      key: string,
      run: () => Promise<boolean>,
      notDone: "notRetried" | "notRemoved",
    ) => {
      setBusy(key);
      setRefused(undefined);
      run().then(
        (done) => {
          setBusy(undefined);
          if (!done) setRefused({ key, message: notDone });
          setTick((n) => n + 1);
          onChanged?.();
        },
        () => {
          setBusy(undefined);
          setRefused({ key, message: "actionFailed" });
        },
      );
    },
    [onChanged],
  );

  /** Puts the words of a failed record write on the clipboard; the line says so only when it worked. */
  const copy = useCallback((write: FailedWrite) => {
    const words = [write.title, write.text].filter(Boolean).join("\n\n");
    navigator.clipboard?.writeText(words).then(
      () => setCopied(write.key),
      () => undefined,
    );
  }, []);

  if (failed.length === 0 && waiting.length === 0) return null;
  const labels = queueNoticeLabelsFor(locale);
  return (
    <div className="mobile-queue-notice" lang={locale} role="status">
      {waiting.length > 0 ? (
        <>
          <p
            id={`${headingId}-waiting`}
            className="mobile-queue-notice__heading"
          >
            {labels.waiting}
          </p>
          <ul
            className="mobile-queue-notice__list"
            aria-labelledby={`${headingId}-waiting`}
          >
            {waiting.map((write) => {
              const title =
                typeof write.body.title === "string"
                  ? write.body.title.trim()
                  : "";
              return (
                <li key={write.key} className="mobile-queue-notice__row">
                  <p className="mobile-queue-notice__text">
                    {title
                      ? `${labels.captureLibrary}: ${title}.`
                      : `${labels.captureLibrary}.`}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {failed.length > 0 ? (
        <>
          <p id={headingId} className="mobile-queue-notice__heading">
            {labels.failed}
          </p>
          <ul className="mobile-queue-notice__list" aria-labelledby={headingId}>
            {failed.map((write) => {
              const what = describeWrite(write, labels);
              const { listId } = write;
              const remove =
                write.kind === "purchase" ? labels.leave : labels.remove;
              return (
                <li key={write.key} className="mobile-queue-notice__row">
                  <p className="mobile-queue-notice__text">
                    {what}.{" "}
                    {write.reason === "expired"
                      ? labels.expired
                      : labels.rejected}
                    {write.memoryExcluded && write.reason === "rejected"
                      ? ` ${labels.keptOut}`
                      : null}
                  </p>
                  {write.memoryExcluded ? (
                    <MemoryChip labels={memoryLabelsFor(locale)} />
                  ) : null}
                  {write.text ? (
                    <p className="mobile-queue-notice__written">{write.text}</p>
                  ) : null}
                  {copied === write.key ? (
                    <p role="status" className="mobile-queue-notice__text">
                      {labels.copied}
                    </p>
                  ) : null}
                  {refused?.key === write.key ? (
                    <p role="alert" className="mobile-queue-notice__text">
                      {labels[refused.message] as string}
                    </p>
                  ) : null}
                  <div className="mobile-queue-notice__actions">
                    {write.kind === "purchase" && listId && onShowItem ? (
                      <Button
                        variant="quiet"
                        aria-label={`${labels.showItem}: ${what}`}
                        onClick={() => onShowItem(listId)}
                      >
                        {labels.showItem}
                      </Button>
                    ) : null}
                    {write.kind !== "purchase" &&
                    (write.text || write.title) ? (
                      <Button
                        variant="quiet"
                        aria-label={`${labels.copy}: ${what}`}
                        onClick={() => copy(write)}
                      >
                        {labels.copy}
                      </Button>
                    ) : null}
                    {canRetry(write) ? (
                      <Button
                        variant="quiet"
                        disabled={busy === write.key}
                        aria-label={`${labels.retry}: ${what}`}
                        onClick={() =>
                          perform(
                            write.key,
                            () =>
                              native
                                .retryQueuedWrite({ key: write.key })
                                .then((result) => result.retried === true),
                            "notRetried",
                          )
                        }
                      >
                        {labels.retry}
                      </Button>
                    ) : null}
                    <Button
                      variant="quiet"
                      disabled={busy === write.key}
                      aria-label={`${remove}: ${what}`}
                      onClick={() =>
                        perform(
                          write.key,
                          () =>
                            native
                              .removeQueuedWrite({ key: write.key })
                              .then((result) => result.removed === true),
                          "notRemoved",
                        )
                      }
                    >
                      {remove}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
