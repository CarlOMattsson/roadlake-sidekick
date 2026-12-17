import { useLayoutEffect, type RefObject } from "react";

/**
 * Publishes the height of a room's own band that stays on top while the page scrolls (a writing view's head with its
 * notice, say) as the custom property `name` on `host`. The room's CSS gives the controls under the band a
 * scroll-margin of the strip above it plus this height, so a field that takes focus scrolls into view below the band
 * instead of staying behind it. `selector` finds the band inside `host`; 0 while it is absent or does not stick.
 */
export function useBandHeight(
  host: RefObject<HTMLElement | null>,
  selector: string,
  name: string,
): void {
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return undefined;
    const band = root.querySelector<HTMLElement>(selector);
    const measure = () => {
      const sticks =
        band !== null && getComputedStyle(band).position === "sticky";
      root.style.setProperty(name, `${sticks ? band.offsetHeight : 0}px`);
    };
    measure();
    if (!band || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(band);
    return () => observer.disconnect();
  }, [host, selector, name]);
}
