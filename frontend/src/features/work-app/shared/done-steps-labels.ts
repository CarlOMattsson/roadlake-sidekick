/**
 * Words of "Markera klar" when the Task has open Steps, spread into `workEn` and `workSv` (labels.ts): the button names
 * what the press also does before it is pressed, and the receipt says it after. A Task with no open Step keeps the plain
 * `markDone` and its "Klar: {title}" receipt. The Swedish and English key sets must stay identical.
 */

const stepsEn = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

export const doneStepsEn = {
  markDoneWithSteps: (n: number) => `Mark as done (and ${stepsEn(n)})`,
  doneWithSteps: (n: number) => `The task and ${stepsEn(n)} are done.`,
  /** The agenda ring's name for a Task with open Steps: it keeps the title, which a ring name needs ({title}). */
  agendaCompleteWithSteps: (n: number) =>
    `Mark {title} as done (and ${stepsEn(n)})`,
  /** The agenda meta's part after other parts: "and 2 steps". */
  andSteps: (n: number) => `and ${stepsEn(n)}`,
  /** The agenda meta's part when it stands alone: "2 steps". */
  stepsCount: (n: number) => stepsEn(n),
};

export const doneStepsSv: typeof doneStepsEn = {
  markDoneWithSteps: (n: number) => `Markera klar (och ${n} steg)`,
  doneWithSteps: (n: number) => `Uppgiften och ${n} steg är klara.`,
  agendaCompleteWithSteps: (n: number) =>
    `Markera {title} som klar (och ${n} steg)`,
  andSteps: (n: number) => `och ${n} steg`,
  stepsCount: (n: number) => `${n} steg`,
};
