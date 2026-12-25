import { keptTextSync, type KeptSlot } from "@/features/mcp-apps/kept-text";

/**
 * Values kept per Task for the session, never sent to the server. They live in the document, so they outlive a room
 * change, a Back or a new view. On the phone they are also handed to its encrypted store (`slot`, see kept-text.ts), so
 * they outlive the app being closed and are erased when the pairing ends; they are then never put in the frame's session
 * storage. Where the host has no such store, the frame's session storage keeps them across a reload of the frame where it
 * allows it. `parse` checks what a store gives back; anything else is not taken.
 */
export function taskSessionStore<T>(
  prefix: string,
  slot: KeptSlot,
  parse: (value: unknown) => T | undefined,
) {
  const values = new Map<string, T | null>();
  const listeners = new Set<() => void>();
  /** The Tasks whose value was set since the last forget: what memory holds wins over what the phone's store held. */
  const changedSince = new Set<string>();
  /** Whether the phone's store is in use: the values are then kept there and not in session storage. */
  let onPhone = false;

  function notify() {
    for (const listener of listeners) listener();
  }

  function stored(taskId: string): T | undefined {
    try {
      const raw = sessionStorage.getItem(prefix + taskId);
      return raw ? parse(JSON.parse(raw)) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The values of a text the phone kept, by Task; anything that is not one is left out. */
  function valuesOf(text: string | undefined): [string, T][] {
    if (!text) return [];
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null) return [];
      return Object.entries(parsed).flatMap(([taskId, value]) => {
        const kept = parse(value);
        return kept === undefined ? [] : [[taskId, kept] as [string, T]];
      });
    } catch {
      return [];
    }
  }

  const sync = keptTextSync(slot, {
    merge: (text) => {
      const restored = valuesOf(text).filter(
        ([taskId]) => !changedSince.has(taskId),
      );
      for (const [taskId, value] of restored) values.set(taskId, value);
      if (restored.length > 0) notify();
    },
    snapshot: () => {
      const kept = [...values].filter(([, value]) => value !== null);
      return kept.length > 0 ? JSON.stringify(Object.fromEntries(kept)) : "";
    },
    attached: (next) => {
      onPhone = next !== undefined;
      if (onPhone) leaveSessionStorage();
    },
    clear: () => {
      changedSince.clear();
      const held = [...values.values()].some((value) => value !== null);
      values.clear();
      if (held) notify();
    },
  });

  /** Takes the values out of the frame's session storage, which the phone's store replaces. */
  function leaveSessionStorage() {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
      }
    } catch {
      // A frame without storage has nothing to take out.
    }
  }

  /** The Task's value, when one is kept. */
  function get(taskId: string | undefined): T | undefined {
    if (!taskId) return undefined;
    if (!values.has(taskId))
      values.set(taskId, (onPhone ? undefined : stored(taskId)) ?? null);
    return values.get(taskId) ?? undefined;
  }

  /** Keeps the Task's value, or drops it (`undefined`). */
  function set(taskId: string, value: T | undefined) {
    if (JSON.stringify(get(taskId)) === JSON.stringify(value)) return;
    values.set(taskId, value ?? null);
    changedSince.add(taskId);
    // Due also before the phone's store is in use: it is written once that store has been read.
    sync.keepSoon();
    if (!onPhone) {
      try {
        if (value)
          sessionStorage.setItem(prefix + taskId, JSON.stringify(value));
        else sessionStorage.removeItem(prefix + taskId);
      } catch {
        // A frame without storage keeps the value in the document only.
      }
    }
    notify();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  /** How many Tasks have a value, in memory or in `text`, what the phone kept: whichever has more. */
  const count = (text: string | undefined) =>
    Math.max(
      [...values.values()].filter((value) => value !== null).length,
      valuesOf(text).length,
    );

  return { get, set, subscribe, count };
}
