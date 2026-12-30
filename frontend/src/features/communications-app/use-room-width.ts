import { useWidthLayout } from "../mcp-apps/ui/use-width-layout";
import type { Layout } from "./open-matter";

/** From this width the queue has the matter beside it, and from the next the draft too (plan §6). */
export const TWO_PANES_PX = 600;
export const THREE_PANES_PX = 1000;

export function layoutFor(width: number): Layout {
  if (width >= THREE_PANES_PX) return "three";
  if (width >= TWO_PANES_PX) return "two";
  return "one";
}

/** The room's layout from its own width; one column until it is measured. */
export function useRoomWidth() {
  return useWidthLayout<Layout>(layoutFor, "one");
}
