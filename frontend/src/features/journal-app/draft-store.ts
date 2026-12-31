import { useEffect, useSyncExternalStore } from "react";
import { keptTextSync } from "../mcp-apps/kept-text";
import type { TextKeeper } from "../mcp-apps/room-types";
import { calendarDate } from "./dates";

/**
 * A new entry begun and not saved: one per day, so a draft on one day is never written over by a new entry on another.
 * `at` (epoch millis) is when it last changed; the newest is offered first.
 */
export type JournalDraft = EntryValues & {
  date: string;
  at: number;
};

/** What the form of a new entry holds: the words and, only when chosen, that the entry is kept out of memory. */
export type EntryValues = {
  title: string;
  text: string;
  memoryExcluded?: boolean;
};

/**
 * The drafts live in the page's memory for as long as the page does: they outlive a switch of room, the Mer menu and the
 * writing view closing. On the phone they are also handed to its encrypted store (`TextKeeper`, see kept-text.ts), so
 * they outlive the app being closed. They are never put in localStorage, sessionStorage or a log: the text is the owner's
 * own words.
 */
let drafts: readonly JournalDraft[] = [];
const listeners = new Set<() => void>();

function changed(next: readonly JournalDraft[]) {
  drafts = next;
  for (const listener of listeners) listener();
}

const sync = keptTextSync("journal-drafts", {
  // A day's draft in memory wins over the one the store held.
  merge: (text) => {
    const kept = draftsOf(text).filter(
      (draft) => !drafts.some((held) => held.date === draft.date),
    );
    if (kept.length > 0) changed([...drafts, ...kept]);
  },
  snapshot: () => (drafts.length > 0 ? JSON.stringify(drafts) : ""),
  clear: () => {
    if (drafts.length > 0) changed([]);
  },
});

/** The drafts in a text the phone kept; anything that is not one is left out. */
export function draftsOf(text: string | undefined): JournalDraft[] {
  if (!text) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: unknown[] = parsed;
  return items.filter((value): value is JournalDraft => {
    if (typeof value !== "object" || value === null) return false;
    const item = value as Partial<Record<keyof JournalDraft, unknown>>;
    return (
      typeof item.date === "string" &&
      calendarDate.test(item.date) &&
      typeof item.title === "string" &&
      typeof item.text === "string" &&
      typeof item.at === "number" &&
      (item.memoryExcluded === undefined ||
        typeof item.memoryExcluded === "boolean")
    );
  });
}

/** Whether a title or a text is begun. A draft without either holds only the choice to stay out of memory. */
export const hasWords = ({ title, text }: EntryValues) =>
  title.trim() !== "" || text.trim() !== "";

/** How many days hold words, in memory or in `text`, what the phone kept: whichever has more. */
export const journalDraftCount = (text: string | undefined) =>
  Math.max(
    drafts.filter(hasWords).length,
    draftsOf(text).filter(hasWords).length,
  );

/** Takes the store into use (or none): another store than the one in use, or none after one, empties memory first. */
function useKeeper(next: TextKeeper | undefined) {
  useEffect(() => sync.attach(next), [next]);
}

/** Sets the draft of `date`; without words and with the entry left in memory there is nothing to keep. */
export function putDraft(date: string, values: EntryValues) {
  const held = drafts.find((draft) => draft.date === date);
  if (
    held &&
    held.title === values.title &&
    held.text === values.text &&
    !held.memoryExcluded === !values.memoryExcluded
  )
    return;
  const rest = drafts.filter((draft) => draft.date !== date);
  const empty = !hasWords(values) && !values.memoryExcluded;
  if (empty && rest.length === drafts.length) return;
  changed(empty ? rest : [...rest, { date, ...values, at: Date.now() }]);
  sync.keepSoon();
}

/** Removes the draft of `date` at once: it was saved, or the owner discarded it. */
export function dropDraft(date: string) {
  if (!drafts.some((draft) => draft.date === date)) return;
  changed(drafts.filter((draft) => draft.date !== date));
  sync.keepNow();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * The drafts, newest first, for the room to offer "Continue writing" and to fill the form it opens. `store` is the
 * phone's encrypted store when the host has one (transport `offline.journalDrafts`).
 */
export function useJournalDrafts(store?: TextKeeper): readonly JournalDraft[] {
  useKeeper(store);
  return useSyncExternalStore(subscribe, () => drafts);
}

/** The newest draft first. */
export function newestFirst(list: readonly JournalDraft[]): JournalDraft[] {
  return [...list].sort((a, b) => b.at - a.at);
}

/** Forgets every draft in memory and the store in use; for tests. */
export function resetDraftsForTest() {
  sync.reset();
}
