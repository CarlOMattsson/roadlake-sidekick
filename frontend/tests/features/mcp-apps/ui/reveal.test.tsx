import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  focusInPlace,
  focusRecord,
  RECORD_WAIT_MS,
  recordControl,
  revealClear,
  useRevealOnFocus,
} from "@/features/mcp-apps/ui/reveal";

/** A box at `top`..`bottom` across a 320 x 640 window. */
function place(node: Element, top: number, bottom: number) {
  node.getBoundingClientRect = () => ({
    top,
    bottom,
    left: 0,
    right: 320,
    width: 320,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
}

/** The page: a sticky strip (0..66), a control, and a fixed receipt bar (600..640). */
function page() {
  document.body.innerHTML = `
    <div id="strip" style="position: sticky"><span id="strip-text">Arbete</span></div>
    <main><button id="target" type="button">Ring Anna</button></main>
    <div id="bar" style="position: fixed"><span id="bar-text">Klar</span></div>`;
  const strip = document.getElementById("strip")!;
  const bar = document.getElementById("bar")!;
  const target = document.getElementById("target")!;
  place(strip, 0, 66);
  place(bar, 600, 640);
  return { strip, bar, target };
}

/** What lies at height y: the strip's text over 0..66, the bar's over 600..640, the target where it is. */
function hits(target: HTMLElement) {
  document.elementsFromPoint = (_x: number, y: number) => {
    const box = target.getBoundingClientRect();
    const stack: Element[] = [];
    if (y < 66) stack.push(document.getElementById("strip-text")!);
    if (y >= 600) stack.push(document.getElementById("bar-text")!);
    if (y >= box.top && y <= box.bottom) stack.push(target);
    stack.push(document.body);
    return stack;
  };
}

let scrollBy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 640,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 320,
  });
  scrollBy = vi.fn();
  window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("revealClear", () => {
  it("moves a control under the strip down to 8 below it", () => {
    const { target } = page();
    place(target, 40, 88);
    hits(target);
    revealClear(target);
    expect(scrollBy).toHaveBeenCalledWith({ top: -34, behavior: "instant" });
  });

  it("moves a control under the receipt bar up to 8 above it", () => {
    const { target } = page();
    place(target, 570, 618);
    hits(target);
    revealClear(target);
    expect(scrollBy).toHaveBeenCalledWith({ top: 26, behavior: "instant" });
  });

  it("keeps the top of a control taller than the room between the strip and the bar", () => {
    const { target } = page();
    place(target, 70, 630);
    hits(target);
    revealClear(target);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("leaves a control that stands clear where it is", () => {
    const { target } = page();
    place(target, 200, 248);
    hits(target);
    revealClear(target);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("leaves a long text whose caret is past its start to the browser", () => {
    page();
    const text = document.createElement("textarea");
    text.value = "En lång anteckning";
    document.querySelector("main")!.append(text);
    text.setSelectionRange(5, 5);
    place(text, 40, 2000);
    hits(text);
    revealClear(text);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

function Shell() {
  const root = useRef<HTMLDivElement>(null);
  useRevealOnFocus(root, true);
  return (
    <div ref={root}>
      <button type="button">Ring Anna</button>
    </div>
  );
}

describe("useRevealOnFocus", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((done) => {
      done(0);
      return 0;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps a control that takes the focus from the keyboard clear of the strip", () => {
    render(<Shell />);
    const button = screen.getByRole("button", { name: "Ring Anna" });
    place(button, 30, 78);
    // The strip: a sticky band the hit test finds over the button's top.
    const strip = document.createElement("div");
    strip.style.position = "sticky";
    place(strip, 0, 66);
    document.body.append(strip);
    document.elementsFromPoint = (_x, y) => (y < 66 ? [strip] : [button]);
    button.focus();
    expect(scrollBy).toHaveBeenCalledWith({ top: -44, behavior: "instant" });
  });

  it("leaves a control the finger pressed where it is", () => {
    render(<Shell />);
    const button = screen.getByRole("button", { name: "Ring Anna" });
    place(button, 30, 78);
    const strip = document.createElement("div");
    strip.style.position = "sticky";
    place(strip, 0, 66);
    document.body.append(strip);
    document.elementsFromPoint = (_x, y) => (y < 66 ? [strip] : [button]);
    fireEvent.pointerDown(button);
    button.focus();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("leaves the page where it was put back when the shell moves the focus to its heading", () => {
    render(<Shell />);
    const button = screen.getByRole("button", { name: "Ring Anna" });
    place(button, 30, 78);
    const strip = document.createElement("div");
    strip.style.position = "sticky";
    place(strip, 0, 66);
    document.body.append(strip);
    document.elementsFromPoint = (_x, y) => (y < 66 ? [strip] : [button]);
    focusInPlace(button);
    expect(button).toHaveFocus();
    expect(scrollBy).not.toHaveBeenCalled();
    // Only that one move: the same control reached with the keyboard is brought clear again.
    button.blur();
    button.focus();
    expect(scrollBy).toHaveBeenCalledWith({ top: -44, behavior: "instant" });
  });
});

describe("recordControl and focusRecord", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((done) => {
      done(0);
      return 0;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it("finds the row itself when it takes the focus, else its open control", () => {
    document.body.innerHTML = `
      <ul>
        <li data-sk-record="work:task:1" tabindex="-1"><button type="button">Klar</button></li>
        <li data-sk-record="work:task:2"><button type="button">Klar</button><button type="button" data-sk-open>Öppna</button></li>
      </ul>`;
    expect(recordControl(document, "work:task:1")?.tagName).toBe("LI");
    expect(recordControl(document, "work:task:2")?.textContent).toBe("Öppna");
    expect(recordControl(document, "work:task:3")).toBeUndefined();
  });

  it("gives the focus that fell to the page to the row the undo put back", () => {
    document.body.innerHTML = `<li data-sk-record="work:task:1" tabindex="-1">Ring Anna</li>`;
    focusRecord("work:task:1");
    expect(document.activeElement?.textContent).toBe("Ring Anna");
  });

  it("leaves a focus the owner moved meanwhile where it is", () => {
    document.body.innerHTML = `
      <button type="button">Sök</button>
      <li data-sk-record="work:task:1" tabindex="-1">Ring Anna</li>`;
    screen.getByRole("button", { name: "Sök" }).focus();
    focusRecord("work:task:1");
    expect(document.activeElement?.textContent).toBe("Sök");
  });

  const row = `<li data-sk-record="work:task:1" tabindex="-1">Ring Anna</li>`;
  /** The write has settled and the page has changed: the observer has run. */
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  const draw = () => document.body.insertAdjacentHTML("beforeend", row);

  it("waits for a row the view draws later, also past the pressed button", async () => {
    document.body.innerHTML = `<button type="button">Ångra</button>`;
    const pressed = screen.getByRole("button");
    pressed.focus();
    focusRecord("work:task:1", pressed, Promise.resolve());
    await settled();
    expect(document.activeElement).toBe(pressed);
    pressed.remove();
    await settled();
    draw();
    await settled();
    expect(document.activeElement?.textContent).toBe("Ring Anna");
  });

  it.each([
    ["a press", () => fireEvent.pointerDown(document.body)],
    ["a key", () => fireEvent.keyDown(document.body, { key: "Tab" })],
    ["a scroll", () => fireEvent.wheel(document.body)],
  ])(
    "takes no focus after %s, also one made while the write is under way",
    async (_what, act) => {
      document.body.innerHTML = "";
      let answer = () => {};
      focusRecord(
        "work:task:1",
        undefined,
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
      );
      act();
      answer();
      await settled();
      draw();
      await settled();
      expect(document.activeElement).toBe(document.body);
    },
  );

  it("gives up on a row that does not come back in time", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    focusRecord("work:task:1");
    await vi.advanceTimersByTimeAsync(RECORD_WAIT_MS);
    draw();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(document.body);
    vi.useRealTimers();
  });
});
