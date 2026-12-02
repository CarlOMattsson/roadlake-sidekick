import { useEffect, useRef } from "react";

import type { RoomTransport } from "../mcp-apps/room-types";
import { currentMatterTool } from "./current-matter-tool";
import { viewTools, type RoomControl } from "./view-tools";

/**
 * Registers the room's App Tools (the read and the four that move the view) while the full room is mounted and shown.
 * `control` is read at call time through a ref, so the definitions never change as the owner moves between matters
 * (the host's "Always allow" is per definition). They are registered together and removed together. Where the host or the instance offers no App Tools, `register` ignores them.
 */
export function useRoomTools(
  register: RoomTransport["registerTool"],
  shown: boolean,
  control: RoomControl | undefined,
) {
  const latest = useRef(control);
  useEffect(() => {
    latest.current = control;
  });
  useEffect(() => {
    if (!register || !shown) return;
    const read = () => latest.current;
    const removers = [
      currentMatterTool(() => latest.current?.view),
      ...viewTools(read),
    ].map((tool) => register(tool));
    return () => removers.forEach((remove) => remove());
  }, [register, shown]);
}
