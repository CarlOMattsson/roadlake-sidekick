import { useLayoutEffect, useState } from "react";

import type { Layout } from "./open-matter";

/** From this width the queue has the matter beside it, and from the next the draft too (plan §6). */
export const TWO_PANES_PX = 600;
export const THREE_PANES_PX = 1000;

export function layoutFor(width: number): Layout {
  if (width >= THREE_PANES_PX) return "three";
  if (width >= TWO_PANES_PX) return "two";
  return "one";
}

/**
 * The room's layout from its own width (the host reports a side panel as fullscreen, so the width decides, not the
 * mode). The panes are other markup, not only other CSS, so it is measured: a ResizeObserver on the room's root. One
 * column where nothing can be measured (a test without layout).
 */
export function useRoomWidth() {
  // A callback ref: the root exists only in the full view, which an inline card may turn into.
  const [root, ref] = useState<HTMLElement | null>(null);
  const [layout, setLayout] = useState<Layout>("one");
  useLayoutEffect(() => {
    const element = root;
    if (!element) return undefined;
    const measure = () =>
      setLayout(layoutFor(element.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  return { ref, root, layout };
}
