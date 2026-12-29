/**
 * The Steps an update_task answer says the write itself moved: `steps_closed` (a completion closed them with the Task)
 * and `steps_reopened` (its reopening opened them again). Both are lists of Step ids, empty on a replay of the same key
 * and on a write that moved none; a host that has no such lists (the phone's routes, an older server) leaves them out.
 */
export type StepMoves = {
  steps_closed?: readonly string[];
  steps_reopened?: readonly string[];
};

/**
 * How many Steps a write marked done together with a Task, for the receipt ("2 steg markerades samtidigt som klara").
 * The answer's own list is what the server moved; where it is empty (a replay, or a host that sends no lists) `counted`
 * is what the view counted open at the press. Nothing is said for no Steps, never "0 steg".
 */
export function stepsClosedBy(
  answer: Pick<StepMoves, "steps_closed">,
  counted = 0,
): number | undefined {
  const moved = answer.steps_closed?.length ?? 0;
  const count = moved > 0 ? moved : counted;
  return count > 0 ? count : undefined;
}

/** How many Steps a reopening opened again, as the answer lists them; undefined when it lists none (see above). */
export function stepsReopenedBy(
  answer: Pick<StepMoves, "steps_reopened">,
): number | undefined {
  const moved = answer.steps_reopened?.length ?? 0;
  return moved > 0 ? moved : undefined;
}

/** The `openSteps` argument of a write: only a completion with a known count of open Steps carries it. */
export function seenSteps(
  status: string | null | undefined,
  open: number | undefined,
): [openSteps?: number] {
  return status === "completed" && open !== undefined ? [open] : [];
}
