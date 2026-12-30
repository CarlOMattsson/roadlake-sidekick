import { useContext, useEffect, useLayoutEffect, useRef } from "react";

import { RoomSurfaceContext } from "./room-context";
import { ShortcutRegistryContext } from "./shortcut-registry-context";

/**
 * Keyboard shortcuts for fullscreen MCP App views (design language section 3.8). Inline views
 * have no shortcuts; callers pass `enabled: false` there.
 *
 * A map binds a key string to an action. A key string is either one combo (`"j"`, `"?"`,
 * `"ArrowDown"`, `"Shift+ArrowRight"`, `"Ctrl+Enter"`, `"Mod+Enter"`) or a sequence of combos
 * separated by spaces (`"g a"`). The space bar is written `"Space"`. `Mod` matches Ctrl or Cmd. Modifiers must match exactly: a plain
 * key ignores Ctrl, Alt and Meta combinations, so those only fire when listed. A printable
 * character (`"?"`, `"j"`) ignores Shift because the produced character already carries it; write
 * shifted letters as the character itself (`"J"`). A sequence must complete within one second of
 * its previous key. A single-key binding wins over a sequence that starts with the same key.
 *
 * Keys typed into a field (input, textarea, select, contenteditable) and IME composition are ignored. So is every key
 * while a layer is open over the room (a menu, a dialog, a sheet, a form or a question, see `LAYERS`), wherever the focus
 * is: a key aimed at the layer must not act on the row under it. Only Escape still reaches the room, from outside the layer. A plain Space or Enter on a focused control presses that
 * control, so a binding for one of them does not run there. Single-character bindings (every
 * step a printable character without Ctrl, Alt or Meta, such as `j`, `?` or `g 1`) can be switched
 * off through the shortcut registry's `charKeys` (WCAG 2.1.4); `ArrowDown`, `Enter`, `Escape` and
 * combos with a modifier stay. A handled key calls `preventDefault`, so Space does not scroll and Backspace does not
 * navigate back. Actions are read from the latest map on each key, so callers do not need to
 * memoise the map.
 */

/**
 * What a binding does. It is given the key event, for an action that must tell a new press from a held key
 * (`event.repeat`).
 */
export type ShortcutAction = (event: KeyboardEvent) => void;
export type ShortcutMap = Readonly<Record<string, ShortcutAction>>;
export type ShortcutOptions = {
  /** When false no listener is attached and any partial sequence is dropped. Defaults to true. */
  enabled?: boolean;
  /**
   * Listen in the capture phase. The shell's global map (`?`, `g 1`) uses it so `g` then `1` does not first
   * reach a room's own `1`: two listeners, and the one that calls `preventDefault` first wins. Defaults to false.
   */
  capture?: boolean;
  /**
   * The keys also work while a layer is open, except from inside a menu or a dialog: the shell's own keys, and those of a
   * viewer that is the layer on top. Never for a key that decides or changes something in a room. Defaults to false.
   */
  overLayers?: boolean;
};

export const SEQUENCE_TIMEOUT_MS = 1000;

type Combo = {
  key: string;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  shift: boolean;
  mod: boolean;
};

type Binding = {
  steps: Combo[];
  action: ShortcutAction;
  /** Every step is a printable character without Ctrl, Alt, Meta or Mod: the kind a user can switch off. */
  chars: boolean;
};

type Progress = {
  binding: Binding;
  next: number;
};

type Pending = {
  at: number;
  matches: Progress[];
};

function parseCombo(text: string): Combo {
  const parts = text.split("+");
  const key = parts.pop() ?? "";
  const combo: Combo = {
    key,
    ctrl: false,
    alt: false,
    meta: false,
    shift: false,
    mod: false,
  };
  for (const part of parts) {
    switch (part) {
      case "Ctrl":
        combo.ctrl = true;
        break;
      case "Alt":
        combo.alt = true;
        break;
      case "Meta":
        combo.meta = true;
        break;
      case "Shift":
        combo.shift = true;
        break;
      case "Mod":
        combo.mod = true;
        break;
      default:
        throw new Error(`Unknown shortcut modifier "${part}" in "${text}"`);
    }
  }
  return combo;
}

function compileShortcuts(map: ShortcutMap): Binding[] {
  return Object.entries(map).map(([text, action]) => {
    const steps = text.trim().split(/\s+/).map(parseCombo);
    const chars = steps.every(
      (step) =>
        step.key.length === 1 &&
        !step.ctrl &&
        !step.alt &&
        !step.meta &&
        !step.mod,
    );
    return { steps, action, chars };
  });
}

function matchesCombo(combo: Combo, event: KeyboardEvent): boolean {
  if (combo.key !== (event.key === " " ? "Space" : event.key)) return false;
  if (combo.alt !== event.altKey) return false;
  if (combo.mod) {
    if (!event.ctrlKey && !event.metaKey) return false;
  } else if (combo.ctrl !== event.ctrlKey || combo.meta !== event.metaKey) {
    return false;
  }
  const printable = combo.key.length === 1;
  return printable || combo.shift === event.shiftKey;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('[contenteditable]:not([contenteditable="false"])'))
    return true;
  return target.matches("input, textarea, select");
}

const MENUS = "[data-menu], dialog, [role='dialog']";
/**
 * What lies open over a room. `data-key-layer` marks everything that is not a menu or a dialog: `KeyScope` sets it when
 * Escape closes the scope, other elements say it themselves (tests/policy/key-layers.test.ts finds one that does not).
 */
const LAYERS = `[data-key-layer], ${MENUS}`;

const isInside = (target: EventTarget | null, layers: string): boolean =>
  target instanceof Element && target.closest(layers) !== null;

/** Whether a layer is open in what is shown; one in a room that is hidden stays there and is none. */
export const layerIsOpen = (): boolean =>
  [...document.querySelectorAll(LAYERS)].some(
    (layer) => !layer.closest("[hidden], dialog:not([open])"),
  );

/** Whether the key belongs to a layer and not to the room; a layer handles its own keys. */
function isForLayer(event: KeyboardEvent, overLayers: boolean): boolean {
  if (isInside(event.target, overLayers ? MENUS : LAYERS)) return true;
  return !overLayers && event.key !== "Escape" && layerIsOpen();
}

/** A plain Space or Enter on a button, link or summary is that control's own press. */
function pressesControl(event: KeyboardEvent): boolean {
  if (event.key !== " " && event.key !== "Enter") return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return (
    event.target instanceof Element &&
    event.target.closest("button, a[href], summary, [role='button']") !== null
  );
}

/**
 * Binds the keyboard shortcuts in `map` to the window while `enabled` is true.
 */
export function useShortcuts(
  map: ShortcutMap,
  options: ShortcutOptions = {},
): void {
  // A room that is mounted but hidden (another room, or a cross-link above it) has no shortcuts.
  const { active } = useContext(RoomSurfaceContext);
  const enabled = (options.enabled ?? true) && active;
  const capture = options.capture ?? false;
  const overLayers = options.overLayers ?? false;
  const mapRef = useRef(map);
  const registry = useContext(ShortcutRegistryContext);
  const registryRef = useRef(registry);

  // Layout effect, not a passive one: the map must be current as soon as the DOM shows the new
  // render. A passive effect can run a macrotask later, so a key pressed right after the view
  // changed would act on the previous day and its previous loading state.
  useLayoutEffect(() => {
    mapRef.current = map;
    registryRef.current = registry;
  });

  useEffect(() => {
    if (!enabled) return;

    let pending: Pending | null = null;

    const run = (binding: Binding, event: KeyboardEvent) => {
      event.preventDefault();
      binding.action(event);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.key === "Process"
      )
        return;
      if (isEditableTarget(event.target) || isForLayer(event, overLayers)) {
        pending = null;
        return;
      }
      if (pressesControl(event)) return;
      // Read at each key: the switch can change while the room stays mounted.
      const charKeys = registryRef.current?.charKeys() ?? true;

      const now = Date.now();
      const carried =
        pending !== null && now - pending.at <= SEQUENCE_TIMEOUT_MS
          ? pending.matches
          : [];
      pending = null;

      const advanced: Progress[] = [];
      for (const progress of carried) {
        const step = progress.binding.steps[progress.next];
        if (!step || !matchesCombo(step, event)) continue;
        if (!charKeys && progress.binding.chars) continue;
        if (progress.next + 1 === progress.binding.steps.length) {
          run(progress.binding, event);
          return;
        }
        advanced.push({ binding: progress.binding, next: progress.next + 1 });
      }
      if (advanced.length > 0) {
        pending = { at: now, matches: advanced };
        return;
      }

      const bindings = compileShortcuts(mapRef.current).filter(
        (binding) => charKeys || !binding.chars,
      );
      for (const binding of bindings) {
        const [first] = binding.steps;
        if (binding.steps.length === 1 && first && matchesCombo(first, event)) {
          run(binding, event);
          return;
        }
      }

      const starts: Progress[] = [];
      for (const binding of bindings) {
        const [first] = binding.steps;
        if (binding.steps.length > 1 && first && matchesCombo(first, event)) {
          starts.push({ binding, next: 1 });
        }
      }
      if (starts.length > 0) {
        pending = { at: now, matches: starts };
      }
    };

    window.addEventListener("keydown", onKeyDown, capture);
    return () => {
      window.removeEventListener("keydown", onKeyDown, capture);
    };
  }, [enabled, capture, overLayers]);
}

/**
 * A fine pointer (mouse, trackpad) as the primary input: a long press does nothing there, so a row's tip names the right
 * click and Shift+F10 instead. What the host reports (`data-host-pointer`, host-style.ts: its device flags or its
 * platform) comes first, since a desktop host may run in a frame whose media query says coarse; without it the
 * frame's `(pointer: fine)` decides. False where neither can tell (no matchMedia).
 */
export const finePointer = () => {
  const host = document.documentElement.dataset.hostPointer;
  if (host === "fine" || host === "coarse") return host === "fine";
  return window.matchMedia?.("(pointer: fine)").matches === true;
};
