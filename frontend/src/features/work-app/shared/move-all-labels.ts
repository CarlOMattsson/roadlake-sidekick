/**
 * Words of the agenda's "move all overdue" action, spread into `workEn` and `workSv` (labels.ts): the button (it
 * moves every open overdue Task to tomorrow with one call at once, no question first, and always states the count), the
 * line after the move beside Ångra, and the failure of the move or of its Ångra. A move cut off halfway says how many
 * moved (`moveAllPartial`, with Ångra for those) and how many did not (`moveAllLeft`, with Try again). The Swedish and
 * English key sets must stay identical (`WorkLabels` is derived from the English set).
 */

/** The count with its noun: "1 task", "5 tasks". */
const taskCountEn = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
/** The count with its noun: "1 uppgift", "5 uppgifter". */
const taskCountSv = (n: number) => `${n} ${n === 1 ? "uppgift" : "uppgifter"}`;

export const moveAllEn = {
  // "all" says that the whole group above goes, not a choice of it (astra 2026-12-17, Agenda 3.2).
  moveAllOverdue: (n: number) =>
    n === 1 ? "Move 1 overdue task to tomorrow" : `Move all ${n} to tomorrow`,
  moveAllDone: (n: number) =>
    `${taskCountEn(n)} ${n === 1 ? "was" : "were"} moved to tomorrow.`,
  moveAllPartial: (moved: number, total: number) =>
    `${moved} of ${total} tasks ${moved === 1 ? "was" : "were"} moved to tomorrow.`,
  moveAllLeft: (n: number) => `${taskCountEn(n)} couldn’t be moved.`,
  moveAllFailed: "Couldn’t move the overdue tasks.",
};

export const moveAllSv: typeof moveAllEn = {
  moveAllOverdue: (n: number) =>
    n === 1
      ? "Flytta 1 försenad till imorgon"
      : `Flytta alla ${n} till imorgon`,
  moveAllDone: (n: number) =>
    `${n} ${n === 1 ? "uppgift flyttades" : "uppgifter flyttades"} till imorgon.`,
  moveAllPartial: (moved: number, total: number) =>
    `${moved} av ${total} flyttades till imorgon.`,
  moveAllLeft: (n: number) => `${taskCountSv(n)} kunde inte flyttas.`,
  moveAllFailed: "Det gick inte att flytta de försenade.",
};
