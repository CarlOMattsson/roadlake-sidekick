import { Segmented } from "../../mcp-apps/ui/segmented";
import type { HomeLabels } from "./labels";
import { DAY_PACES, type DayPace } from "./next-step-model";

/**
 * Today's pace, one row under "Nästa steg": the three choices with today's pressed. One tap chooses; "Som vanligt"
 * takes a choice back. It orders the next step and changes no task.
 */
export function PaceRow({
  value,
  t,
  onChoose,
}: {
  value: DayPace;
  t: HomeLabels;
  onChoose: (pace: DayPace) => void;
}) {
  return (
    <div className="start-pace">
      <Segmented
        label={t.pace.label}
        options={DAY_PACES.map((pace) => ({
          value: pace,
          label: t.pace[pace],
        }))}
        value={value}
        onChange={onChoose}
      />
    </div>
  );
}
