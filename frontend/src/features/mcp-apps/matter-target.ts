import type { RoomTarget } from "./room-types";

/**
 * A matter in the Communications room, as any room opens it. The room reads the matter itself and opens it by
 * `focus_item_id`; the `id` is the place's name on the stack, so two matters are two places: a second matter reached
 * from the first one's Task opens on top, and Back leads through them all. `data` is a queue result the caller already
 * holds, kept under the matter.
 */
export function matterTargetOf(
  id: string,
  { label, data }: { label?: string; data?: object } = {},
): RoomTarget & { id: string } {
  return {
    room: "communications",
    id,
    data: { ...data, focus_item_id: id },
    ...(label === undefined ? {} : { label }),
  };
}

/** The matter that a result or a target's `data` asks to open. */
export function focusedMatter(data: unknown): string | undefined {
  const focus = (data as { focus_item_id?: unknown } | null | undefined)
    ?.focus_item_id;
  return typeof focus === "string" ? focus : undefined;
}
