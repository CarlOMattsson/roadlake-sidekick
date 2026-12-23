import type { TrashItem } from "@/features/control-app/transport";

/**
 * A trash row as `list_trash` answers it. The fields every test repeats are defaulted here, so a new field of the
 * contract (such as `untrusted_label`) is added in one place. A test names only what it looks at.
 */
export function trashItem(
  fields: Pick<TrashItem, "kind" | "id" | "label"> & Partial<TrashItem>,
): TrashItem {
  return {
    trashed_at: "2026-10-31T13:30:00Z",
    untrusted_label: false,
    erasable: null,
    kept_reason: null,
    version: 1,
    ...fields,
  };
}
