import { useState } from "react";

/**
 * A value taken when a record is first read and kept while the same record stays open. A detail view orders its
 * rows by it, so a row never moves away from under the finger or the focus after its own change; opening another
 * record takes the value afresh.
 */
export function useKeptFor<T>(id: string | undefined, value: T): T {
  const [kept, setKept] = useState<{ id?: string; value: T }>({
    id,
    value,
  });
  if (id !== undefined && kept.id !== id) setKept({ id, value });
  return kept.id === id ? kept.value : value;
}
