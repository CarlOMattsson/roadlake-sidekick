/**
 * Texts of the review card (flip-card.tsx): sv and en with equal keys. The card's own words (the reveal button, the
 * hidden lead of the answer) come from here by the room's locale; what it shows of the item (the prompt, the answer)
 * and what its buttons do arrive as props. `again` and `good` are offered to the caller for the grade buttons.
 */
const reviewEn = {
  /** The card as a group, for assistive technology. */
  card: "Review card",
  /** The front's one action. */
  reveal: "Show the answer",
  /** Read before the answer when it takes the focus; not drawn. */
  answer: "Answer:",
  /** The group of grade buttons. */
  grades: "How did it go?",
  /** The two grades of a review (FSRS Again and Good). */
  again: "Again",
  good: "Got it",
  /** The card while it loads: the photo is a skeleton and the reveal is held. */
  loading: "Loading the card",
};

export type ReviewLabels = typeof reviewEn;

const reviewSv: ReviewLabels = {
  card: "Repetitionskort",
  reveal: "Visa svaret",
  answer: "Svar:",
  grades: "Hur gick det?",
  again: "Igen",
  good: "Kunde",
  loading: "Kortet laddas",
};

/** The review card's texts for a room's locale ("sv-SE" or "en-GB"); Swedish unless the locale is English. */
export function reviewLabelsFor(locale: string): ReviewLabels {
  return locale.startsWith("en") ? reviewEn : reviewSv;
}

export { reviewEn, reviewSv };
