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
   * The receipt once Steps were added to the Task after it was marked, while its Ångra is still offered: what the
   * marking did, shorter (`doneWithStepsShort`, `n` the Steps it closed), then that Ångra opens only those Steps, so the
   * new ones stay as they are. Ångra is named for the marking it undoes (`undoDoneMarking`), not the latest action.
   */
  doneWithStepsShort: (n: number) =>
    `The task and ${opening(EN_WORDS, n).toLowerCase()} ${n === 1 ? "step" : "steps"} were marked as done.`,
  stepsAddedAfter: (n: number) =>
    n === 1
      ? "The new step is not affected."
      : `The ${n} new steps are not affected.`,
  undoDoneMarking: "Undo marking done",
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
  doneWithStepsShort: (n: number) =>
    `Uppgiften och ${opening(SV_WORDS, n).toLocaleLowerCase("sv")} steg markerades som klara.`,
  stepsAddedAfter: (n: number) =>
    n === 1
      ? "Det nya steget påverkas inte."
      : `De ${n} nya stegen påverkas inte.`,
  undoDoneMarking: "Ångra klarmarkering",
  agendaCompleteWithSteps: (n: number) =>
    `Markera {title} och ${n === 1 ? "det återstående steget" : `${n} återstående steg`} som klara`,
  stepsLeft: (n: number) => `${n} steg kvar`,
};
