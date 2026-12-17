/**
 * Words of the agenda's "move all overdue" action, spread into `workEn` and `workSv` (labels.ts): the button (it
 * moves every open overdue Task to tomorrow with one call at once, no question first, and always states the count), the
 * line after the move beside Ångra, and the failure of the move or of its Ångra. The Swedish and English key sets must
 * stay identical (`WorkLabels` is derived from the English set).
 */

/** The count with its noun: "1 task", "5 tasks". */
const taskCountEn = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

export const moveAllEn = {
  moveAllOverdue: (n: number) =>
    `Move ${n} overdue ${n === 1 ? "task" : "tasks"} to tomorrow`,
  moveAllDone: (n: number) =>
    `${taskCountEn(n)} ${n === 1 ? "was" : "were"} moved to tomorrow.`,
  moveAllFailed: "Couldn’t move the overdue tasks.",
};

export const moveAllSv: typeof moveAllEn = {
  moveAllOverdue: (n: number) =>
    `Flytta ${n} ${n === 1 ? "försenad" : "försenade"} till imorgon`,
  moveAllDone: (n: number) =>
    `${n} ${n === 1 ? "uppgift flyttades" : "uppgifter flyttades"} till imorgon.`,
  moveAllFailed: "Det gick inte att flytta de försenade.",
};
