import type { TextKeeper } from "./room-types";

/**
 * The places the phone keeps text for the page, encrypted (the plugin's `readText` and `keepText`). A slot's name is its
 * file on the phone, so an existing slot is never renamed.
 */
export type KeptSlot =
  "journal-drafts" | "uncertain-writes" | "plan-reviews" | "plan-drafts";

/** How a piece of page state is held in memory, so that it can also be kept in a slot. */
export type KeptTextHooks = {
  /** Takes what the store held into memory once it has been read; what memory already holds wins. */
  merge: (text: string | undefined) => void;
  /** Memory as one text for the store; empty when there is nothing to keep, which erases it. */
  snapshot: () => string;
  /** Empties memory: the pairing ended, or another store is taken into use. Must not ask to be kept. */
  clear: () => void;
  /** Called when another store than the one in use is taken into use, or none after one, after memory was emptied. */
  attached?: (next: TextKeeper | undefined) => void;
  /** How long a change may wait before it is written (default 400 ms); a hidden page writes at once. */
  delayMs?: number;
};

export type KeptTextSync = {
  /**
   * Takes the store into use (or none): another store than the one in use, or none after one, empties memory first.
   * Returns what to call when the owner of the store lets go of it (a write that is due is made), or nothing without one.
   */
  attach: (next: TextKeeper | undefined) => (() => void) | undefined;
  /** Memory holds a change the store does not have: it is written soon. */
  keepSoon: () => void;
  /** Memory holds a change that must reach the store now. */
  keepNow: () => void;
  /** Empties memory and stops every read and write under way; nothing of what was kept is written again. */
  forget: () => void;
  /** Forgets, and lets go of the store; for tests. */
  reset: () => void;
};

const DEFAULT_DELAY_MS = 400;

const syncs = new Map<KeptSlot, KeptTextSync>();
/** The stores the phone offered; a state that begins later is given its own at once. */
let offered: Partial<Record<KeptSlot, TextKeeper>> = {};

/**
 * Keeps one piece of page state in the phone's encrypted store (a `TextKeeper`), as the journal's unsaved drafts are.
 * The state lives in memory for as long as the page does; the store lets it outlive the app being closed. Nothing of it is
 * put in localStorage, sessionStorage or a log.
 *
 * The store is written only after it has been read once and its text merged with memory, so a failed read never lets a
 * write replace what it holds; one write is in flight at a time, so a later state is never overwritten by an earlier one;
 * a write that fails stays due and is tried again at the next change or when the page is hidden or shown. When the
 * pairing ends, or the store in use changes, memory is emptied and nothing of the old pairing is written again.
 */
export function keptTextSync(
  slot: KeptSlot,
  hooks: KeptTextHooks,
): KeptTextSync {
  let keeper: TextKeeper | undefined;
  /** The keeper whose text has been read and merged into memory; until then nothing is written to it. */
  let loaded: TextKeeper | undefined;
  let reading = false;
  /** Whether memory holds a change the store does not have yet, and whether a write of it is in flight. */
  let due = false;
  let writing = false;
  /** Changes at every forget: a read or write begun before it is ignored when it ends. */
  let epoch = 0;
  let stopEnded: (() => void) | undefined;
  let listening = false;
  let pending: ReturnType<typeof setTimeout> | undefined;

  function clearTimer() {
    if (pending !== undefined) clearTimeout(pending);
    pending = undefined;
  }

  function forget() {
    epoch += 1;
    clearTimer();
    due = false;
    loaded = undefined;
    hooks.clear();
  }

  /** Reads the store once and merges it under memory; a failure is tried again later. */
  function load(target: TextKeeper) {
    if (loaded === target || reading) return;
    reading = true;
    const at = epoch;
    target
      .read()
      .then(
        (text) => {
          if (at !== epoch || keeper !== target) return;
          hooks.merge(text);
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
      kept = await target.keep(hooks.snapshot());
    } catch {
      kept = false;
    }
    writing = false;
    if (at !== epoch) return;
    // Not kept: still due, tried again at the next change or visibility change. Kept with more changed since: write it.
    if (!kept) due = true;
    else if (due) void write();
  }

  /** Writes what is due now, and reads the store if that has not worked yet. */
  function flush() {
    clearTimer();
    if (keeper && loaded !== keeper) load(keeper);
    void write();
  }

  function keepNow() {
    due = true;
    if (keeper) flush();
  }

  function keepSoon() {
    due = true;
    if (!keeper) return;
    clearTimer();
    pending = setTimeout(flush, hooks.delayMs ?? DEFAULT_DELAY_MS);
  }

  function attach(next: TextKeeper | undefined) {
    if (next !== keeper) {
      if (keeper) forget();
      stopEnded?.();
      stopEnded = next?.onEnded?.(forget);
      keeper = next;
      hooks.attached?.(next);
    }
    if (!next) return undefined;
    if (!listening) {
      listening = true;
      // The page went to the background (another app, the screen locked) or came back: what is due is written.
      document.addEventListener("visibilitychange", flush);
    }
    load(next);
    return flush;
  }

  function reset() {
    forget();
    stopEnded?.();
    stopEnded = undefined;
    if (keeper) hooks.attached?.(undefined);
    keeper = undefined;
    writing = false;
    reading = false;
    if (listening) document.removeEventListener("visibilitychange", flush);
    listening = false;
  }

  const sync: KeptTextSync = { attach, keepSoon, keepNow, forget, reset };
  syncs.set(slot, sync);
  const given = offered[slot];
  if (given) attach(given);
  return sync;
}

/**
 * Hands the phone's stores to every state kept in a slot, those that exist now and those that begin later. The page
 * calls it once, where it knows the phone it runs on has such stores; a page in a host without them never does, and its
 * state stays in memory (and wherever it kept itself before).
 */
export function offerTextKeepers(
  keepers: Partial<Record<KeptSlot, TextKeeper>>,
) {
  offered = keepers;
  for (const [slot, keeper] of Object.entries(keepers))
    syncs.get(slot as KeptSlot)?.attach(keeper);
}

/** Lets go of every store and forgets every state kept in a slot; for tests. */
export function resetKeptTextsForTest() {
  offered = {};
  for (const sync of syncs.values()) sync.reset();
}
