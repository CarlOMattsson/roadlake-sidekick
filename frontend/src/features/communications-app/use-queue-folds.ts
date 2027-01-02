import { useState } from "react";

import type { Turn } from "./queue-state";

/**
 * Which groups of the queue the owner has unfolded. Held by the room, not the list: on a phone the list leaves the
 * screen while a matter is open, and Back is to the list as it was, the matter's row in it.
 */
export function useQueueFolds() {
  const [wholeGroups, setWholeGroups] = useState<ReadonlySet<Turn>>(
    () => new Set(),
  );
  const [fyiOpen, setFyiOpen] = useState(false);
  return { wholeGroups, setWholeGroups, fyiOpen, setFyiOpen };
}

export type QueueFolds = ReturnType<typeof useQueueFolds>;
