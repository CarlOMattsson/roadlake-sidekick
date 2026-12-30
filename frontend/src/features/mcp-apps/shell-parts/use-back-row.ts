import { useState } from "react";

import type { OwnBack } from "@/features/mcp-apps/ui/room-context";

/**
 * The Back row over the room on top: the slot at its end, where the view puts its own pen and ⋯ (BackHeaderActions), and
 * the parent that a view one step into the room leads it to instead of the shell's own (LayerBack).
 */
export function useBackRow() {
  const [slot, slotRef] = useState<HTMLSpanElement | null>(null);
  const [own, setBack] = useState<OwnBack | undefined>();
  return {
    /** Over where the shell's own Back leads: the view's parent, and where the slot is. */
    row: { ...own, slotRef },
    /** What the room on top is handed, while the row is drawn or not. */
    layer: (drawn: boolean) => ({
      backSlot: drawn ? slot : null,
      setBack,
      // The head of a record beside a list is a Back row too.
      ownBack: own,
    }),
  };
}
