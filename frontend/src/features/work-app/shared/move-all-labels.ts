/**
 * Words of the agenda's "move all overdue" action, spread into `workEn` and `workSv` (labels.ts): the button (it
 * moves every open overdue Task to tomorrow with one call at once, no question first, and always states the count and
 * which date it changes: a Task's own date, or the follow-up of one that is overdue only by its follow-up), the line
 * after the move beside Ångra, and the failure of the move or of its Ångra. A move cut off halfway is one result in the
 * group: how many moved (`moveAllPartial`), which did not (`moveAllLeft`, or `moveAllLeftOne` naming it), Try again
 * for those and `moveAllUndo` for the moved ones. The Swedish and English key sets must stay identical (`WorkLabels`
 * is derived from the English set).
 */

/** The count with its noun: "1 task", "5 tasks". */
const taskCountEn = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
/** The count with its noun: "1 uppgift", "5 uppgifter". */
const taskCountSv = (n: number) => `${n} ${n === 1 ? "uppgift" : "uppgifter"}`;

export const moveAllEn = {
  // "all" says that the whole group above goes, not a choice of it.
  moveAllOverdue: (n: number) =>
    n === 1 ? "Move 1 overdue task to tomorrow" : `Move all ${n} to tomorrow`,
  /** The button when every Task in the group is there by its follow-up: the follow-up moves, the due date stays. */
  moveAllFollowUps: (n: number) =>
    n === 1
      ? "Move the follow-up to tomorrow"
      : `Move all ${n} follow-ups to tomorrow`,
  /** The button's second line when the group has both: which date moves for how many. */
  moveAllWhich: (dates: number, followUps: number) =>
    `New date for ${dates}, new follow-up for ${followUps}`,
  moveAllDone: (n: number) =>
    `${taskCountEn(n)} ${n === 1 ? "was" : "were"} moved to tomorrow.`,
  moveAllPartial: (moved: number, total: number) =>
    `${moved} of ${total} tasks ${moved === 1 ? "was" : "were"} moved to tomorrow.`,
  moveAllLeft: (n: number) => `${taskCountEn(n)} couldn’t be moved.`,
  moveAllLeftOne: (title: string, followUp: boolean) =>
    followUp
      ? `The follow-up for “${title}” couldn’t be moved.`
      : `“${title}” couldn’t be moved.`,
  /** Ångra of the moved Tasks of a move cut off halfway: it names how many it puts back. */
  moveAllUndo: (n: number) => (n === 1 ? "Undo the move" : `Undo ${n} moves`),
  /** After Ångra of a move: how many Tasks have their earlier date and time back. */
  moveAllRestored: (n: number) =>
    n === 1 ? "The move was undone." : `${n} moves were undone.`,
  moveAllFailed: "Couldn’t move the overdue tasks.",
};

export const moveAllSv: typeof moveAllEn = {
  moveAllOverdue: (n: number) =>
    n === 1
      ? "Flytta 1 försenad till imorgon"
      : `Flytta alla ${n} till imorgon`,
  moveAllFollowUps: (n: number) =>
    n === 1
      ? "Flytta uppföljningen till imorgon"
      : `Flytta alla ${n} uppföljningar till imorgon`,
  moveAllWhich: (dates: number, followUps: number) =>
    `Nytt datum för ${dates}, ny uppföljning för ${followUps}`,
  moveAllDone: (n: number) =>
    `${n} ${n === 1 ? "uppgift flyttades" : "uppgifter flyttades"} till imorgon.`,
  moveAllPartial: (moved: number, total: number) =>
    `${moved} av ${total} flyttades till imorgon.`,
  moveAllLeft: (n: number) => `${taskCountSv(n)} kunde inte flyttas.`,
  moveAllLeftOne: (title: string, followUp: boolean) =>
    followUp
      ? `Uppföljningen för ”${title}” kunde inte flyttas.`
      : `”${title}” kunde inte flyttas.`,
  moveAllUndo: (n: number) =>
    n === 1 ? "Ångra flytten" : `Ångra ${n} flyttar`,
  moveAllRestored: (n: number) =>
    n === 1 ? "Flytten ångrades." : `${n} flyttar ångrades.`,
  moveAllFailed: "Det gick inte att flytta de försenade.",
};
