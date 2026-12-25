import { vi } from "vitest";

/**
 * Gives every element a drawn height of `height` and a ResizeObserver, which jsdom lacks: a decision card then measures
 * itself as it does in a browser. Undo with vi.unstubAllGlobals() and vi.restoreAllMocks().
 */
export function stubCardLayout(height: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
    height,
  );
}
