import { useEffect, useRef } from "react";

/**
 * A notice the owner must meet before acting again (a decision that did nothing because what it was about changed):
 * when `shown` turns truthy it takes the focus and is brought into view, under whatever stays on top of the room (its
 * scroll margin). The node it is put on needs `tabIndex={-1}`.
 */
export function useArrival<T extends HTMLElement>(shown: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!shown) return;
    const node = ref.current;
    node?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a real WebView does.
    node?.scrollIntoView?.({ block: "nearest" });
  }, [shown]);
  return ref;
}
