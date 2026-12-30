import type { CSSProperties } from "react";

import { KeyScope } from "../../mcp-apps/ui/key-scope";
import type { HealthLabels } from "./labels";
import { inLocale, type HealthQuestion } from "./model";

/** The word of one step: its own label, else what an end of the scale means, else its number. */
export function stepWord(
  { minimum, maximum, low, high, labels }: HealthQuestion,
  step: number,
  t: HealthLabels,
): string {
  const text =
    labels?.[step - minimum] ??
    (step === minimum ? low : step === maximum ? high : undefined);
  return text ? inLocale(text, t.dateLocale) : String(step);
}

/**
 * The steps of one question in their order, each a button with its own word, one tap to answer. The question's data sets
 * how many there are and what they are called. They look the same: none is coloured or drawn as better than another, since
 * the highest step is the best for one question and the most stress for another. Side by side where the words fit, else
 * under each other in full (health.css).
 */
export function ScoreScale({
  question,
  value,
  onPick,
  t,
}: {
  question: HealthQuestion;
  value?: number;
  onPick: (step: number) => void;
  t: HealthLabels;
}) {
  const steps = question.maximum - question.minimum + 1;
  return (
    <div className="start-score" data-many={steps > 5 || undefined}>
      <KeyScope
        roving
        role="group"
        aria-label={inLocale(question.text, t.dateLocale)}
        className="start-score__steps"
        style={{ "--steps": steps } as CSSProperties}
      >
        {Array.from({ length: steps }, (_, index) => {
          const step = question.minimum + index;
          return (
            <button
              key={step}
              type="button"
              className="start-score__step"
              aria-pressed={value === step}
              tabIndex={step === (value ?? question.minimum) ? 0 : -1}
              onClick={() => onPick(step)}
            >
              {stepWord(question, step, t)}
            </button>
          );
        })}
      </KeyScope>
    </div>
  );
}
