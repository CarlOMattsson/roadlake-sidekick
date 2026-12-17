import { useEffect, useSyncExternalStore } from "react";
import type { DraftKeeper } from "../mcp-apps/room-types";
import { calendarDate } from "./dates";

/**
 * A new entry begun and not saved: one per day, so a draft on one day is never written over by a new entry on another.
 * `at` (epoch millis) is when it last changed; the newest is offered first.
 */
export type JournalDraft = {
  date: string;
  title: string;
  text: string;
  at: number;
};

/**
 * The drafts live in the page's memory for as long as the page does: they outlive a switch of room, the Mer menu and the
 * writing view closing. On the phone they are also handed to its encrypted store (`DraftKeeper`), so they outlive the
 * app being closed. They are never put in localStorage, sessionStorage or a log: the text is the owner's own words.
 *
 * The store is written only after it has been read once and its drafts merged with memory, so a failed read never lets
 * a write replace what it holds; one write is in flight at a time, so a later state is never overwritten by an earlier
 * one; a write that fails stays due and is tried again at the next change or when the page is hidden or shown. When the
 * pairing ends, or the store in use changes, memory is emptied and nothing of the old pairing is written again.
 */
let drafts: readonly JournalDraft[] = [];
const listeners = new Set<() => void>();
let keeper: DraftKeeper | undefined;
/** The keeper whose drafts have been read and merged into memory; until then nothing is written to it. */
let loaded: DraftKeeper | undefined;
let reading = false;
/** Whether memory holds a change the store does not have yet, and whether a write of it is in flight. */
let due = false;
let writing = false;
/** Changes at every forget: a read or write begun before it is ignored when it ends. */
let epoch = 0;
let stopEnded: (() => void) | undefined;
let listening = false;
let pending: ReturnType<typeof setTimeout> | undefined;
/** How long typing may go on before the phone's store is written; a hidden page writes at once. */
const KEEP_DELAY_MS = 400;

function changed(next: readonly JournalDraft[]) {
  drafts = next;
  for (const listener of listeners) listener();
}

function clearTimer() {
  if (pending !== undefined) clearTimeout(pending);
  pending = undefined;
}

/** Empties memory and stops every read and write under way: the pairing ended, or the store changed. */
function forget() {
  epoch += 1;
  clearTimer();
  due = false;
  loaded = undefined;
  if (drafts.length > 0) changed([]);
}

/** Reads the store once and merges it under memory (a day's draft in memory wins); a failure is tried again later. */
function load(target: DraftKeeper) {
  if (loaded === target || reading) return;
  reading = true;
  const at = epoch;
  target
    .read()
    .then(
      (text) => {
        if (at !== epoch || keeper !== target) return;
        const kept = draftsOf(text).filter(
          (draft) => !drafts.some((held) => held.date === draft.date),
        );
        if (kept.length > 0) changed([...drafts, ...kept]);
        loaded = target;
      },
      () => undefined,
    )
    .finally(() => {
      reading = false;
      // Read and merged: what memory held before the read can be written now.
      if (at === epoch && loaded === target) void write();
    });
}

/** Writes memory to the store when a write is due, once it has been read, and never two writes at a time. */
async function write() {
  const target = keeper;
  if (!target || !due || writing) return;
  if (loaded !== target) return load(target);
  writing = true;
  due = false;
  const at = epoch;
  let kept = false;
  try {
    kept = await target.keep(drafts.length > 0 ? JSON.stringify(drafts) : "");
  } catch {
    kept = false;
  }
  writing = false;
  if (at !== epoch) return;
  // Not kept: still due, tried again at the next change or visibility change. Kept with more typed since: write it.
  if (!kept) due = true;
  else if (due) void write();
}

/** Writes what is due now, without waiting for typing to pause. */
function flush() {
  clearTimer();
  void write();
}

function keepSoon() {
  due = true;
  if (!keeper) return;
  clearTimer();
  pending = setTimeout(flush, KEEP_DELAY_MS);
}

/** The page went to the background (another app, the screen locked) or came back: what is due is written. */
function onVisibility() {
  flush();
}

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
      typeof item.at === "number"
    );
  });
}

/** Takes the store into use (or none): another store than the one in use, or none after one, empties memory first. */
function useKeeper(next: DraftKeeper | undefined) {
  useEffect(() => {
    if (next !== keeper) {
      if (keeper) forget();
      stopEnded?.();
      stopEnded = next?.onEnded?.(forget);
      keeper = next;
    }
    if (!next) return undefined;
    if (!listening) {
      listening = true;
      document.addEventListener("visibilitychange", onVisibility);
    }
    load(next);
    return flush;
  }, [next]);
}

/** Sets the draft of `date`; an empty title and text removes it, as there is nothing to come back to. */
export function putDraft(
  date: string,
  values: { title: string; text: string },
) {
  const held = drafts.find((draft) => draft.date === date);
  if (held && held.title === values.title && held.text === values.text) return;
  const rest = drafts.filter((draft) => draft.date !== date);
  const empty = values.title.trim() === "" && values.text.trim() === "";
  if (empty && rest.length === drafts.length) return;
  changed(empty ? rest : [...rest, { date, ...values, at: Date.now() }]);
  keepSoon();
}

/** Removes the draft of `date` at once: it was saved, or the owner discarded it. */
export function dropDraft(date: string) {
  if (!drafts.some((draft) => draft.date === date)) return;
  changed(drafts.filter((draft) => draft.date !== date));
  due = true;
  flush();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * The drafts, newest first, for the room to offer "Continue writing" and to fill the form it opens. `store` is the
 * phone's encrypted store when the host has one (transport `offline.journalDrafts`).
 */
export function useJournalDrafts(store?: DraftKeeper): readonly JournalDraft[] {
  useKeeper(store);
  return useSyncExternalStore(subscribe, () => drafts);
}

/** The newest draft first. */
export function newestFirst(list: readonly JournalDraft[]): JournalDraft[] {
  return [...list].sort((a, b) => b.at - a.at);
}

/** Forgets every draft in memory and the store in use; for tests. */
export function resetDraftsForTest() {
  forget();
  stopEnded?.();
  stopEnded = undefined;
  keeper = undefined;
  writing = false;
  reading = false;
}
