import { useMemo } from "react";

import { roomEnabled } from "../../mcp-apps/enabled-rooms";
import type { HostSettingsEntry, RoomTarget } from "../../mcp-apps/room-types";
import { controlEntry } from "../../mcp-apps/ui/control-entry";
import type { ShoppingLabels } from "../labels";

/**
 * The last entry of the list's ⋯ (designsystem §3): the host's own settings (the phone), else `control` when the room can
 * open another room.
 */
export function useControlEntry(
  labels: ShoppingLabels,
  hostSettings?: HostSettingsEntry,
  onNavigate?: (target: RoomTarget) => void,
): HostSettingsEntry | undefined {
  return useMemo(() => {
    if (hostSettings) return hostSettings;
    if (!onNavigate || !roomEnabled("control")) return undefined;
    const entry = controlEntry(
      labels.dateLocale.startsWith("sv") ? "sv" : "en",
    );
    return { label: entry.label, onOpen: () => onNavigate(entry.target) };
  }, [hostSettings, onNavigate, labels.dateLocale]);
}
