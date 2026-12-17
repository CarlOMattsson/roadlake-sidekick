/**
 * Texts of the AI Step mark (ai-step-mark.tsx): sv and en with equal keys. They follow the room's date locale, so the
 * mark carries no app catalogue of its own. A done Step says nothing about where it stands: the tick says it.
 */
const aiStepEn = {
  /** Who does the Step. */
  performer: { owner: "You", ai: "Claude" },
  /** Who does the Step, as the object of "Performed by". */
  performedBy: { owner: "you", ai: "Claude" },
  /** Where an AI Step stands; absent for a done Step. */
  status: {
    waiting: "waiting",
    ready: "ready to run",
    running: "running",
    to_review: "review the result",
    needs_input: "question for you",
    failed: "failed",
    stopped: "stopped",
    exhausted: "out of attempts",
    /** An AI Step of a plan the owner has not approved yet: it stands still until then. */
    awaiting_approval: "awaiting approval",
  },
  /** Read once for the whole mark: who does the Step (`performedBy`) and, for an AI Step, where it stands. */
  reading: (by: string, status?: string) =>
    status ? `Performed by ${by}, ${status}` : `Performed by ${by}`,
};

export type AiStepLabels = typeof aiStepEn;

const aiStepSv: AiStepLabels = {
  performer: { owner: "Du", ai: "Claude" },
  performedBy: { owner: "dig", ai: "Claude" },
  status: {
    waiting: "väntar",
    ready: "redo att köras",
    running: "pågår",
    to_review: "granska resultatet",
    needs_input: "fråga till dig",
    failed: "misslyckades",
    stopped: "stoppad",
    exhausted: "försöken slut",
    awaiting_approval: "väntar på godkännande",
  },
  reading: (by, status) =>
    status ? `Görs av ${by}, ${status}` : `Görs av ${by}`,
};

/** The mark's texts for a room's date locale ("sv-SE" or "en-GB"); Swedish unless the locale is English. */
export function aiStepLabelsFor(locale: string): AiStepLabels {
  return locale.startsWith("en") ? aiStepEn : aiStepSv;
}

export { aiStepEn, aiStepSv };
