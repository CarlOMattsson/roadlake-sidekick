/** Health values, days and sources in words. */
import { ownerDayPlus, workDate } from "../../mcp-apps/ui/due";
import type { HealthLabels } from "./labels";
import {
  growing,
  type Average,
  type HealthSummary,
  type Measured,
} from "./model";

/** "5 h 40 min", "6 340 steg", "4,2 km", "58 slag/min". */
export function valueText(
  category: Measured,
  value: number,
  t: HealthLabels,
): string {
  const number = (n: number, digits = 0) =>
    n.toLocaleString(t.dateLocale, { maximumFractionDigits: digits });
  switch (category) {
    case "steps":
      return t.value.steps(number(value));
    case "distance":
      return t.value.kilometres(number(value / 1000, 1));
    case "resting_heart_rate":
      return t.value.beats(number(value));
    case "hrv":
      return t.value.millis(number(value));
    default:
      return t.value.minutes(Math.floor(value / 60), value % 60);
  }
}

/** "35 min · 1 pass, promenad": an exercise day says what it was. */
export function sessionsText(
  row: HealthSummary,
  t: HealthLabels,
): string | undefined {
  if (!row.sessions) return undefined;
  const kinds = (row.kinds ?? []).flatMap((kind) => t.kinds[kind] ?? []);
  return [t.sessions(row.sessions), ...kinds].join(", ");
}

/** When the latest value is from: "i natt", "hittills i dag", else its day. */
export function whenText(
  row: Pick<HealthSummary, "category" | "day">,
  now: Date,
  t: HealthLabels,
): string {
  if (row.day !== ownerDayPlus(now, 0))
    return workDate(row.day, now, t.dateLocale, { inline: true });
  return growing(row.category) ? t.soFar : t.lastNight;
}

const SOURCES: Record<string, string | undefined> = {
  "com.google.android.apps.fitness": "Google Fit",
  "com.fitbit.FitbitMobile": "Fitbit",
  "com.sec.android.app.shealth": "Samsung Health",
  "com.google.android.apps.healthdata": "Health Connect",
};
/** The app the phone read from, by name where it is a known one. */
export const sourceName = (app: string) => SOURCES[app] ?? app;

/** The categories of the night, whose days are counted as nights. */
const NIGHTLY: readonly Measured[] = ["sleep", "resting_heart_rate", "hrv"];

/** What the average is of, or when there will be one. */
export function averageText(
  category: Measured,
  average: Average | undefined,
  t: HealthLabels,
): string {
  if (!average) return t.noAverage;
  return (NIGHTLY.includes(category) ? t.averageOfNights : t.averageOf)(
    valueText(category, average.value, t),
    average.of,
  );
}
