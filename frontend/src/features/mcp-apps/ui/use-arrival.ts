import { useEffect, useRef } from "react";

const TYPED_IN = 'textarea, input:not([type="checkbox"], [type="radio"])';

/**
 * A notice the owner must meet before acting again (a decision that did nothing because what it was about changed):
 * when `shown` turns truthy it takes the focus and is brought into view, under whatever stays on top of the room (its
 * scroll margin). The node it is put on needs `tabIndex={-1}`. `block`: where it lands; `start` puts it at the top, for a
 * notice about what stands under it.
 */
export function useArrival<T extends HTMLElement>(
  shown: unknown,
  block: "nearest" | "start" = "nearest",
) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!shown) return;
    // Never out of a field being written in: the keyboard would go and the next keys with it. The notice says itself
    // (role="status") and is met on the way on.
    if (document.activeElement?.matches(TYPED_IN)) return;
    const node = ref.current;
    node?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a real WebView does.
    node?.scrollIntoView?.({ block });
  }, [shown, block]);
  return ref;
}
