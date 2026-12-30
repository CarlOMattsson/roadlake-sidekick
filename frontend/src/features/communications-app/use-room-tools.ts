import type { RoomTransport } from "../mcp-apps/room-types";
import { useAppTools } from "../mcp-apps/use-app-tools";
import { currentMatterTool } from "./current-matter-tool";
import { viewTools, type RoomControl } from "./view-tools";

const roomTools = (read: () => RoomControl | undefined) => [
  currentMatterTool(() => read()?.view),
  ...viewTools(read),
];

/** Registers the room's App Tools (the read and the four that move the view) while the full room is shown. */
export function useRoomTools(
  register: RoomTransport["registerTool"],
  shown: boolean,
  control: RoomControl | undefined,
) {
  useAppTools(register, shown, control, roomTools);
}
