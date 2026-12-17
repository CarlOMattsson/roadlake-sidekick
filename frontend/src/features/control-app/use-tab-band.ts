import { useLayoutEffect, type RefObject } from "react";

/**
 * Publishes the height of the view's own band that stays on top while the page scrolls (its tabs, which wrap onto two
 * lines at large text) as `--control-band-h` on the card. control.css gives every control under the band a
 * scroll-margin of the strip above it plus this height, so a control that takes focus (Tab, Shift+Tab, a moved focus)
 * scrolls into view below the bands instead of staying hidden behind them. 0 where the tabs do not stick: they stand in
 * the shell's bar (counted in --sk-sticky-top), or the view has none (Connections).
 */
export function useTabBand(
  card: RefObject<HTMLElement | null>,
  layout: unknown,
): void {
  useLayoutEffect(() => {
    const root = card.current;
    if (!root) return undefined;
    const band = root.querySelector<HTMLElement>(
      ".work-view-tabs-wrap, .sk-tabs",
    );
    const measure = () => {
      const sticks =
        band !== null && getComputedStyle(band).position === "sticky";
      root.style.setProperty(
        "--control-band-h",
        `${sticks ? band.offsetHeight : 0}px`,
      );
    };
    measure();
    if (!band || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(band);
    return () => observer.disconnect();
  }, [card, layout]);
}
