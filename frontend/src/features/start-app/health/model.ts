/**
 * Health in the Start room (ADR-018), the pure part: the days the server holds, the owner's own average and what a line
 * may say of them. Every comparison is with the owner's own average, computed here when it is read and never stored. A
 * day without a value is absent: it is never drawn or said as zero.
 */
import {
  ownerDayPlus,
  ownerMinuteOf,
  parseDueDay,
} from "../../mcp-apps/ui/due";

/** The night first, then the movement, in the order the view lists them. */
export const MEASURED = [
  "sleep",
  "resting_heart_rate",
  "hrv",
  "steps",
  "distance",
  "active_minutes",
  "exercise",
] as const;
export type Measured = (typeof MEASURED)[number];

/** One category and one day: minutes, steps, metres, beats per minute or milliseconds, always a whole number. */
export type HealthSummary = {
  category: Measured;
  /** The owner's calendar day; for the night, the day of waking. */
  day: string;
  value: number;
  /** A closed code for what the value means. Two codes are never compared. */
  basis: string;
  /** The package of the app the phone read it from. */
  source: string;
  /** When the phone read it. */
  read_at: string;
  /** Exercise only: how many sessions, and their kinds. */
  sessions?: number | null;
  kinds?: readonly string[] | null;
};

export const SLOTS = ["morning", "midday", "evening"] as const;
export type Slot = (typeof SLOTS)[number];

export type Localized = { sv: string; en: string };
/**
 * One question as the server words it (GET /health/questions). It is data, so its words, its scale and when it may be
 * asked change with the server's version and never with this code.
 */
export type HealthQuestion = {
  instrument: string;
  /** Stored with every answer. */
  instrument_version: number;
  key: string;
  /** A short name, for a list of answers. */
  name: Localized;
  text: Localized;
  /** What the ends of the scale mean, for a scale without a word for every step. */
  low: Localized;
  high: Localized;
  /** What every step means, from the lowest. */
  labels?: readonly Localized[] | null;
  minimum: number;
  maximum: number;
  /** The part of the day its pair belongs to; none for a question asked now and then. */
  slot: Slot | null;
  frequency: "daily" | "weekly";
};

/** One check-in: the day, and for a daily question the part of the day, never the time. */
export type CheckIn = {
  instrument: string;
  instrument_version: number;
  day: string;
  slot: Slot | null;
  /** Question key to the step chosen; a question left out is absent. In a write only what was answered now. */
  answers: Readonly<Record<string, number>>;
};

/**
 * What one reader may see. `measured` and `check_ins` are absent when that part is not shared with this reader (or is
 * turned off): the two are agreed to separately. `questions` come with the answers, also while no new ones are saved, since
 * they hold the answers' words.
 */
export type HealthRead = {
  measured?: readonly HealthSummary[];
  check_ins?: readonly CheckIn[];
  questions?: readonly HealthQuestion[];
  /** An answer given here would be saved. False: the owner has paused the questions. Absent: not from here. */
  recording?: boolean;
  /** When the phone asks, by the owner's own choice, in minutes after midnight. Absent where nothing is asked. */
  hours?: readonly { slot: Slot; from: number; until: number }[];
  /** The phone's server holds data from a backup and uses none of it until the owner has answered in the setup. */
  held?: true;
};
/** There are answers, and the owner has paused the questions. */
export const pausedAnswers = (read: HealthRead | undefined) =>
  read?.recording === false && Boolean(read.check_ins?.length);

/** One part of one day: what a check-in is about. */
export type Moment = { day: string; slot: Slot };

/** The moment a notification asked about, as the phone hands it over; anything else is none. */
export function momentOf(value: unknown): Moment | undefined {
  const { day, slot } = (value ?? {}) as Partial<Record<string, unknown>>;
  return typeof day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    SLOTS.includes(slot as Slot)
    ? { day, slot: slot as Slot }
    : undefined;
}

/** How many days a category lists, and how many earlier recorded days its average is of. */
export const SHOWN_DAYS = 7;
export const AVERAGE_DAYS = 14;
/** Fewer recorded days than this say too little to be called an average. */
const AVERAGE_MIN = 3;
/** The categories that grow through the day: today's value is so far, and is not compared. */
const GROWING: readonly Measured[] = [
  "steps",
  "distance",
  "active_minutes",
  "exercise",
];
export const growing = (category: Measured) => GROWING.includes(category);

export type Average = { value: number; of: number };

/** One category as the view draws it. */
export type HealthRow = {
  category: Measured;
  latest: HealthSummary;
  /** The value is today's and still grows. */
  soFar: boolean;
  average?: Average;
  /** The shown days, oldest first; `undefined` where nothing was recorded. */
  days: (HealthSummary | undefined)[];
};

/** The owner's mean over the last recorded days before `day`, of the same kind as `like`. */
export function averageBefore(
  rows: readonly HealthSummary[],
  like: HealthSummary,
): Average | undefined {
  const earlier = rows
    .filter(
      (row) =>
        row.category === like.category &&
        row.basis === like.basis &&
        row.day < like.day,
    )
    .sort((a, b) => (a.day < b.day ? 1 : -1))
    .slice(0, AVERAGE_DAYS);
  if (earlier.length < AVERAGE_MIN) return undefined;
  const sum = earlier.reduce((total, row) => total + row.value, 0);
  return { value: Math.round(sum / earlier.length), of: earlier.length };
}

/** The last `count` days up to and with today, oldest first. */
export function lastDays(now: Date, count = SHOWN_DAYS): string[] {
  return Array.from({ length: count }, (_, index) =>
    ownerDayPlus(now, index - count + 1),
  );
}

/** A row for each category with a value among the shown days, in the order of MEASURED. */
export function healthRows(
  rows: readonly HealthSummary[],
  now: Date,
): HealthRow[] {
  const days = lastDays(now);
  const today = days[days.length - 1]!;
  return MEASURED.flatMap((category) => {
    const own = rows.filter((row) => row.category === category);
    const shown = days.map((day) => own.find((row) => row.day === day));
    const latest = shown.findLast((row) => row !== undefined);
    if (!latest) return [];
    return [
      {
        category,
        latest,
        soFar: latest.day === today && growing(category),
        average: averageBefore(own, latest),
        days: shown,
      },
    ];
  });
}

/** The measured days without last night's sleep: it is not shown while the morning's questions stand. */
export function withoutLastNight(
  rows: readonly HealthSummary[] | undefined,
  now: Date,
): HealthSummary[] | undefined {
  const today = ownerDayPlus(now, 0);
  return rows?.filter((row) => row.category !== "sleep" || row.day !== today);
}

/** What Start's one line has to say: last night's sleep, and the movement so far today. Undefined: no line. */
export type StartLine = {
  sleep?: { value: number; average?: Average };
  movement?: HealthSummary;
};

/** Steps first; without them the active time, then the distance. */
const START_MOVEMENT = ["steps", "active_minutes", "distance"] as const;

export function startLine(
  rows: readonly HealthSummary[] | undefined,
  now: Date,
): StartLine | undefined {
  const today = ownerDayPlus(now, 0);
  const of = (category: Measured) =>
    rows?.find((row) => row.category === category && row.day === today);
  const night = of("sleep");
  const movement = START_MOVEMENT.map(of).find((row) => row !== undefined);
  if (!night && !movement) return undefined;
  return {
    sleep: night && {
      value: night.value,
      average: averageBefore(rows ?? [], night),
    },
    movement,
  };
}

/** The part of the day an answer belongs to, by the owner's clock. */
export function slotAt(now: Date): Slot {
  const hour = ownerMinuteOf(now) / 60;
  return hour < 11 ? "morning" : hour < 16 ? "midday" : "evening";
}

/** The moment the phone is asking about right now. After its hours a question is gone, and nothing says so. */
export function askedNow(read: HealthRead, now: Date): Moment | undefined {
  const minute = ownerMinuteOf(now);
  const hours = read.hours?.find(
    ({ from, until }) => minute >= from && minute < until,
  );
  return hours && { day: ownerDayPlus(now, 0), slot: hours.slot };
}

/** The present moment, asked about or not. */
export const momentAt = (now: Date): Moment => ({
  day: ownerDayPlus(now, 0),
  slot: slotAt(now),
});

/** The daily questions of one part of the day: one instrument, at most a pair. */
export function questionsAt(
  read: Pick<HealthRead, "questions"> | undefined,
  slot: Slot,
): HealthQuestion[] {
  const open = (read?.questions ?? []).filter(
    (item) => item.frequency === "daily" && item.slot === slot,
  );
  return open.filter((item) => item.instrument === open[0]!.instrument);
}

export function checkInAt(
  read: HealthRead,
  instrument: string,
  { day, slot }: Moment,
): CheckIn | undefined {
  return read.check_ins?.find(
    (row) =>
      row.instrument === instrument && row.day === day && row.slot === slot,
  );
}

/** One of the owner's questions over the shown days: each day's steps, in the order of the day. */
export type AnswerRow = {
  question: HealthQuestion;
  days: number[][];
  /** The part of the day, where another row has the same name. */
  slot?: Slot;
};

/**
 * The daily questions with an answer among the shown days. The same question asked in two parts of the day is one row.
 * Only answers to the version asked now: two versions are never put in one comparison.
 */
export function answerRows(read: HealthRead, now: Date): AnswerRow[] {
  const rows = new Map<string, AnswerRow>();
  const days = lastDays(now);
  for (const question of read.questions ?? []) {
    if (question.frequency !== "daily") continue;
    // One key may be worded for the moment in one part of the day and for the whole day in another: two rows.
    const name = `${question.key}/${question.text.en}`;
    const row = rows.get(name) ?? { question, days: days.map(() => []) };
    rows.set(name, row);
    const { slot } = question;
    if (!slot) continue;
    days.forEach((day, index) => {
      const held = checkInAt(read, question.instrument, { day, slot });
      const step = held?.answers[question.key];
      if (
        step !== undefined &&
        held?.instrument_version === question.instrument_version
      )
        row.days[index]!.push(step);
    });
  }
  const answered = [...rows.values()].filter((row) =>
    row.days.some((day) => day.length),
  );
  return answered.map((row) =>
    answered.some(
      (other) =>
        other !== row && other.question.name.en === row.question.name.en,
    )
      ? { ...row, slot: row.question.slot ?? undefined }
      : row,
  );
}

export const inLocale = (text: Localized, locale: string) =>
  locale.startsWith("en") ? text.en : text.sv;

/** "2026-12-30" as the noon of that day in UTC, so no zone moves it when it is formatted. */
export function noonOf(day: string): Date {
  return new Date((parseDueDay(day) ?? 0) * 86_400_000 + 43_200_000);
}
