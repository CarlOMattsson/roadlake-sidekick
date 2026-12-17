/**
 * Words of "Markera klar" when the Task has open Steps, spread into `workEn` and `workSv` (labels.ts): the agenda row
 * says how many Steps are left before the ring is pressed, the button names what the press also does, and the receipt
 * says what was marked after it. A Task with no open Step keeps the plain `markDone` and its "Klar: {title}" receipt.
 * The receipt says what Sidekick recorded ("markerades som klar"), never how the work was done.
 * The Swedish and English key sets must stay identical.
 */

const stepsEn = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

/** A count that opens a sentence: a word up to twelve, as written text has it, else the digits. */
const EN_WORDS = [
  "No",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
];
const SV_WORDS = [
  "Inga",
  "Ett",
  "Två",
  "Tre",
  "Fyra",
  "Fem",
  "Sex",
  "Sju",
  "Åtta",
  "Nio",
  "Tio",
  "Elva",
  "Tolv",
];
const opening = (words: readonly string[], n: number) => words[n] ?? String(n);

export const doneStepsEn = {
  markDoneWithSteps: (n: number) => `Mark the task and ${stepsEn(n)} as done`,
  /** The receipt after the press: what Sidekick marked, then the Steps it marked with it. */
  doneWithSteps: (n: number) =>
    `The task was marked as done. ${opening(EN_WORDS, n)} ${n === 1 ? "step was" : "steps were"} marked as done at the same time.`,
  /**
   * Added to that receipt while its Ångra is still offered, when Steps were added to the Task after it was marked:
   * Ångra opens only the Steps the marking closed, so the new ones stay as they are.
   */
  stepsAddedAfter: (n: number) =>
    n === 1
      ? "The step added afterwards is not affected."
      : `The ${n} steps added afterwards are not affected.`,
  /** The agenda ring's name for a Task with open Steps: it keeps the title, which a ring name needs ({title}). */
  agendaCompleteWithSteps: (n: number) =>
    `Mark {title} and its ${n === 1 ? "remaining step" : `${n} remaining steps`} as done`,
  /** The agenda meta's last part for a Task with open Steps: "2 steps left". */
  stepsLeft: (n: number) => `${stepsEn(n)} left`,
};

export const doneStepsSv: typeof doneStepsEn = {
  markDoneWithSteps: (n: number) => `Markera uppgiften och ${n} steg som klara`,
  doneWithSteps: (n: number) =>
    `Uppgiften markerades som klar. ${opening(SV_WORDS, n)} steg markerades samtidigt som ${n === 1 ? "klart" : "klara"}.`,
  stepsAddedAfter: (n: number) =>
    n === 1
      ? "Steget som lades till efteråt påverkas inte."
      : `De ${n} stegen som lades till efteråt påverkas inte.`,
  agendaCompleteWithSteps: (n: number) =>
    `Markera {title} och ${n === 1 ? "det återstående steget" : `${n} återstående steg`} som klara`,
  stepsLeft: (n: number) => `${n} steg kvar`,
};
