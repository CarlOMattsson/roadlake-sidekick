import { useMemo, useSyncExternalStore } from "react";
import type { OperationName, Settled } from "./operation-status";

/**
 * What is known of a write whose answer never came:
 * - `unknown`: it may or may not have been recorded; nothing more is sent for the object until a check tells.
 * - `in_progress`: the server is still handling it; the owner checks again in a moment.
 * - `not_done`: the server holds nothing under its key, so a new write of the object is safe.
 */
export type UncertainState = "unknown" | "in_progress" | "not_done";

/**
 * A write whose outcome is open, kept by what it was about so every view of that object says the same thing and offers
 * the same next step: Check status, never a second write.
 */
export type UncertainWrite = {
  operation: OperationName;
  /** The idempotency key the write was sent with: the status question names it. */
  key: string;
  /** What the write was about: the day of a new journal entry, the matter of a decision on its reply. */
  object: string;
  /** Which write of the operation it was (a decision: "approve"), for the words. */
  action?: string;
  /** How the object read when the write went out (its id and version): a later read that is newer settles the write. */
  mark?: string;
  /** Ids the object's list held before the write, so a read can tell a new record from an old one. */
  before?: readonly string[];
  /** What the owner named the record (a new entry's title): its row says it, and a read looks for it. */
  title?: string;
  /** When the write went out (epoch millis): a read that is to say it was not made starts a few seconds after. */
  at: number;
  state: UncertainState;
  /** A check is under way. */
  checking: boolean;
  /** The last check could not be made: the outcome is as open as before. */
  checkFailed: boolean;
};

/**
 * The open writes live in the page's memory, as the journal's unsaved drafts do (journal-app/draft-store.ts): they
 * outlive a switch of room and a view closing, so a matter or a day opened again elsewhere still knows. They are never
 * stored or logged, and they are forgotten when the phone's pairing ends (`forgetAllWrites`).
 */
let writes: readonly UncertainWrite[] = [];
const listeners = new Set<() => void>();

function changed(next: readonly UncertainWrite[]) {
  writes = next;
  for (const listener of listeners) listener();
}

function same(write: UncertainWrite, operation: OperationName, object: string) {
  return write.operation === operation && write.object === object;
}

function update(
  operation: OperationName,
  object: string,
  key: string,
  change: Partial<Pick<UncertainWrite, "state" | "checking" | "checkFailed">>,
) {
  changed(
    writes.map((write) =>
      same(write, operation, object) && write.key === key
        ? { ...write, ...change }
        : write,
    ),
  );
}

/** Keeps a write whose answer never came; it takes the place of an earlier one about the same object. */
export function rememberUncertain(
  write: Pick<
    UncertainWrite,
    "operation" | "key" | "object" | "action" | "mark" | "before" | "title"
  >,
) {
  changed([
    ...writes.filter((held) => !same(held, write.operation, write.object)),
    {
      ...write,
      at: Date.now(),
      state: "unknown",
      checking: false,
      checkFailed: false,
    },
  ]);
}

/** Forgets every open write: the pairing they belong to ended. */
export function forgetAllWrites() {
  if (writes.length > 0) changed([]);
}

/**
 * How long after a write a read must start before it may say the write was not made: a write the server or the phone
 * is still handling, or a read already on its way when the write went out, must not read as "not done".
 */
const READ_AFTER_MS = 3000;
let readAfterMs = READ_AFTER_MS;

/** Waits until a read about `write` may say it was not made. */
export function readAfterWrite(write: UncertainWrite): Promise<void> {
  const wait = write.at + readAfterMs - Date.now();
  return wait > 0
    ? new Promise((resolve) => setTimeout(resolve, wait))
    : Promise.resolve();
}

/** Forgets the object's open write: it went through, a new write of it did, or what it was about is gone. */
export function forgetWrite(operation: OperationName, object: string) {
  if (!writes.some((write) => same(write, operation, object))) return;
  changed(writes.filter((write) => !same(write, operation, object)));
}

/** The object's open write, if any. */
export function uncertainWrite(
  operation: OperationName,
  object: string | undefined,
): UncertainWrite | undefined {
  return object === undefined
    ? undefined
    : writes.find((write) => same(write, operation, object));
}

/** Whether the object takes no further write now: its last one may have been recorded. */
export function holdsWrites(write: UncertainWrite | undefined): boolean {
  return write !== undefined && write.state !== "not_done";
}

/**
 * Asks about the object's open write and keeps what was found: `recorded` forgets it, `not_done` and `in_progress` are
 * kept, and a check that cannot be made keeps the outcome open (`failed`). `resolve` is the room's own question (the
 * server by the key, or a read of the object where the host has no such question). One check at a time; `none` when
 * there is nothing to check or a check is already under way.
 */
export async function checkUncertain(
  operation: OperationName,
  object: string,
  resolve: (write: UncertainWrite) => Promise<Settled>,
): Promise<Settled | "failed" | "none"> {
  const held = uncertainWrite(operation, object);
  if (!held || held.checking) return "none";
  const { key } = held;
  update(operation, object, key, { checking: true, checkFailed: false });
  let found: Settled;
  try {
    found = await resolve(held);
  } catch {
    update(operation, object, key, { checking: false, checkFailed: true });
    return "failed";
  }
  settleWrite(operation, object, key, found);
  return found;
}

/** What a check or a read of the object found about the write sent with `key`; a newer write is left as it is. */
export function settleWrite(
  operation: OperationName,
  object: string,
  key: string,
  found: Settled,
) {
  const held = uncertainWrite(operation, object);
  if (held?.key !== key) return;
  if (found === "recorded") forgetWrite(operation, object);
  else update(operation, object, key, { state: found, checking: false });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The object's open write, kept up to date. */
export function useUncertainWrite(
  operation: OperationName,
  object: string | undefined,
): UncertainWrite | undefined {
  return useSyncExternalStore(subscribe, () =>
    uncertainWrite(operation, object),
  );
}

/** Every open write of an operation by its object, kept up to date: for a list that marks its rows. */
export function useUncertainWrites(
  operation: OperationName,
): ReadonlyMap<string, UncertainWrite> {
  const all = useSyncExternalStore(subscribe, () => writes);
  return useMemo(
    () =>
      new Map(
        all
          .filter((write) => write.operation === operation)
          .map((write) => [write.object, write]),
      ),
    [all, operation],
  );
}

/** Forgets every open write, and sets how long a read waits after a write (none unless a test asks); for tests. */
export function resetUncertainWritesForTest(readAfter = 0) {
  changed([]);
  readAfterMs = readAfter;
}
