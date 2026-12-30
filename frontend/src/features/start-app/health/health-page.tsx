import type { RoomTarget } from "../../mcp-apps/room-types";
import { CheckInView } from "./check-in";
import { HealthView } from "./health-view";
import { healthLabelsFor } from "./labels";
import type { Moment } from "./model";
import { ShareSwitches } from "./share-switches";
import { afterRun, type HealthApi } from "./transport";
import { readAgain, useHealth } from "./use-health";
import "./health.css";

/** The Start room's two views of health: Hälsa, and the questions by themselves. */
export function HealthPage({
  api,
  view,
  asked,
  locale,
  refreshKey,
  onNavigate,
  onSetup,
}: {
  api: HealthApi;
  view: "health" | "check-in";
  asked?: Moment;
  locale: string;
  refreshKey?: number;
  onNavigate?: (target: RoomTarget) => void;
  onSetup?: () => void;
}) {
  const t = healthLabelsFor(locale);
  const health = useHealth(api, refreshKey);
  const now = new Date();
  if (view === "check-in" && health.read && !health.read.held)
    return <CheckInView health={health} t={t} asked={asked} now={now} />;
  return (
    <HealthView
      health={health}
      t={t}
      now={now}
      onCheckIn={
        onNavigate &&
        (() =>
          onNavigate({ room: "start", view: "check-in", label: t.howAreYou }))
      }
      onSetup={onSetup}
      sharing={
        api.sharing ? (
          <ShareSwitches
            sharing={api.sharing}
            t={t}
            onlyOff={afterRun(health.failed?.cause)}
            onChanged={readAgain}
          />
        ) : undefined
      }
    />
  );
}
