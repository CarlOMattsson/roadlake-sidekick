import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * Whether the text in `ref` holds more than its clamped lines show, so "Show more" stands only where there is more.
 * Measured again when the frame or the text (`text`) changes; while it is shown whole the last answer stands.
 * `shown` is false while something else stands in its place (a field), so it is measured again when it comes back.
 */
export function useClipped<T extends HTMLElement>(
  text: string,
  whole: boolean,
  shown = true,
): { ref: RefObject<T | null>; clipped: boolean } {
  const ref = useRef<T>(null);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || whole) return undefined;
    const measure = () =>
      setClipped(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const sizes = new ResizeObserver(measure);
    sizes.observe(element);
    return () => sizes.disconnect();
  }, [text, whole, shown]);
  return { ref, clipped };
}
