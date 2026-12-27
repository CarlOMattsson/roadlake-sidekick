import { useEffect, type RefObject } from "react";

/** The air kept between a revealed control and a band that stays over the page (designsystem §2: 8). */
const AIR = 8;

/** A press counts as the one that moved the focus for this long. */
const PRESS_MS = 800;

/**
 * The band that stays on top while the page scrolls (a sticky or fixed element: the room strip, a tab row, a group
 * heading, the receipt bar) drawn over `target` at the point (x, y), or null where `target` itself is on top there.
 */
function bandOver(
  target: HTMLElement,
  x: number,
  y: number,
): HTMLElement | null {
  for (const hit of document.elementsFromPoint(x, y)) {
    if (hit === target || target.contains(hit) || hit.contains(target))
      return null;
    for (
      let up: Element | null = hit;
      up && up !== document.body;
      up = up.parentElement
    ) {
      if (up.contains(target)) break;
      const position = getComputedStyle(up).position;
      if (position === "sticky" || position === "fixed")
        return up as HTMLElement;
    }
  }
  return null;
}

/** The lower edge of the bands stacked at the window's top over x (the strip, a tab row, a group heading); 0 if none. */
function topLine(target: HTMLElement, x: number): number {
  let line = 0;
  for (let step = 0; step < 4; step += 1) {
    const band = bandOver(target, x, line + 1);
    if (!band) break;
    line = Math.max(line + 1, band.getBoundingClientRect().bottom);
  }
  return line;
}

/** Whether `target` moves with the page's own scroll: not inside a box that scrolls itself or a fixed layer. */
function scrollsWithPage(target: HTMLElement): boolean {
  for (
    let up = target.parentElement;
    up && up !== document.body;
    up = up.parentElement
  ) {
    const style = getComputedStyle(up);
    if (style.position === "fixed") return false;
    if (
      /auto|scroll/.test(style.overflowY) &&
      up.scrollHeight > up.clientHeight
    )
      return false;
  }
  return true;
}

/**
 * A long text field whose caret is past its start (half the window or more): the browser keeps that caret in view, and
 * moving the field's top into view would take the caret out of it, so such a field is left alone.
 */
function caretInside(target: HTMLElement): boolean {
  return (
    (target instanceof HTMLTextAreaElement ||
      target instanceof HTMLInputElement) &&
    (target.selectionStart ?? 0) > 0 &&
    target.getBoundingClientRect().height > window.innerHeight / 2
  );
}

/**
 * Scrolls the page so that `target` stands clear of the bands that stay on top: under the strip, the room's own row and
 * a sticky group heading with 8 of air, and above the receipt bar at the foot. The browser's own scroll on focus stops
 * once a control is inside the window, which leaves it behind such a band (most at large text, where the bands are
 * tall); the CSS scroll margins say the same, but the browser follows them only when it scrolls by itself. A target
 * taller than the space between the bands keeps its top in view. Nothing moves when it is clear already.
 */
export function revealClear(target: HTMLElement): void {
  // A document without hit testing (jsdom) has no bands to measure.
  if (typeof document.elementsFromPoint !== "function") return;
  if (!target.isConnected || caretInside(target) || !scrollsWithPage(target))
    return;
  // Three passes at most: a scroll can bring a sticky heading over the target that was not over it before.
  for (let pass = 0; pass < 3; pass += 1) {
    const box = target.getBoundingClientRect();
    if (box.height === 0 || box.bottom <= 0 || box.top >= window.innerHeight)
      return;
    const x = Math.min(
      Math.max(box.left + box.width / 2, 0),
      window.innerWidth - 1,
    );
    const over = bandOver(target, x, Math.max(box.top, 0) + 2);
    if (over) {
      const lift = over.getBoundingClientRect().bottom + AIR - box.top;
      if (lift <= 0) return;
      window.scrollBy({ top: -lift, behavior: "instant" });
      continue;
    }
    const under = bandOver(
      target,
      x,
      Math.min(box.bottom, window.innerHeight) - 2,
    );
    if (!under) return;
    const room = under.getBoundingClientRect().top - AIR;
    // Down only as far as the target's top stays clear of the bands above it: a tall one keeps its top.
    const drop = Math.min(
      box.bottom - room,
      box.top - topLine(target, x) - AIR,
    );
    if (drop > 0) window.scrollBy({ top: drop, behavior: "instant" });
    return;
  }
}

// The control `focusInPlace` moves the focus to, while its focus event runs.
let inPlace: HTMLElement | null = null;

/**
 * Moves the focus to `target` and leaves the page exactly where it is (useRevealOnFocus does not bring it clear): a
 * view that was put back where the owner left it, whose heading may stand half under the strip.
 */
export function focusInPlace(target: HTMLElement): void {
  inPlace = target;
  target.focus({ preventScroll: true });
  inPlace = null;
}

/**
 * Keeps what takes the focus inside `root` clear of the bands that stay on top (revealClear): a Tab or Shift+Tab, an
 * arrow key in a list, a view that moves the focus itself. A control the finger pressed is left where it is, so the
 * page never moves under a press, and so is one that takes it by `focusInPlace`.
 */
export function useRevealOnFocus(
  root: RefObject<HTMLElement | null>,
  on: boolean,
): void {
  useEffect(() => {
    const element = root.current;
    if (!on || !element) return undefined;
    let pressed: { target: Element; at: number } | null = null;
    let frame = 0;
    const onPointer = (event: PointerEvent) => {
      pressed =
        event.target instanceof Element
          ? { target: event.target, at: Date.now() }
          : null;
    };
    // The control under the press: the pressed element or one around it, or the field of the label pressed.
    const underPress = (target: HTMLElement) => {
      if (!pressed || Date.now() - pressed.at >= PRESS_MS) return false;
      const label = pressed.target.closest("label");
      return (
        target.contains(pressed.target) ||
        (label !== null && (label.contains(target) || label.control === target))
      );
    };
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || underPress(target)) return;
      if (target === inPlace) {
        // Nor is what had the focus before it brought clear.
        cancelAnimationFrame(frame);
        return;
      }
      // After the browser's own scroll for the focus.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement === target) revealClear(target);
      });
    };
    document.addEventListener("pointerdown", onPointer, true);
    element.addEventListener("focusin", onFocus);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointer, true);
      element.removeEventListener("focusin", onFocus);
    };
  }, [root, on]);
}

/**
 * The control of the list row drawn for `record` (its `data-sk-record`, split-layout.tsx) that takes the focus: the row
 * itself when it takes the focus (Agenda's), else its open control (`data-sk-open`), else its first button or link. A
 * view may keep a hidden tab drawn with the same record (Work's Agenda under its Status): the drawn row wins.
 */
export function recordControl(
  root: ParentNode | null | undefined,
  record: string,
): HTMLElement | undefined {
  const rows = Array.from(
    root?.querySelectorAll<HTMLElement>("[data-sk-record]") ?? [],
  ).filter((element) => element.dataset.skRecord === record);
  const row =
    rows.find((element) => element.getClientRects().length > 0) ?? rows[0];
  if (!row || row.hasAttribute("tabindex")) return row;
  return (
    row.querySelector<HTMLElement>("[data-sk-open]") ??
    row.querySelector<HTMLElement>("button, a[href]") ??
    undefined
  );
}

/** How long the row of an Ångra is waited for: the view may have to read from the server before it draws it. */
export const RECORD_WAIT_MS = 10_000;

/** What the owner does that says they have gone on to something else. */
const MOVED_ON = ["pointerdown", "keydown", "wheel"] as const;

/**
 * After an Ångra whose button went with its bar: the focus, which fell to the page, goes to the row of `record` that
 * the undo put back, and the row comes into view clear of the bands, so the owner sees and hears which object came
 * back. Call it at the press, with the button `pressed` and the undo's write as `written`; the row is looked for from
 * when the write has settled.
 *
 * The view may draw the row at any later time (after a read of its own), so each change of the page is looked at, for
 * `RECORD_WAIT_MS` at most; the pressed button may still stand in the page with the focus until then. Nothing happens
 * once the owner has moved on: the focus is on something else, or they have pressed, typed or scrolled meanwhile.
 */
export function focusRecord(
  record: string,
  pressed?: Element,
  written?: PromiseLike<unknown>,
): void {
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserver | undefined;
  const stop = () => {
    over = true;
    clearTimeout(timer);
    observer?.disconnect();
    for (const type of MOVED_ON) document.removeEventListener(type, stop, true);
  };
  const attempt = () => {
    if (over) return;
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      active !== pressed &&
      active.isConnected
    ) {
      stop();
      return;
    }
    const control = recordControl(document, record);
    if (!control) return;
    control.focus({ preventScroll: true });
    // A row that is drawn but hidden takes no focus: wait until it is shown.
    if (document.activeElement !== control) return;
    stop();
    revealClear(control);
  };
  const look = () => {
    if (over) return;
    timer = setTimeout(stop, RECORD_WAIT_MS);
    observer = new MutationObserver(attempt);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    // The row may be there already, with nothing more to change on the page.
    requestAnimationFrame(attempt);
  };
  for (const type of MOVED_ON) document.addEventListener(type, stop, true);
  if (written) void written.then(look, look);
  else look();
}
