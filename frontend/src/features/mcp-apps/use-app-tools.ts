import { useEffect, useRef } from "react";

import type { AppTool } from "./app-tools";
import type { RoomTransport } from "./room-types";

/**
 * Registers a room's App Tools while the full room is mounted and shown. `toolsOf` (a constant function) makes them from
 * a reader of `control`, which they call when they run, so the definitions never change as the owner moves in the room
 * (the host's "Always allow" is per definition). They are registered together and removed together. Where the host or
 * the instance offers no App Tools, `register` ignores them.
 */
export function useAppTools<Control>(
  register: RoomTransport["registerTool"],
  shown: boolean,
  control: Control | undefined,
  toolsOf: (read: () => Control | undefined) => AppTool[],
) {
  const latest = useRef(control);
  useEffect(() => {
    latest.current = control;
  });
  useEffect(() => {
    if (!register || !shown) return;
    const removers = toolsOf(() => latest.current).map((tool) =>
      register(tool),
    );
    return () => removers.forEach((remove) => remove());
  }, [register, shown, toolsOf]);
}
