import { textResult, type AppTool } from "../mcp-apps/app-tools";
import type { RoomView } from "./current-matter-tool";
import type { ItemState } from "./transport";

/**
 * The four App Tools that move the Communications room's view (plan-kommunikation-komplett §5). They change what the
 * room shows: which matter is open, which are chosen and which state tab is up. They never approve, send or write
 * anything: they are given no transport at all, only the functions of `RoomControl`, which are the same state changes
 * the owner makes with taps. Everything they do the owner can also say in chat and have done with the ordinary tools.
 *
 * The host's "Always allow" is per definition, so every name, title, description and schema here is a constant. What
 * varies goes into the answer, which holds ids and counts, never a title, a note or a draft's text.
 */

export const OPEN_ITEM_TOOL = "open_communication_item";
export const SELECT_ITEMS_TOOL = "select_communication_items";
export const SET_FILTER_TOOL = "set_communication_filter";
export const OPEN_NEXT_DRAFT_TOOL = "open_next_draft";

/** At most this many matters can be chosen by one call. */
export const MAX_SELECTED = 10;

const STATES: readonly ItemState[] = ["open", "deferred", "resolved"];

/** A matter in the queue as the tools need it: its id and whether it has a draft that is not cancelled. */
export type ShownMatter = { id: string; hasDraft: boolean };

/** What the tools see of the room and the only things they can do to it. */
export type RoomControl = {
  view: RoomView;
  /** The id of the matter open now (set as soon as it opens, before it is read). */
  openId: string | undefined;
  /** The matters of the state tab up, in the order shown. Only what the room has loaded. */
  shown: readonly ShownMatter[];
  open: (id: string, focus: "item" | "draft") => void;
  /** Replaces the choice with these ids (all in `shown`); an empty list ends choosing. */
  select: (ids: readonly string[]) => void;
  showState: (state: ItemState) => void;
};

const NOT_OPEN = "The Communications room is not open.";

/** An id from the host as a short, quotable piece of text. */
function quoted(value: unknown): string {
  const text = typeof value === "string" ? value : String(value);
  return `"${Array.from(text).slice(0, 40).join("")}"`;
}

const VIEW_ONLY = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
} as const;

export function viewTools(read: () => RoomControl | undefined): AppTool[] {
  return [
    {
      name: OPEN_ITEM_TOOL,
      title: "Open communication matter",
      description:
        "Open a matter of the Sidekick Communications room, optionally with its reply draft in view. Changes only what the room shows.\nitem_id: id of a matter in the queue now shown. focus: item (default) or draft.",
      inputSchema: {
        type: "object",
        properties: {
          item_id: { type: "string" },
          focus: { type: "string", enum: ["item", "draft"] },
        },
        required: ["item_id"],
      },
      annotations: { ...VIEW_ONLY, idempotentHint: true },
      run: (args) => {
        const room = read();
        if (!room) return textResult(NOT_OPEN);
        const id = args.item_id;
        if (typeof id !== "string" || id === "")
          return textResult("item_id is required: the id of a matter.");
        const focus = args.focus ?? "item";
        if (focus !== "item" && focus !== "draft")
          return textResult('focus must be "item" or "draft".');
        const matter = room.shown.find((one) => one.id === id);
        if (!matter)
          return textResult(
            `No matter ${quoted(id)} is loaded in the room's current queue. Nothing was changed.`,
          );
        room.open(id, focus);
        return textResult(
          focus === "draft" && !matter.hasDraft
            ? `Opened matter ${id}. It has no draft yet.`
            : `Opened matter ${id}${focus === "draft" ? " with its draft in view" : ""}.`,
          { opened: id },
        );
      },
    },
    {
      name: SELECT_ITEMS_TOOL,
      title: "Choose communication matters",
      description:
        "Replace the choice of matters in the Sidekick Communications room. Changes only what the room shows; nothing is done to the matters.\nitem_ids: up to 10 ids from the queue now shown; an empty list clears the choice.",
      inputSchema: {
        type: "object",
        properties: {
          item_ids: {
            type: "array",
            items: { type: "string" },
            maxItems: MAX_SELECTED,
          },
        },
        required: ["item_ids"],
      },
      annotations: { ...VIEW_ONLY, idempotentHint: true },
      run: (args) => {
        const room = read();
        if (!room) return textResult(NOT_OPEN);
        const given = args.item_ids;
        if (!Array.isArray(given))
          return textResult("item_ids is required: a list of matter ids.");
        if (given.length > MAX_SELECTED)
          return textResult(
            `At most ${MAX_SELECTED} matters can be chosen at once. Nothing was changed.`,
          );
        const loaded = new Set(room.shown.map((one) => one.id));
        const unknown = given.filter(
          (id) => typeof id !== "string" || !loaded.has(id),
        );
        if (unknown.length > 0)
          return textResult(
            `Not loaded in the room's current queue: ${unknown.map(quoted).join(", ")}. Nothing was changed.`,
          );
        const ids = [...new Set(given as string[])];
        room.select(ids);
        return textResult(
          ids.length === 0
            ? "The choice is cleared."
            : `Chose ${ids.length} matter${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}.`,
          { selected: ids },
        );
      },
    },
    {
      name: SET_FILTER_TOOL,
      title: "Show communication state",
      description:
        "Switch the Sidekick Communications room to its open, deferred or resolved tab. Changes only what the room shows.\nstate: open, deferred or resolved.",
      inputSchema: {
        type: "object",
        properties: { state: { type: "string", enum: [...STATES] } },
        required: ["state"],
      },
      annotations: { ...VIEW_ONLY, idempotentHint: true },
      run: (args) => {
        const room = read();
        if (!room) return textResult(NOT_OPEN);
        const state = args.state;
        if (!STATES.some((one) => one === state))
          return textResult(
            `state must be one of ${STATES.join(", ")}. Nothing was changed.`,
          );
        const next = state as ItemState;
        if ((room.view.filter.states[0] ?? "open") === next)
          return textResult(`The room already shows the ${next} tab.`);
        room.showState(next);
        return textResult(`The room now shows the ${next} tab.`, {
          state: next,
        });
      },
    },
    {
      name: OPEN_NEXT_DRAFT_TOOL,
      title: "Open next communication draft",
      description:
        "Open the next matter with a reply draft in the Sidekick Communications room, after the open one, in the order shown. Changes only what the room shows.",
      inputSchema: { type: "object", properties: {} },
      annotations: VIEW_ONLY,
      run: () => {
        const room = read();
        if (!room) return textResult(NOT_OPEN);
        const at = room.shown.findIndex((one) => one.id === room.openId);
        const after = [
          ...room.shown.slice(at + 1),
          ...room.shown.slice(0, at + 1),
        ];
        const next = after.find(
          (one) => one.hasDraft && one.id !== room.openId,
        );
        if (!next)
          return textResult(
            "No other matter with a draft is loaded in the room's current queue.",
          );
        room.open(next.id, "draft");
        return textResult(`Opened matter ${next.id} with its draft in view.`, {
          opened: next.id,
        });
      },
    },
  ];
}
