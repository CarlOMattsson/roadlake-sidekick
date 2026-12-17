/**
 * Values kept per Task for the session, never sent to the server. They live in the document, so they outlive a room
 * change, a Back or a new view, and in the frame's session storage where the host allows it, so a reload of the frame
 * (the phone's app brought back) keeps them too. `parse` checks what storage gives back; anything else is not taken.
 */
export function taskSessionStore<T>(
  prefix: string,
  parse: (value: unknown) => T | undefined,
) {
  const values = new Map<string, T | null>();
  const listeners = new Set<() => void>();

  function stored(taskId: string): T | undefined {
    try {
      const raw = sessionStorage.getItem(prefix + taskId);
      return raw ? parse(JSON.parse(raw)) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The Task's value, when one is kept. */
  function get(taskId: string | undefined): T | undefined {
    if (!taskId) return undefined;
    if (!values.has(taskId)) values.set(taskId, stored(taskId) ?? null);
    return values.get(taskId) ?? undefined;
  }

  /** Keeps the Task's value, or drops it (`undefined`). */
  function set(taskId: string, value: T | undefined) {
    if (JSON.stringify(get(taskId)) === JSON.stringify(value)) return;
    values.set(taskId, value ?? null);
    try {
      if (value) sessionStorage.setItem(prefix + taskId, JSON.stringify(value));
      else sessionStorage.removeItem(prefix + taskId);
    } catch {
      // A frame without storage keeps the value in the document only.
    }
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  return { get, set, subscribe };
}
