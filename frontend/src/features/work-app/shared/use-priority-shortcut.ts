import { useCallback } from "react";
import { roomEnabled } from "../../mcp-apps/enabled-rooms";
import type { RoomTarget } from "../../mcp-apps/room-types";
import { toolOffered, type ToolSupport } from "../../mcp-apps/tool-support";
import type { MenuChoice } from "../../mcp-apps/ui/detail-menu";
import {
  priorityShortcut,
  type PrefillLink,
} from "../../mcp-apps/priority-prefill";

/**
 * The ⋯ entry that opens the priorities card's add flow with a record as the new entry's link ("Gör till prioritering",
 * "Lyft till prioritering" for a Task). `choice(link, close)` is the entry, or undefined where it cannot be offered: the
 * host has no set_priorities, the Start room is off, or the view cannot navigate to another room. `close` shuts the
 * menu before the shell moves on. Only an ambition is a Task the entry is for (`applies`).
 */
export function usePriorityShortcut(
  host: ToolSupport | undefined,
  locale: string,
  onNavigate?: (target: RoomTarget) => void,
  /** False where the record is not one the entry is for (a Task that is not an ambition); true by default. */
  applies = true,
): {
  offered: boolean;
  choice: (link: PrefillLink, close: () => void) => MenuChoice | undefined;
} {
  const offered =
    applies &&
    onNavigate !== undefined &&
    roomEnabled("start") &&
    toolOffered(host, "set_priorities");
  const choice = useCallback(
    (link: PrefillLink, close: () => void) => {
      if (!offered || !onNavigate) return undefined;
      const { label, target } = priorityShortcut(link, locale);
      return {
        label,
        onChoose: () => {
          close();
          onNavigate(target);
        },
      };
    },
    [offered, onNavigate, locale],
  );
  return { offered, choice };
}

/**
 * The same entry for a Task: offered only for an ambition, the one Task the design lifts to a priority (§6.1). A server
 * that sends no `ambition` reads as a plain Task.
 */
export function useAmbitionShortcut(
  host: ToolSupport | undefined,
  labels: { dateLocale: string },
  onNavigate: ((target: RoomTarget) => void) | undefined,
  task: { ambition?: boolean } | undefined,
) {
  return usePriorityShortcut(
    host,
    labels.dateLocale,
    onNavigate,
    task?.ambition === true,
  );
}
