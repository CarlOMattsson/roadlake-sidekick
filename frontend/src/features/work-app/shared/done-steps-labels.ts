/**
 * Words of "Markera klar" when the Task has open Steps, spread into `workEn` and `workSv` (labels.ts): the button names
 * what the press also does before it is pressed, and the receipt says it after. A Task with no open Step keeps the plain
 * `markDone` and its "Klar: {title}" receipt. The Swedish and English key sets must stay identical.
 */

const stepsEn = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

export const doneStepsEn = {
  markDoneWithSteps: (n: number) => `Mark as done (and ${stepsEn(n)})`,
  doneWithSteps: (n: number) => `The task and ${stepsEn(n)} are done.`,
};

export const doneStepsSv: typeof doneStepsEn = {
  markDoneWithSteps: (n: number) => `Markera klar (och ${n} steg)`,
  doneWithSteps: (n: number) => `Uppgiften och ${n} steg är klara.`,
};
