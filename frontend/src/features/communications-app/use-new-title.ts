import {
  useCallback,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";

import { heldByMatter, subscribeHeld } from "./held";

/** A matter that is not saved yet has no id; its title is held under this one. */
const NEW = "new";
const titles = heldByMatter<string>();
const current = () => titles.get(NEW) ?? "";

/**
 * What is typed in "+ new matter" and not saved, as a useState pair over the held text (held.ts): on a phone the list,
 * and the field with it, leaves the screen while a matter is open.
 */
export function useNewTitle() {
  const title = useSyncExternalStore(subscribeHeld, current);
  const setTitle: Dispatch<SetStateAction<string>> = useCallback((next) => {
    const value = typeof next === "function" ? next(current()) : next;
    titles.set(NEW, value || undefined);
  }, []);
  return [title, setTitle] as const;
}

export type NewTitle = ReturnType<typeof useNewTitle>;
