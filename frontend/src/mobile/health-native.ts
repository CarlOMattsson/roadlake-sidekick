/**
 * The Capacitor plugin `SidekickHealth`: daily summaries read from Health Connect on the phone, what the owner has
 * agreed to, the answers on their way to the server, and the daily question's times (ADR-018). The Kotlin side is
 * android/app/src/main/kotlin/com/roadlake/sidekick/health/ over the `:health` module.
 *
 * Contract:
 * - The page reads consents, their texts, questions, history and check-ins from the server itself, with GET through
 *   `SidekickNative.request` on `/companion/v1/health/`. Every change goes through this plugin, which holds the
 *   consent ids, the queue and what the phone has seen of the server's deletions.
 * - The server decides whether the health features exist. While `feature` is `off` (the server says so, or has never
 *   answered) nothing is read, asked for or scheduled, and every change rejects with `feature_off`.
 * - Everything is off until the owner turns it on: reading (per category, on this phone), storage on the server (per
 *   category, with the consent text's version) and the daily question (no times).
 * - A missing value is absent, never zero. No time of day of a record, no stage, id, route, title or note crosses
 *   the bridge. Values live in memory in the page: never put them in storage, a log or a URL.
 * - Every method rejects with a closed code in `code`: `health_failed`, `feature_off`, `not_paired`, `network`,
 *   `bad_request`, or the server's refusal (`consent_changed`, `not_shared`, `held`, ...).
 */
import { registerPlugin } from "@capacitor/core";

export type HealthCategory =
  | "sleep"
  | "steps"
  | "distance"
  | "active_minutes"
  | "exercise"
  | "resting_heart_rate"
  | "hrv";

/** `check_ins` has a storage consent but nothing to read. */
export type HealthStorageCategory = HealthCategory | "check_ins";

/** What the owner says yes to: storing a category, or letting Claude read a group. */
export type HealthPurpose =
  HealthStorageCategory | "claude_measured" | "claude_own_answers";

/**
 * Health Connect on this phone. `missing`: not installed. `needs_update`: installed but too old. `old_android`: below
 * Android 9, which Health Connect does not support.
 */
export type HealthAvailability =
  "available" | "missing" | "needs_update" | "old_android";

/**
 * `off`: reading is not turned on. `unavailable`: see `availability`. `not_allowed`: Android's permission is not
 * given, or has been taken back. `no_data`: allowed, nothing recorded in the days read. `failed`: the last read did
 * not get through; what is shown is from before.
 */
export type HealthReadState =
  "off" | "unavailable" | "not_allowed" | "no_data" | "failed" | "ready";

/** `deleting`: withdrawn on the phone, and the server has not yet confirmed that it has deleted. */
export type HealthStorage = "off" | "on" | "paused" | "deleting";

/**
 * The server's codes. `time_asleep` or `session` for sleep; `activity_intensity` or `exercise_sessions` for active
 * minutes; `total` for steps and distance; `sessions`, `recorded` and `rmssd` for exercise, resting heart rate and HRV.
 */
export type HealthBasis =
  | "time_asleep"
  | "session"
  | "total"
  | "activity_intensity"
  | "exercise_sessions"
  | "sessions"
  | "recorded"
  | "rmssd";

export type HealthExerciseKind =
  "walk" | "run" | "cycle" | "strength" | "swim" | "other";

export type HealthDay = {
  /** `YYYY-MM-DD` in the owner's time zone; for sleep the day of waking. */
  day: string;
  /** Minutes (sleep, active_minutes, exercise), steps, metres, beats per minute or milliseconds. */
  value: number;
  basis: HealthBasis;
  /** The package of the app the number comes from; with several, the one that contributed most. */
  source: string;
  /** False for movement on the current day, which is not over. */
  complete: boolean;
  /** When the phone read it, ISO 8601. */
  readAt: string;
  sessions?: number;
  kinds?: HealthExerciseKind[];
};

export type HealthCategoryStatus = {
  category: HealthCategory;
  /** The owner's switch for reading on this phone. */
  reading: boolean;
  storage: HealthStorage;
  state: HealthReadState;
  /** The latest day with a value, from the last read. */
  latest?: HealthDay;
};

export type HealthStatus = {
  feature: "on" | "off";
  availability: HealthAvailability;
  paired: boolean;
  categories: HealthCategoryStatus[];
  checkIns: { storage: HealthStorage };
  /** Withdrawn here and not yet confirmed by the server, `claude_measured` and `claude_own_answers` included. */
  deleting: HealthPurpose[];
  /** How many summaries and answers wait to be sent. */
  waiting: number;
  /** The server holds the health data after a restore and takes no upload until the owner has answered. */
  held: boolean;
};

export type HealthQuestionSlot = "morning" | "midday" | "evening";

/**
 * One slot's question and the hours it may be asked in. The instrument, version and text (the first question of the
 * slot's pair) come from `GET health/questions`; the hours are the owner's choice. The notification is shown only while
 * the check-ins are stored and not paused, only between `from` and `until`, is gone after at most three hours, and opens
 * `sidekick://open?view=checkin&instrument=..&version=..&slot=..&day=..`.
 */
export type HealthQuestion = {
  slot: HealthQuestionSlot;
  instrument: string;
  version: number;
  /** Minutes after midnight in the owner's time zone; `until` is later the same day, 1440 at the latest. */
  from: number;
  until: number;
  /** 1: every day. 7: once a week. */
  everyDays: number;
  text: { sv: string; en: string };
};

/** The hours to offer when the owner turns the questions on. Morning and evening are on then, midday is not. */
export const HEALTH_QUESTION_HOURS: Record<
  HealthQuestionSlot,
  { from: number; until: number; on: boolean }
> = {
  morning: { from: 7 * 60 + 30, until: 10 * 60, on: true },
  midday: { from: 12 * 60, until: 14 * 60, on: false },
  evening: { from: 20 * 60 + 30, until: 22 * 60 + 30, on: true },
};

/**
 * `evening_only` after three days with a question and no answer (the last slot of the day is still asked), `paused`
 * after seven more: show one quiet line in the settings. An answer, or `resumeQuestions`, restores `all`.
 */
export type HealthAskingMode = "all" | "evening_only" | "paused";

export type HealthQuestions = {
  questions: HealthQuestion[];
  mode: HealthAskingMode;
  /** Android lets Sidekick show the question's notification. */
  notificationsAllowed: boolean;
};

export interface SidekickHealthPlugin {
  /** From what the phone knows; reads nothing and sends nothing. */
  status(): Promise<HealthStatus>;
  /**
   * Asks the server what is on, sends what waits, reads the allowed categories and uploads those the owner stores.
   * Call it when the health screens open and on an explicit refresh: `feature` is `off` until the server has been
   * asked, and `status()` does not ask.
   */
  refresh(): Promise<HealthStatus>;
  /**
   * The read switches. Turning some on asks for their Android permissions in one question; give them together when the
   * owner turns on a group.
   */
  setReading(options: {
    categories: HealthCategory[];
    on: boolean;
  }): Promise<HealthStatus>;
  /** The owner's yes, with the `consent_version` of the text they saw. */
  allow(options: {
    purpose: HealthPurpose;
    version: number;
  }): Promise<HealthStatus>;
  /** Pause stops reading and uploading (or Claude's reading); what is stored stays. */
  pause(options: {
    purpose: HealthPurpose;
    paused: boolean;
  }): Promise<HealthStatus>;
  /**
   * Ends a consent. For a category, reading stops and the phone's queue is erased at once, and the server is asked to
   * delete. Without a network the request is repeated; the purpose is in `deleting` until the server has confirmed.
   */
  withdraw(options: { purpose: HealthPurpose }): Promise<HealthStatus>;
  /** Deletes what the server has of a category and keeps collecting from today. Needs the server. */
  deleteData(options: {
    category: HealthStorageCategory;
  }): Promise<HealthStatus>;
  /**
   * The owner's answer while `held`: `keep` what the server has and go on, or `delete` it. Only this call says what the
   * phone has seen, without which the server holds the data again. Needs the server.
   */
  answerHeld(options: { answer: "keep" | "delete" }): Promise<HealthStatus>;
  /**
   * Records answers, only those given now (the others of the pair stay): kept sealed on the phone until the server has
   * them. `sent` false: they wait. Also marks the slot's question for that day as done.
   */
  recordCheckIn(options: {
    instrument: string;
    version: number;
    day: string;
    slot?: HealthQuestionSlot;
    answers: Record<string, number>;
  }): Promise<{ sent: boolean }>;
  /** Takes back a day's answers. Needs the server. */
  deleteCheckIns(options: { day: string }): Promise<void>;
  questions(): Promise<HealthQuestions>;
  /**
   * Replaces the questions; an empty list turns them off. At most one per slot. Asks for the
   * notification permission when it is needed.
   */
  setQuestions(options: {
    questions: HealthQuestion[];
  }): Promise<HealthQuestions>;
  /**
   * The slot's question for that day is over, answered or `skipped` in the app: take its notification down and do not
   * ask. `recordCheckIn` does this itself for an answer.
   */
  questionAnswered(options: {
    day: string;
    slot: HealthQuestionSlot;
    skipped?: boolean;
  }): Promise<void>;
  /** The owner wants to be asked again. */
  resumeQuestions(): Promise<HealthQuestions>;
  /** Health Connect's own settings, or its store page when it is missing or too old. */
  openSettings(): Promise<{ opened: boolean }>;
}

const UNSUPPORTED: HealthStatus = {
  feature: "off",
  availability: "missing",
  paired: false,
  categories: [],
  checkIns: { storage: "off" },
  deleting: [],
  waiting: 0,
  held: false,
};

/** A browser has no Health Connect: the stand-in says so and does nothing. */
function webStandIn(): SidekickHealthPlugin {
  const status = () => Promise.resolve(UNSUPPORTED);
  const questions = (): Promise<HealthQuestions> =>
    Promise.resolve({
      questions: [],
      mode: "all",
      notificationsAllowed: false,
    });
  return {
    status,
    refresh: status,
    setReading: status,
    allow: status,
    pause: status,
    withdraw: status,
    deleteData: status,
    answerHeld: status,
    recordCheckIn: () => Promise.resolve({ sent: false }),
    deleteCheckIns: () => Promise.resolve(),
    questions,
    setQuestions: questions,
    questionAnswered: () => Promise.resolve(),
    resumeQuestions: questions,
    openSettings: () => Promise.resolve({ opened: false }),
  };
}

export const SidekickHealth = registerPlugin<SidekickHealthPlugin>(
  "SidekickHealth",
  { web: webStandIn },
);
