import { textResult, type AppTool } from "../mcp-apps/app-tools";
import { modelContextLine } from "./model-context";
import type { OpenFacts } from "./open-matter";
import type { QueueFilter } from "./transport";

export const CURRENT_MATTER_TOOL = "current_communication_matter";

/** What the room shows right now: the same facts as the model-context line, nothing more. */
export type RoomView = {
  filter: QueueFilter;
  open?: OpenFacts;
  selected: readonly string[];
};

/**
 * The App Tools read (plan-kommunikation-komplett §5): what the Communications room has open.
 * It answers ids, versions, the filter and the count of chosen matters, never a title, a note or a draft's text, the
 * same line `modelContextLine` gives the host model. It changes nothing, and it exists only where the host is
 * asked for it (SIDEKICK_MCP_APP_TOOLS); the bridge ignores the registration otherwise. The four tools that move the
 * view are in view-tools.ts.
 */
export function currentMatterTool(read: () => RoomView | undefined): AppTool {
  return {
    name: CURRENT_MATTER_TOOL,
    title: "Current communication matter",
    description:
      "Which communication matter is open in the Sidekick Communications room, and the queue filter and chosen matters, as ids and versions only.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    run: () => {
      const view = read();
      if (!view) return textResult("The Communications room is not open.");
      return textResult(
        modelContextLine({
          filter: view.filter,
          open: view.open,
          selected: view.selected,
        }),
        {
          filter: view.filter,
          open: view.open ?? null,
          selectedCount: view.selected.length,
        },
      );
    },
  };
}
