import { useLayoutEffect, useState } from "react";

/**
 * A room's layout from its own width (the host reports a side panel as fullscreen, so the width decides, not the
 * mode). It is for layouts whose panes are other markup, not only other CSS, so the width is measured: a ResizeObserver
 * on the element `ref` is given. `layoutFor` (a constant function) names the layout of a width in px; `narrow` is what
 * stands until something is measured, and where nothing can be (a test without layout).
 */
export function useWidthLayout<Layout extends string>(
  layoutFor: (width: number) => Layout,
  narrow: Layout,
) {
  // A callback ref: the root exists only in the full view, which an inline card may turn into.
  const [root, ref] = useState<HTMLElement | null>(null);
  const [layout, setLayout] = useState<Layout>(narrow);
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
  }, [root, layoutFor]);
  return { ref, root, layout };
}
