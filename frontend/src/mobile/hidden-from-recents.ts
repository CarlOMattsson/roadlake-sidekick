/**
 * Keeps the app's picture out of Android's recent apps while a screen draws the text of a notification. More than one
 * such screen can be mounted at once (the task form over the review): the picture stays hidden until the last one goes.
 */
import { useLayoutEffect } from "react";

import type { SidekickAttentionPlugin } from "./attention-native";

const holders = new WeakMap<SidekickAttentionPlugin, number>();

export function useHiddenFromRecents(attention: SidekickAttentionPlugin): void {
  // A layout effect: before the text is drawn, so that no picture of it is taken.
  useLayoutEffect(() => {
    const hide = (on: boolean) =>
      void attention.hideFromRecents({ on }).catch(() => undefined);
    const held = holders.get(attention) ?? 0;
    holders.set(attention, held + 1);
    if (held === 0) hide(true);
    return () => {
      const left = (holders.get(attention) ?? 1) - 1;
      holders.set(attention, left);
      if (left === 0) hide(false);
    };
  }, [attention]);
}
