import { useEffect, useState } from "react";

import type { NavState } from "../nav-state";
import type { RoomId } from "../router";
import { createUnsavedRegistry } from "../unsaved-guard";
import { layersOf } from "./shell-layers";

/**
 * The registry that the forms in the layers report their unsaved edits to, and whether any layer of any room holds
 * some now. `onUnsaved` is told of it at mount and at every change.
 */
export function useUnsavedLayers(
  nav: NavState,
  onUnsaved?: (holds: boolean) => void,
) {
  const [unsaved] = useState(createUnsavedRegistry);
  const [, setTick] = useState(0);
  useEffect(
    () => unsaved.subscribe(() => setTick((tick) => tick + 1)),
    [unsaved],
  );
  const holdsUnsaved = unsaved.isDirty(
    (Object.keys(nav.stacks) as RoomId[]).flatMap((room) =>
      layersOf(nav, room).map((layer) => layer.id),
    ),
  );
  useEffect(() => onUnsaved?.(holdsUnsaved), [onUnsaved, holdsUnsaved]);
  return { unsaved, holdsUnsaved };
}
