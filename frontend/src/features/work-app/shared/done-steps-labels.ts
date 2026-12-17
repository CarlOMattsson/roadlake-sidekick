/**
 * Words of "Markera klar" when the Task has open Steps, spread into `workEn` and `workSv` (labels.ts): the agenda row
 * says how many Steps are left before the ring is pressed, the button names what the press also does, and the receipt
 * says what was marked after it. A Task with no open Step keeps the plain `markDone` and its "Klar: {title}" receipt.
 * The Swedish and English key sets must stay identical.
 */

const stepsEn = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

export const doneStepsEn = {
  markDoneWithSteps: (n: number) => `Mark the task and ${stepsEn(n)} as done`,
  /** The receipt after the press: what Sidekick marked, the Steps with it. */
  doneWithSteps: (n: number) =>
    `The task and ${stepsEn(n)} were marked as done.`,
  /** The agenda ring's name for a Task with open Steps: it keeps the title, which a ring name needs ({title}). */
  agendaCompleteWithSteps: (n: number) =>
    `Mark {title} and its ${n === 1 ? "remaining step" : `${n} remaining steps`} as done`,
  /** The agenda meta's last part for a Task with open Steps: "2 steps left". */
  stepsLeft: (n: number) => `${stepsEn(n)} left`,
};

export const doneStepsSv: typeof doneStepsEn = {
  markDoneWithSteps: (n: number) => `Markera uppgiften och ${n} steg som klara`,
  doneWithSteps: (n: number) => `Uppgiften och ${n} steg markerades som klara.`,
  agendaCompleteWithSteps: (n: number) =>
    `Markera {title} och ${n === 1 ? "det återstående steget" : `${n} återstående steg`} som klara`,
  stepsLeft: (n: number) => `${n} steg kvar`,
};
