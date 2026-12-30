import { act } from "@testing-library/react";
import { vi } from "vitest";

// jsdom draws nothing, so every box is empty and no part of a reply has been in view. These lay the letter out
// (use-read-through.ts measures it). `vi.restoreAllMocks` takes it away again.

const rect = (top: number, height: number) =>
  ({
    top,
    bottom: top + height,
    left: 0,
    right: 300,
    width: 300,
    height,
  }) as DOMRect;

/**
 * Lays the letter's parts under each other, 80 px apart, in a 600 px window with the decision at 500. Returns how to
 * scroll: to a place, and by the letter's own marks (`Element.scrollIntoView`), whose calls `into` counts.
 */
export function layLetter(heightOf: (part: Element) => number = () => 20) {
  let by = 0;
  const topOf = (part: Element) => {
    let top = 0;
    for (const one of document.querySelectorAll("[data-see]")) {
      if (one === part) return top;
      top += heightOf(one) + 80;
    }
    return top;
  };
  vi.stubGlobal("innerHeight", 600);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this.matches(".comm-decide")) return rect(500, 100);
      if (this.matches("[data-see]"))
        return rect(topOf(this) - by, heightOf(this));
      return this.matches(".comm-letter") ? rect(-by, 0) : rect(0, 0);
    },
  );
  const scrollTo = (to: number) => {
    by = to;
    act(() => void window.dispatchEvent(new Event("scroll")));
  };
  const into = vi.fn();
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    into();
    scrollTo(
      this.matches("[data-see]") ? topOf(this) : parseFloat(this.style.top),
    );
  };
  return { scrollTo, into };
}

/** The whole letter fits the screen, so all of it is in view at once. */
export function letterInView() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this.matches(".comm-decide")) return rect(500, 100);
      return this.matches("[data-see]") ? rect(0, 20) : rect(0, 0);
    },
  );
}
