/**
 * Health in the shape the reads answer (ADR-018), for the simulated phone and the view tests. The day is Monday
 * 23 November 2026 in the owner's zone, as in start-home-fixtures.ts. Synthetic data only.
 */
import type {
  CheckIn,
  HealthQuestion,
  HealthRead,
  HealthSummary,
  Measured,
  Slot,
} from "../../src/features/start-app/health/model";

/** "2026-11-23" and the days before it. */
export const dayBack = (back: number) =>
  new Date(Date.UTC(2026, 10, 23 - back)).toISOString().slice(0, 10);

/** One value per day, today first; `null` where nothing was recorded. */
const series = (
  category: Measured,
  values: readonly (number | null)[],
  extra: Partial<HealthSummary> = {},
): HealthSummary[] =>
  values.flatMap((value, back) =>
    value === null
      ? []
      : [
          {
            category,
            day: dayBack(back),
            value,
            basis: "total",
            source: "com.fitbit.FitbitMobile",
            read_at: `${dayBack(back)}T06:12:00Z`,
            ...extra,
          },
        ],
  );

export const measured: HealthSummary[] = [
  ...series("sleep", [
    340,
    415,
    452,
    null,
    398,
    431,
    405,
    420,
    388,
    441,
    402,
    419,
    377,
    433,
    410,
    408,
  ]),
  ...series("resting_heart_rate", [
    58,
    57,
    56,
    null,
    58,
    57,
    57,
    58,
    56,
    57,
    58,
    57,
    56,
    57,
  ]),
  ...series("hrv", [38, 44, 46, null, 41, 43, 42, 45, 44, 40, 43, 42, 44, 41]),
  ...series(
    "steps",
    [
      2340, 9120, 11480, 6340, 5210, 7730, 6890, 8120, 4300, 7020, 6600, 7450,
      5980, 8230,
    ],
  ),
  ...series(
    "distance",
    [
      1700, 6900, 8800, 4700, 3900, 5800, 5200, 6100, 3200, 5300, 4900, 5600,
      4500, 6200,
    ],
  ),
  ...series(
    "active_minutes",
    [18, 64, 92, 35, 22, 48, 41, 55, 19, 44, 38, 47, 33, 58],
    { basis: "activity_intensity" },
  ),
  ...series(
    "exercise",
    [null, 42, 75, null, null, 31, null, 40, null, null, 35, null, null, 38],
    { sessions: 1, kinds: ["walk"] },
  ),
];

const label = (sv: string, en: string) => ({ sv, en });

const daily = {
  instrument_version: 1,
  minimum: 1,
  maximum: 5,
  frequency: "daily",
} as const;
type Words = readonly (readonly [sv: string, en: string])[];
const question = (
  slot: Slot,
  key: string,
  name: HealthQuestion["name"],
  text: HealthQuestion["text"],
  steps: Words,
): HealthQuestion => {
  const labels = steps.map(([sv, en]) => label(sv, en));
  return {
    ...daily,
    instrument: slot,
    slot,
    key,
    name,
    text,
    labels,
    low: labels[0]!,
    high: labels.at(-1)!,
  };
};
const ENERGY = [
  label("Pigghet", "Energy"),
  label("Hur pigg är du just nu?", "How energetic do you feel right now?"),
  [
    ["Helt slut", "Exhausted"],
    ["Trött", "Tired"],
    ["Mitt emellan", "In between"],
    ["Pigg", "Energetic"],
    ["Mycket pigg", "Very energetic"],
  ],
] as const;
const FELT: Words = [
  ["Mycket dåligt", "Very bad"],
  ["Dåligt", "Bad"],
  ["Varken bra eller dåligt", "Neither good nor bad"],
  ["Bra", "Good"],
  ["Mycket bra", "Very good"],
];
/** The two short pairs of the day, and the midday one, as ADR-018 section 1 words them. */
export const questions: HealthQuestion[] = [
  question(
    "morning",
    "sleep_quality",
    label("Sömn", "Sleep"),
    label("Hur sov du i natt?", "How did you sleep last night?"),
    [
      ["Mycket dåligt", "Very badly"],
      ["Dåligt", "Badly"],
      ["Varken bra eller dåligt", "Neither well nor badly"],
      ["Bra", "Well"],
      ["Mycket bra", "Very well"],
    ],
  ),
  question("morning", "energy", ...ENERGY),
  question(
    "midday",
    "wellbeing",
    label("Mående", "Wellbeing"),
    label("Hur mår du just nu?", "How do you feel right now?"),
    FELT,
  ),
  question("midday", "energy", ...ENERGY),
  question(
    "evening",
    "wellbeing",
    label("Mående", "Wellbeing"),
    label(
      "Hur har du mått i dag, på det stora hela?",
      "Overall, how have you felt today?",
    ),
    FELT,
  ),
  question(
    "evening",
    "stress",
    label("Stress", "Stress"),
    label(
      "Hur stressad har du känt dig i dag?",
      "How stressed have you felt today?",
    ),
    [
      ["Inte alls", "Not at all"],
      ["Lite", "A little"],
      ["Måttligt", "Moderately"],
      ["Ganska mycket", "Quite a lot"],
      ["Väldigt mycket", "Very much"],
    ],
  ),
];

/** One pair answered, `back` days ago. */
export const answered = (
  back: number,
  slot: Slot,
  answers: CheckIn["answers"],
): CheckIn => ({
  instrument: slot,
  instrument_version: 1,
  day: dayBack(back),
  slot,
  answers,
});
export const checkIns: CheckIn[] = [
  answered(1, "morning", { sleep_quality: 4, energy: 4 }),
  answered(1, "evening", { wellbeing: 4, stress: 2 }),
  answered(2, "morning", { sleep_quality: 5, energy: 4 }),
  answered(2, "evening", { wellbeing: 4 }),
  answered(3, "evening", { wellbeing: 3, stress: 4 }),
  answered(4, "morning", { sleep_quality: 2, energy: 2 }),
  answered(4, "evening", { wellbeing: 3, stress: 3 }),
  answered(6, "morning", { sleep_quality: 3, energy: 3 }),
];

/** Morning and evening, as they are when the owner has turned the questions on. */
export const hours = [
  { slot: "morning", from: 450, until: 600 },
  { slot: "evening", from: 1230, until: 1350 },
] as const;

export const fullHealth: HealthRead = {
  measured,
  check_ins: checkIns,
  questions,
  recording: true,
  hours,
};
