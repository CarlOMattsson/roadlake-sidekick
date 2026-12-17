import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  consumePress,
  installPressGuard,
  CLICK_WAIT_MS,
  PRESS_SLOP_PX,
  REPEAT_PRESS_MS,
} from "@/features/mcp-apps/press-guard";

// The press rule over plain DOM: a press is a pointerdown and a click (as a browser sends them), at a point and with a
// pointer type. jsdom lays nothing out, so the points are only what the events carry.

let uninstall: () => void;
let now = 0;

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  uninstall = installPressGuard(window);
});

afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function button(label: string, onClick = vi.fn()) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", onClick);
  document.body.append(element);
  return { element, onClick };
}

type At = { x?: number; y?: number; pointerType?: string };

function down(
  target: Element,
  { x = 10, y = 10, pointerType = "touch" }: At = {},
) {
  target.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      clientX: x,
      clientY: y,
      pointerType,
      isPrimary: true,
    }),
  );
}

function click(
  target: Element,
  { x = 10, y = 10, pointerType = "touch" }: At = {},
) {
  target.dispatchEvent(
    new PointerEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: y,
      detail: 1,
      pointerType,
    }),
  );
}

/** A whole tap: the finger lands, and lifts a moment later. */
function tap(target: Element, at: At = {}) {
  down(target, at);
  now += 60;
  click(target, at);
}

it("lets a tap act at once on the control it began on", () => {
  const save = button("Spara");
  tap(save.element);
  expect(save.onClick).toHaveBeenCalledTimes(1);
});

it("presses nothing when another control was drawn under the finger during the press", () => {
  const reveal = button("Visa svaret");
  const grade = button("Kunde");
  down(reveal.element);
  reveal.element.remove();
  click(grade.element);
  expect(grade.onClick).not.toHaveBeenCalled();
});

it("presses nothing when the control under the finger took a new name during the press", () => {
  const remove = button("Ta bort");
  down(remove.element);
  remove.element.textContent = "Bekräfta borttagning";
  click(remove.element);
  expect(remove.onClick).not.toHaveBeenCalled();
});

it("does not let a double tap pass two steps: the second tap on what replaced the first control decides nothing", () => {
  const grade = button("Igen");
  const reveal = button(
    "Visa svaret",
    vi.fn(() => reveal.element.remove()),
  );
  tap(reveal.element);
  expect(reveal.onClick).toHaveBeenCalledTimes(1);
  now += REPEAT_PRESS_MS - 100;
  tap(grade.element);
  expect(grade.onClick).not.toHaveBeenCalled();
  // A third tap in the same quick burst is held as well.
  now += 100;
  tap(grade.element);
  expect(grade.onClick).not.toHaveBeenCalled();
  // After a pause the new control is pressed as usual.
  now += REPEAT_PRESS_MS + 1;
  tap(grade.element);
  expect(grade.onClick).toHaveBeenCalledTimes(1);
});

it("keeps quick taps on the same control at full speed (Inköp's +)", () => {
  const plus = button("Öka antal Mjölk");
  for (let index = 0; index < 4; index += 1) {
    tap(plus.element);
    now += 80;
  }
  expect(plus.onClick).toHaveBeenCalledTimes(4);
});

it("lets quick taps on two controls a finger apart both act", () => {
  const first = button("Mjölk");
  const second = button("Bröd");
  tap(first.element, { y: 100 });
  now += 80;
  tap(second.element, { y: 100 + PRESS_SLOP_PX + 30 });
  expect(first.onClick).toHaveBeenCalledTimes(1);
  expect(second.onClick).toHaveBeenCalledTimes(1);
});

it("presses nothing when the touch moved like a scroll that began on a check ring", () => {
  const ring = button("Markera som klar");
  down(ring.element, { y: 100 });
  now += 120;
  click(ring.element, { y: 100 + PRESS_SLOP_PX + 1 });
  expect(ring.onClick).not.toHaveBeenCalled();
});

it("presses nothing with the touch that closed a menu", () => {
  const row = button("Boka målare");
  down(row.element);
  consumePress(window);
  now += 60;
  click(row.element);
  expect(row.onClick).not.toHaveBeenCalled();
  // The next tap is a press of its own.
  now += REPEAT_PRESS_MS + 1;
  tap(row.element);
  expect(row.onClick).toHaveBeenCalledTimes(1);
});

it("lets a mouse click through after it closed a menu, and does not treat quick mouse clicks as a double tap", () => {
  const row = button("Boka målare");
  const mouse = { pointerType: "mouse" };
  down(row.element, mouse);
  consumePress(window);
  click(row.element, mouse);
  expect(row.onClick).toHaveBeenCalledTimes(1);
  const other = button("Öppna");
  now += 50;
  tap(other.element, mouse);
  expect(other.onClick).toHaveBeenCalledTimes(1);
});

it("never holds a click without a pointer: keys, a screen reader and click()", () => {
  const reveal = button(
    "Visa svaret",
    vi.fn(() => reveal.element.remove()),
  );
  const grade = button("Igen");
  tap(reveal.element);
  grade.element.click();
  grade.element.dispatchEvent(
    new PointerEvent("click", { bubbles: true, detail: 1, pointerType: "" }),
  );
  expect(grade.onClick).toHaveBeenCalledTimes(2);
});

it("forgets a press the browser cancelled, so a later click is not compared with it", () => {
  const first = button("Första");
  const second = button("Andra");
  down(first.element);
  first.element.dispatchEvent(
    new PointerEvent("pointercancel", { bubbles: true }),
  );
  second.element.dispatchEvent(
    new MouseEvent("click", { bubbles: true, detail: 1 }),
  );
  expect(second.onClick).toHaveBeenCalledTimes(1);
});

it("is one guard however many shells install it, and stops when the last one leaves", () => {
  const second = installPressGuard(window);
  second();
  const reveal = button("Visa svaret");
  const grade = button("Kunde");
  down(reveal.element);
  click(grade.element);
  expect(grade.onClick).not.toHaveBeenCalled();
  uninstall();
  uninstall = () => undefined;
  down(reveal.element);
  click(grade.element);
  expect(grade.onClick).toHaveBeenCalledTimes(1);
});

/** A row of a list laid out at `top`, 48 high and 320 wide (jsdom lays nothing out itself). */
function row(label: string, top: number) {
  const made = button(label);
  vi.spyOn(made.element, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, top, 320, 48),
  );
  return made;
}

it("lets quick ticks on two neighbouring rows both act, even near the edge between them", () => {
  const milk = row("Mjölk", 100);
  const bread = row("Bröd", 148);
  // The lower edge of the first row, then the upper edge of the next: 6 px apart, inside the double-tap window.
  tap(milk.element, { y: 145 });
  now += 120;
  tap(bread.element, { y: 151 });
  expect(milk.onClick).toHaveBeenCalledTimes(1);
  expect(bread.onClick).toHaveBeenCalledTimes(1);
});

it("still holds a quick second tap inside the box of a control that was replaced", () => {
  const grade = button("Igen");
  const reveal = row("Visa svaret", 400);
  reveal.element.addEventListener("click", () => reveal.element.remove());
  tap(reveal.element, { y: 410 });
  now += 120;
  tap(grade.element, { y: 440 });
  expect(grade.onClick).not.toHaveBeenCalled();
});

it("forgets a press whose click never came, so a screen reader's click after it is not held", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const list = button("Listan");
    const save = button("Spara");
    // A touch that stopped a fling: down and up, and no click.
    down(list.element);
    list.element.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }),
    );
    vi.advanceTimersByTime(CLICK_WAIT_MS + 1);
    save.element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1 }),
    );
    expect(save.onClick).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
