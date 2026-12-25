/**
 * Texts of the review (Start's `review` view and its card) and of the card where the owner chooses which proposed
 * facts become cards (sv and en with equal keys). The card's own words (reveal, the grades) are ui/review-labels.ts.
 */
const reviewEn = {
  dateLocale: "en-GB",
  title: "Review",
  left: (count: number) => (count === 1 ? "1 left" : `${count} left`),
  /** Under a contact's photo, and the photo's alternative text, which must not give the name away. */
  whoIsThis: "Who is this?",
  photoAlt: "Photo of a contact",
  answerFailed: "Your answer was not saved. Try again.",
  /** The answer before this card, and the one press that gives it the other grade. */
  lastAnswer: (grade: string) => `Last answer: ${grade}`,
  changeTo: (grade: string) => `Change to ${grade}`,
  settled: "That answer can no longer be changed.",
  cardActions: "More actions for the card",
  pause: "Pause this card",
  paused: "Card paused",
  pauseFailed: "Could not pause it. Try again.",
  undo: "Undo",
  done: "Done for today",
  /** A card comes back later the same day. */
  doneNow: "Done for now",
  /** The round that ended, never the day: the cards answered in it and how many the owner knew. */
  doneKnew: (cards: number, knew: number) =>
    `${cards === 1 ? "1 card" : `${cards} cards`}, you knew ${knew}.`,
  none: "Nothing to review today",
  noneHint: "Cards come from what you read and from your contacts.",
  backHome: "Back to Home",
  open: "Open Review",
  off: "The review is off.",
  offHint: "Your cards are kept.",
  turnOn: "Turn on the review",
  turnOnFailed: "Could not turn it on. Try again.",
  /** The proposal. */
  factsKicker: "Fact cards",
  factsTitle: "Which do you want to remember?",
  factsFrom: (source: string) => `From ${source}`,
  factsPart: (from: number, to: number, total: number) =>
    `${from === to ? from : `${from}–${to}`} of ${total}`,
  create: (count: number) =>
    count === 1 ? "Create 1 card" : `Create ${count} cards`,
  creating: "Creating…",
  noneChosen: "Choose at least one",
  skip: "None of these",
  decideFailed: "Could not save your choice. Try again.",
  decidedElsewhere: "These have already been decided.",
  created: (count: number) =>
    count === 0
      ? "No cards created"
      : count === 1
        ? "1 card created"
        : `${count} cards created`,
  createdHint: "They come up in the review, a few a day.",
  notCreatedHint: "Nothing was saved.",
};

export type ReviewViewLabels = typeof reviewEn;

const reviewSv: ReviewViewLabels = {
  dateLocale: "sv-SE",
  title: "Repetition",
  left: (count) => `${count} kvar`,
  whoIsThis: "Vem är det här?",
  photoAlt: "Foto av en kontakt",
  answerFailed: "Svaret sparades inte. Försök igen.",
  lastAnswer: (grade) => `Förra svaret: ${grade}`,
  changeTo: (grade) => `Ändra till ${grade}`,
  settled: "Det svaret går inte längre att ändra.",
  cardActions: "Fler val för kortet",
  pause: "Pausa kortet",
  paused: "Kortet är pausat",
  pauseFailed: "Det gick inte att pausa. Försök igen.",
  undo: "Ångra",
  done: "Klart för idag",
  doneNow: "Klart för nu",
  doneKnew: (cards, knew) => `${cards} kort, ${knew} kunde du.`,
  none: "Inget att repetera idag",
  noneHint: "Korten kommer från det du läser och från dina kontakter.",
  backHome: "Tillbaka till Start",
  open: "Öppna Repetition",
  off: "Repetitionen är av.",
  offHint: "Dina kort finns kvar.",
  turnOn: "Slå på repetitionen",
  turnOnFailed: "Det gick inte att slå på. Försök igen.",
  factsKicker: "Faktakort",
  factsTitle: "Vilka vill du minnas?",
  factsFrom: (source) => `Ur ${source}`,
  factsPart: (from, to, total) =>
    `${from === to ? from : `${from}–${to}`} av ${total}`,
  create: (count) => `Skapa ${count} kort`,
  creating: "Skapar…",
  noneChosen: "Välj minst ett",
  skip: "Inga av dem",
  decideFailed: "Det gick inte att spara valet. Försök igen.",
  decidedElsewhere: "De här är redan avgjorda.",
  created: (count) =>
    count === 0 ? "Inga kort skapades" : `${count} kort skapade`,
  createdHint: "De kommer i repetitionen, några om dagen.",
  notCreatedHint: "Inget sparades.",
};

export function reviewViewLabelsFor(locale: string): ReviewViewLabels {
  return locale.startsWith("en") ? reviewEn : reviewSv;
}

/** Both languages, for the locale parity test. */
export const REVIEW_LABELS = { sv: reviewSv, en: reviewEn } as const;
