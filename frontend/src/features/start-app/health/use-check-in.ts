import { useSyncExternalStore } from "react";

import {
  checkInAt,
  questionsAt,
  type HealthQuestion,
  type HealthRead,
  type Moment,
} from "./model";
import type { HealthState } from "./use-health";

/** The questions skipped while the app is open ("day/slot/key"). They are kept nowhere else, and no answer is. */
let skipped: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const nameOf = ({ day, slot }: Moment, key: string) => `${day}/${slot}/${key}`;

function setSkipped(name: string, on: boolean) {
  const next = new Set(skipped);
  if (on) next.add(name);
  else next.delete(name);
  skipped = next;
  for (const listener of listeners) listener();
}

function useSkipped(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => skipped,
  );
}

/** The questions of a moment that are neither answered nor skipped. */
function openQuestions(
  read: HealthRead | undefined,
  moment: Moment | undefined,
  without: ReadonlySet<string>,
): HealthQuestion[] {
  if (!read || !moment) return [];
  return questionsAt(read, moment.slot).filter(
    (item) =>
      checkInAt(read, item.instrument, moment)?.answers[item.key] ===
        undefined && !without.has(nameOf(moment, item.key)),
  );
}

export type CheckInState = {
  questions: HealthQuestion[];
  /** The next question to answer: neither answered nor skipped. */
  next?: HealthQuestion;
  /** The step answered, by question key. */
  answers: Readonly<Record<string, number>>;
  /** Saves one answer at once. Absent where nothing can be saved. */
  answer?: (question: HealthQuestion, step: number) => Promise<unknown>;
  skip: (question: HealthQuestion) => void;
};

/** The questions of one moment as they stand, and the ways to answer or skip each. */
export function useCheckIn(
  health: HealthState,
  moment: Moment | undefined,
): CheckInState {
  const without = useSkipped();
  const { read, record } = health;
  const questions = moment ? questionsAt(read, moment.slot) : [];
  const answers =
    (read &&
      moment &&
      questions[0] &&
      checkInAt(read, questions[0].instrument, moment)?.answers) ??
    {};
  return {
    questions,
    next: openQuestions(read, moment, without)[0],
    answers,
    answer:
      record &&
      moment &&
      (({ instrument, instrument_version, key }, step) => {
        setSkipped(nameOf(moment, key), false);
        return record({
          instrument,
          instrument_version,
          ...moment,
          // Only this one: what is on screen may be older than a deletion made elsewhere.
          answers: { [key]: step },
        });
      }),
    skip: ({ key }) => {
      if (!moment) return;
      setSkipped(nameOf(moment, key), true);
      if (!openQuestions(read, moment, skipped).length)
        health.skipped?.(moment);
    },
  };
}
