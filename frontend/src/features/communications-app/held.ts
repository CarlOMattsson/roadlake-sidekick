/**
 * What the owner is writing about a matter and has not saved, by matter, for as long as the app runs. A view comes and
 * goes (the matter over its draft, a turned phone, another matter, another room); what is written stays until the owner
 * saves it, cancels it or puts it aside. It is the owner's text about other people: never stored, and forgotten when the
 * pairing ends.
 */
const stores: Map<string, unknown>[] = [];
const listeners = new Set<() => void>();

const tell = () => {
  for (const listener of [...listeners]) listener();
};

export function subscribeHeld(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function heldByMatter<T>() {
  const held = new Map<string, T>();
  stores.push(held);
  return {
    get: (itemId: string | undefined) =>
      itemId === undefined ? undefined : held.get(itemId),
    /** Undefined forgets what was held. */
    set(itemId: string, value: T | undefined) {
      if (held.get(itemId) === value) return;
      if (value === undefined) held.delete(itemId);
      else held.set(itemId, value);
      tell();
    },
  };
}

export function forgetHeld() {
  for (const held of stores) held.clear();
  tell();
}
