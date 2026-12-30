import { createContext, useContext, useEffect, useId, useRef } from "react";

import { Notice } from "@/features/mcp-apps/ui/notice";
import { buttonClass } from "@/features/mcp-apps/ui/button";
import type { SidekickShellLabels } from "@/features/mcp-apps/sidekick-shell-labels";

/**
 * Unsaved work, one mechanism for every form. A form that holds edits the user has not saved calls
 * `useUnsavedGuard(dirty)`; the shell then asks `unsavedAsk` before a Back (the Back row or the
 * system Back of the phone) or a press on the active room tab would take the layer away. With no unsaved
 * form there is no question. Outside the shell (a card, a test) the hook does nothing.
 */
export type UnsavedRegistry = {
  /** A form (`token`) in layer `layer` has, or no longer has, unsaved edits. */
  set: (layer: string, token: string, dirty: boolean) => void;
  /** True when any of these layers holds a form with unsaved edits. */
  isDirty: (layers: readonly string[]) => boolean;
  /** Calls `listener` whenever a layer starts or stops holding unsaved edits; returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void;
  /**
   * A view in layer `layer` (`token`) takes the system Back while `handler` is set: a writing view closes, or asks
   * first, before the layer goes or the app leaves. Undefined gives Back back.
   */
  claimBack: (
    layer: string,
    token: string,
    handler: (() => void) | undefined,
  ) => void;
  /** Runs the newest claim on Back in `layer` (useBackClaim) and returns true; false when there is none. */
  takeBack: (layer: string | undefined) => boolean;
};

export function createUnsavedRegistry(): UnsavedRegistry {
  const dirty = new Map<string, Set<string>>();
  const listeners = new Set<() => void>();
  const claims = new Map<string, Map<string, () => void>>();
  return {
    set(layer, token, on) {
      const was = dirty.has(layer);
      const tokens = dirty.get(layer) ?? new Set<string>();
      if (on) tokens.add(token);
      else tokens.delete(token);
      if (tokens.size > 0) dirty.set(layer, tokens);
      else dirty.delete(layer);
      if (dirty.has(layer) !== was)
        for (const listener of listeners) listener();
    },
    isDirty: (layers) => layers.some((layer) => dirty.has(layer)),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    claimBack(layer, token, handler) {
      const held = claims.get(layer) ?? new Map<string, () => void>();
      held.delete(token);
      if (handler) held.set(token, handler);
      if (held.size > 0) claims.set(layer, held);
      else claims.delete(layer);
    },
    takeBack(layer) {
      const held = layer === undefined ? undefined : claims.get(layer);
      const claim = [...(held?.values() ?? [])].at(-1);
      claim?.();
      return claim !== undefined;
    },
  };
}

/** What the shell gives each layer: its id and the registry function the forms in it report to. */
export type UnsavedGuard = Pick<UnsavedRegistry, "set"> &
  Partial<Pick<UnsavedRegistry, "claimBack">> & { layer: string };

export const UnsavedGuardContext = createContext<UnsavedGuard>({
  layer: "",
  set: () => undefined,
});

/** Call with true while the form holds edits that are not saved; false (or unmounted) when there are none. */
export function useUnsavedGuard(dirty: boolean): void {
  const { layer, set } = useContext(UnsavedGuardContext);
  const token = useId();
  useEffect(() => {
    if (!dirty) return undefined;
    set(layer, token, true);
    return () => set(layer, token, false);
  }, [dirty, layer, set, token]);
}

/**
 * While `handler` is set, the system Back (the phone's Back) calls it instead of taking the layer away or leaving the
 * app: a writing view that is not a layer of its own (the journal's new entry) closes itself, or asks first, on Back.
 * Outside the shell the hook does nothing.
 */
export function useBackClaim(handler: (() => void) | undefined): void {
  const { layer, claimBack } = useContext(UnsavedGuardContext);
  const token = useId();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  const on = handler !== undefined;
  useEffect(() => {
    if (!on || !claimBack) return undefined;
    claimBack(layer, token, () => latest.current?.());
    return () => claimBack(layer, token, undefined);
  }, [on, layer, claimBack, token]);
}

/** `unsavedAsk` with its `unsavedDiscard` and `unsavedKeep` buttons: a small inline card under the Back row, never a dialog. */
export function UnsavedAsk({
  labels,
  onDiscard,
  onKeep,
  keepRef,
}: {
  labels: Pick<
    SidekickShellLabels,
    "unsavedAsk" | "unsavedDiscard" | "unsavedKeep"
  >;
  onDiscard: () => void;
  onKeep: () => void;
  /** The safe choice takes the focus when the question opens. */
  keepRef?: (element: HTMLButtonElement | null) => void;
}) {
  return (
    <Notice
      layer
      tone="warning"
      action={
        <span className="sk-unsaved__actions">
          <button
            type="button"
            className={buttonClass("danger")}
            onClick={onDiscard}
          >
            {labels.unsavedDiscard}
          </button>
          <button
            type="button"
            ref={keepRef}
            className={buttonClass("secondary")}
            onClick={onKeep}
          >
            {labels.unsavedKeep}
          </button>
        </span>
      }
    >
      {labels.unsavedAsk}
    </Notice>
  );
}
