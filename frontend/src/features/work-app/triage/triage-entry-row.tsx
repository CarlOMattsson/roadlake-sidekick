import { useEffect, useRef, useState } from "react";

import type { RoomTarget } from "../../mcp-apps/room-types";
import { useMounted } from "../../mcp-apps/ui/use-mounted";
import { WorkOpenRow } from "../shared/open-row";
import type { TriageLabels } from "./triage-labels";
import { triageOverviewOf, type TriageOverview } from "./triage-transport";

/** Work's row that leads to a review with something left to decide: how it is read, and its words. */
export type TriageEntry = {
  read: () => Promise<TriageOverview>;
  labels: TriageLabels;
};

/**
 * The quiet row over the Agenda while a review waits for the owner. The run is read when the Agenda is shown and at each new
 * `refreshKey`; a read that fails, or a server without triage, leaves no row and says nothing.
 */
export function TriageEntryRow({
  entry: { read, labels: t },
  active,
  refreshKey = 0,
  hidden,
  onRoute,
}: {
  entry: TriageEntry;
  active: boolean;
  refreshKey?: number;
  hidden: boolean;
  onRoute: (target: RoomTarget) => void;
}) {
  const mounted = useMounted();
  const [run, setRun] = useState<TriageOverview["run"]>(null);
  const readFor = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!active || readFor.current === refreshKey) return;
    readFor.current = refreshKey;
    read().then(
      (answer) => {
        if (mounted.current && readFor.current === refreshKey)
          setRun(triageOverviewOf(answer)?.run ?? null);
      },
      () => undefined,
    );
  }, [active, read, refreshKey, mounted]);
  if (hidden || run?.state !== "ready" || run.proposed === 0) return null;
  return (
    <WorkOpenRow
      label={t.workRow(run.proposed)}
      onOpen={() => onRoute({ room: "work", view: "triage", id: run.id })}
    />
  );
}
