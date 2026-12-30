import { Row } from "../../mcp-apps/ui/row";
import type { HealthLabels } from "./labels";
import { startLine, type HealthSummary } from "./model";
import { valueText } from "./words";

/**
 * Start's one line of health, over today's pace: last night's recorded sleep beside the owner's own average, and the
 * movement so far today. It opens Hälsa. Nothing at all is drawn when neither was recorded.
 */
export function HealthLine({
  measured,
  t,
  now,
  onOpen,
}: {
  measured: readonly HealthSummary[] | undefined;
  t: HealthLabels;
  now: Date;
  onOpen?: () => void;
}) {
  const line = startLine(measured, now);
  if (!line) return null;
  const { sleep, movement } = line;
  const moved =
    movement && t.movedSoFar(valueText(movement.category, movement.value, t));
  const rest =
    sleep &&
    [
      sleep.average && t.ownAverage(valueText("sleep", sleep.average.value, t)),
      moved,
    ].filter(Boolean);
  return (
    <ul className="start-health-line">
      <Row
        primary={
          sleep ? t.sleepLastNight(valueText("sleep", sleep.value, t)) : moved
        }
        secondary={rest?.length ? rest.join("\u00a0· ") : undefined}
        navigates={Boolean(onOpen)}
        onOpen={onOpen}
      />
    </ul>
  );
}

/** While data from a backup waits for the owner's answer: the one row of health, to the setup, which asks. */
export function HeldRow({
  t,
  onOpen,
}: {
  t: HealthLabels;
  onOpen?: () => void;
}) {
  return (
    <Row
      primary={t.held}
      secondary={<span className="start-home-meta">{t.heldWaits}</span>}
      navigates={Boolean(onOpen)}
      onOpen={onOpen}
    />
  );
}
