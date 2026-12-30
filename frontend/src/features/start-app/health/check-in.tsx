import { useEffect, useRef, useState } from "react";

import { Button } from "../../mcp-apps/ui/button";
import { ownerDayPlus, workDate } from "../../mcp-apps/ui/due";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import type { HealthLabels } from "./labels";
import {
  inLocale,
  momentAt,
  pausedAnswers,
  type HealthQuestion,
  type Moment,
} from "./model";
import { ScoreScale, stepWord } from "./score-scale";
import { useCheckIn, type CheckInState } from "./use-check-in";
import type { HealthState } from "./use-health";

/** "Sömn: Bra · Energi: Trött": what was answered, in the words of the steps. */
export function answersText(
  { questions, answers }: Pick<CheckInState, "questions" | "answers">,
  t: HealthLabels,
): string {
  return questions
    .flatMap((question) => {
      const step = answers[question.key];
      return step === undefined
        ? []
        : `${inLocale(question.name, t.dateLocale)}: ${stepWord(question, step, t)}`;
    })
    .join(" · ");
}

/**
 * One question of a check-in (ADR-018 section 1): a tap on a step answers and is saved at once, and the next question
 * takes its place, so the second tap lands where the first one did. "Hoppa över" leaves it out. Nothing says that an
 * answer is missing, and nothing praises one that is there.
 */
export function QuestionPanel({
  question,
  value,
  t,
  onPick,
  onSkip,
}: {
  question: HealthQuestion;
  value?: number;
  t: HealthLabels;
  onPick: (step: number) => void;
  onSkip: () => void;
}) {
  const text = useRef<HTMLParagraphElement>(null);
  // The next question takes the place of the one answered: the focus goes to its text, so it is read.
  const first = useRef(question.key);
  useEffect(() => {
    if (first.current === question.key) return;
    first.current = question.key;
    text.current?.focus();
  }, [question.key]);
  return (
    <div className="start-ask">
      <div className="start-ask__head">
        <p className="start-ask__text" ref={text} tabIndex={-1}>
          {inLocale(question.text, t.dateLocale)}
        </p>
        <Button variant="quiet" onClick={onSkip}>
          {value === undefined ? t.skip : t.close}
        </Button>
      </div>
      <ScoreScale
        // Its own buttons for each question: a step pressed for one is never the pressed look of the next.
        key={question.key}
        question={question}
        value={value}
        onPick={onPick}
        t={t}
      />
    </div>
  );
}

/**
 * "Hur är läget?": the questions of one moment by themselves, from the notification or from Start at any time. Each is
 * asked in turn; then what was answered stands, each with a way to change it.
 */
export function CheckInView({
  health,
  t,
  asked,
  now,
}: {
  health: HealthState;
  t: HealthLabels;
  /** The moment the notification asked about; without one, the present. */
  asked?: Moment;
  now: Date;
}) {
  const moment = asked ?? momentAt(now);
  const checkIn = useCheckIn(health, moment);
  const [editing, setEditing] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const { questions, answers, next, answer, skip } = checkIn;
  const current = questions.find((item) => item.key === editing) ?? next;
  // The panel left with the pressed button: the focus goes to the answers that took its place.
  const asking = useRef(current !== undefined);
  useEffect(() => {
    if (asking.current && !current) root.current?.focus();
    asking.current = current !== undefined;
  }, [current]);
  const { remove } = health;
  const run = (failure: string, write: Promise<unknown>) => {
    setFailed(undefined);
    write.catch(() => setFailed(failure));
  };
  const answered = questions.some((item) => answers[item.key] !== undefined);
  const day =
    moment.day === ownerDayPlus(now, 0)
      ? ""
      : ` ${workDate(moment.day, now, t.dateLocale, { inline: true })}`;
  return (
    <article className="sidekick-start start-check-in">
      <div className="start-check-in__title">
        <h2 className="start-inbox-title">{t.howAreYou}</h2>
        <p className="sk-card__meta">{`${t.slot[moment.slot]}${day}`}</p>
      </div>
      {pausedAnswers(health.read) ? (
        <p className="start-health-note">{t.paused}</p>
      ) : null}
      {current && answer ? (
        <QuestionPanel
          question={current}
          value={answers[current.key]}
          t={t}
          onPick={(step) => {
            setEditing(undefined);
            run(t.saveFailed, answer(current, step));
          }}
          onSkip={() => {
            setEditing(undefined);
            if (answers[current.key] === undefined) skip(current);
          }}
        />
      ) : (
        <div ref={root} tabIndex={-1} className="start-check-in__answers">
          {questions.map((item) => {
            const step = answers[item.key];
            const name = inLocale(item.name, t.dateLocale);
            return (
              <div key={item.key} className="start-ask__head">
                <p className="start-ask__text">
                  {name}
                  {step === undefined ? null : (
                    <>
                      {": "}
                      <strong>{stepWord(item, step, t)}</strong>
                    </>
                  )}
                </p>
                {answer ? (
                  <Button
                    variant="quiet"
                    aria-label={`${step === undefined ? t.answerNow : t.change}: ${name}`}
                    onClick={() => setEditing(item.key)}
                  >
                    {step === undefined ? t.answerNow : t.change}
                  </Button>
                ) : null}
              </div>
            );
          })}
          {answered && remove ? (
            <Button
              variant="quiet"
              className="start-check-in__remove"
              onClick={() => run(t.removeFailed, remove(moment.day))}
            >
              {t.remove}
            </Button>
          ) : null}
        </div>
      )}
      {failed ? (
        <ErrorNotice locale={t.dateLocale} placement="row" message={failed} />
      ) : null}
    </article>
  );
}
