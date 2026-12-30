/**
 * Texts of health in the Start room (sv and en with equal keys). ADR-018 section 9 binds every sentence here: what was
 * recorded and the owner's own average, never a judgement, a grade, praise or a reminder of what is missing.
 */
import type { Measured, Slot } from "./model";
import type { SharedPart } from "./transport";

const healthEn = {
  dateLocale: "en-GB",
  title: "Health",
  failed: "Couldn’t read your health data",
  category: {
    sleep: "Sleep",
    resting_heart_rate: "Resting heart rate",
    hrv: "Heart rate variability",
    steps: "Steps",
    distance: "Distance",
    active_minutes: "Active time",
    exercise: "Exercise",
  } satisfies Record<Measured, string>,
  /** The value with its unit. */
  value: {
    minutes: (hours: number, minutes: number) =>
      [hours ? `${hours} h` : "", minutes || !hours ? `${minutes} min` : ""]
        .filter(Boolean)
        .join(" "),
    beats: (n: string) => `${n} bpm`,
    millis: (n: string) => `${n} ms`,
    kilometres: (n: string) => `${n} km`,
    steps: (n: string) => (n === "1" ? "1 step" : `${n} steps`),
  },
  sessions: (n: number) => (n === 1 ? "1 session" : `${n} sessions`),
  kinds: {
    walk: "walk",
    run: "run",
    cycle: "cycling",
    strength: "strength",
    swim: "swim",
    other: "other",
  } as Record<string, string | undefined>,
  /** After today's value of what grows through the day. */
  soFar: "so far today",
  lastNight: "last night",
  /** Start's line. */
  sleepLastNight: (value: string) => `Sleep last night: ${value}`,
  movedSoFar: (value: string) => `${value} so far today`,
  ownAverage: (value: string) => `Your average: ${value}`,
  /** In the list of days: what the average is of. */
  averageOf: (value: string, n: number) =>
    `Your average for the last ${n} recorded days: ${value}.`,
  averageOfNights: (value: string, n: number) =>
    `Your average for the last ${n} recorded nights: ${value}.`,
  noAverage: "Your average appears after three recorded days.",
  nothingRecorded: "Nothing recorded",
  source: (app: string, when: string) => `From ${app}, read ${when}.`,
  basis: {
    exercise_sessions:
      "The time is the sum of recorded exercise sessions, since the phone has no measure of activity.",
  } as Record<string, string | undefined>,
  /** The questions of the moment; their own words come from the server. */
  howAreYou: "How are you?",
  /** The headings over the two parts of the week. */
  ownAnswers: "Your answers",
  measured: "Measured",
  skip: "Skip",
  /** The receipt after the last question of a moment, with what was answered. */
  saved: (answers: string) => `Saved. ${answers}`,
  nightWaits:
    "Last night’s sleep is shown once this morning’s questions are answered or skipped.",
  answerNow: "Answer",
  slot: {
    morning: "Morning",
    midday: "Midday",
    evening: "Evening",
  } satisfies Record<Slot, string>,
  change: "Change",
  /** Folds the steps again, with the answer as it is. */
  close: "Close",
  remove: "Delete this day’s answers",
  saveFailed: "Couldn’t save the answer. Try again.",
  removeFailed: "Couldn’t delete the answers. Try again.",
  nothingYet: "Nothing has been recorded yet.",
  /** Beside answers while the owner has paused the questions. */
  paused: "The questions are paused. Your answers are kept.",
  /** The row to the setup while data from a backup waits for the owner's answer. */
  held: "Restored health data",
  heldWaits: "waits for your answer",
  purpose:
    "For personal reflection and planning. Not intended to diagnose, prevent, monitor or treat any condition.",
  settings: "What is read and saved",
  /** In Claude: the two switches, each with the server's own words under it. */
  claude: {
    claude_measured: "Let Claude read what is measured",
    claude_own_answers: "Let Claude read your answers",
  } satisfies Record<SharedPart, string>,
  shareOnPhone:
    "You choose what Claude may read in the phone app, under Settings and Health.",
  shareFailed: "Couldn’t change it. Try again.",
  /** In Claude, in place of the days. */
  afterRun:
    "This conversation has run an automation or an AI step, so health data isn’t read here. Start a new conversation. In Claude Desktop, restart the app. What Claude may read can only be turned off here.",
};

export type HealthLabels = typeof healthEn;

const healthSv: HealthLabels = {
  dateLocale: "sv-SE",
  title: "Hälsa",
  failed: "Kunde inte läsa dina hälsodata",
  category: {
    sleep: "Sömn",
    resting_heart_rate: "Vilopuls",
    hrv: "Pulsvariation",
    steps: "Steg",
    distance: "Sträcka",
    active_minutes: "Aktiv tid",
    exercise: "Träning",
  },
  value: {
    minutes: (hours, minutes) =>
      [hours ? `${hours} h` : "", minutes || !hours ? `${minutes} min` : ""]
        .filter(Boolean)
        .join(" "),
    beats: (n) => `${n} slag/min`,
    millis: (n) => `${n} ms`,
    kilometres: (n) => `${n} km`,
    steps: (n) => `${n} steg`,
  },
  sessions: (n) => `${n} pass`,
  kinds: {
    walk: "promenad",
    run: "löpning",
    cycle: "cykling",
    strength: "styrka",
    swim: "simning",
    other: "annat",
  },
  soFar: "hittills idag",
  lastNight: "i natt",
  sleepLastNight: (value) => `Sömn i natt: ${value}`,
  movedSoFar: (value) => `${value} hittills idag`,
  ownAverage: (value) => `Ditt snitt: ${value}`,
  averageOf: (value, n) =>
    `Ditt snitt för de senaste ${n} registrerade dagarna: ${value}.`,
  averageOfNights: (value, n) =>
    `Ditt snitt för de senaste ${n} registrerade nätterna: ${value}.`,
  noAverage: "Ditt snitt visas efter tre registrerade dagar.",
  nothingRecorded: "Inget registrerat",
  source: (app, when) => `Från ${app}, läst ${when}.`,
  basis: {
    exercise_sessions:
      "Tiden är summan av registrerade träningspass, eftersom telefonen inte har något mått på aktivitet.",
  },
  howAreYou: "Hur är läget?",
  ownAnswers: "Dina svar",
  measured: "Uppmätt",
  skip: "Hoppa över",
  saved: (answers) => `Sparat. ${answers}`,
  nightWaits:
    "Nattens sömn visas när morgonens frågor är besvarade eller överhoppade.",
  answerNow: "Svara",
  slot: { morning: "Morgon", midday: "Mitt på dagen", evening: "Kväll" },
  change: "Ändra",
  close: "Stäng",
  remove: "Radera svaren den här dagen",
  saveFailed: "Kunde inte spara svaret. Försök igen.",
  removeFailed: "Kunde inte radera svaren. Försök igen.",
  nothingYet: "Inget är registrerat än.",
  paused: "Frågorna är pausade. Dina svar finns kvar.",
  held: "Återställd hälsodata",
  heldWaits: "väntar på ditt svar",
  purpose:
    "För egen eftertanke och planering. Inte avsett att diagnostisera, förebygga, övervaka eller behandla något tillstånd.",
  settings: "Vad som läses och sparas",
  claude: {
    claude_measured: "Låt Claude läsa det som mäts",
    claude_own_answers: "Låt Claude läsa dina svar",
  },
  shareOnPhone:
    "Vad Claude får läsa väljer du i telefonappen, under Inställningar och Hälsa.",
  shareFailed: "Kunde inte ändra det. Försök igen.",
  afterRun:
    "Den här konversationen har kört en automation eller ett AI-steg, så hälsodata läses inte här. Starta en ny konversation. I Claude Desktop startar du om appen. Det Claude får läsa kan bara stängas av här.",
};

export function healthLabelsFor(locale: string): HealthLabels {
  return locale.startsWith("en") ? healthEn : healthSv;
}

/** Both languages, for the locale parity test. */
export const healthLabelSets = { sv: healthSv, en: healthEn };
