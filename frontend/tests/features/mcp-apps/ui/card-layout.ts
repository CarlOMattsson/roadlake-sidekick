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

/**
 * Draws a group (ApproveGroup) as a browser would: a text takes 20 for every 50 characters, a short row cuts each of its
 * texts after one such line, and the group has 100 around its rows.
 */
export function stubGroupLayout() {
  stubCardLayout(0);
  const lines = (text: Element) =>
    Math.max(1, Math.ceil((text.textContent ?? "").length / 50));
  const height = (row: HTMLElement) =>
    [...row.querySelectorAll("[data-clamp]")].reduce(
      (sum, text) =>
        sum +
        20 * (/short|tight/.test(row.dataset.row ?? "") ? 1 : lines(text)),
      20,
    );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return [...this.querySelectorAll<HTMLElement>("[data-row]")].reduce(
        (sum, row) => sum + height(row),
        100,
      );
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(20);
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(
    function (this: Element) {
      return 20 * lines(this);
    },
  );
}
