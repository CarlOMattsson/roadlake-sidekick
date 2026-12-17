import type { WorkAiPlan, WorkAiPlanStep } from "../transport/transport";

type AiSpec = NonNullable<WorkAiPlanStep["ai_spec"]>;
type Capability = AiSpec["capabilities"][number];
type OutputFormat = AiSpec["output"]["format"];

/** "a, b och c" / "a, b and c": a short list in running text. */
function listOf(items: readonly string[], and: string): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${and} ${items.at(-1)}`;
}

/**
 * Words of a Task's AI steps: the mark in the ⋯ menu and on the row, the plan card, the Step's AI line and the review of
 * a run's result. Swedish comes first and is the default; the English key set must stay identical to it
 * (tests/features/work-app/ai/ai-plan.test.tsx checks that).
 */
export const aiLabelsSv = {
  /** The ⋯ entry (pressed while the Task is marked) and the row's mark read aloud. */
  possible: "Möjlig med AI",
  /** The short mark on a Task's row. */
  mark: "AI",
  /** The row's mark read aloud once the Task's AI plan is approved. */
  planApproved: "AI-plan godkänd",
  heading: "AI-plan",
  loading: "Läser AI-planen …",
  none: "Ingen plan än.",
  /** Where no Claude is to ask (the phone) the owner writes the plan; the menu entry starts it on a Task not yet marked. */
  writePlan: "Skriv plan",
  writePlanMenu: "Skriv AI-plan",
  editPlan: "Ändra planen",
  newStepNumber: (n: number) => `Nytt steg ${n}`,
  performerFor: (title: string) => `Vem utför ${title}`,
  performer: { owner: "Du", ai: "AI" },
  goalFor: (title: string) => `Vad AI-steget ${title} ska göra`,
  addPlanStep: "Lägg till steg",
  removePlanStep: (title: string) => `Ta bort ${title}`,
  savePlan: "Spara planen",
  planTitleRequired: "Skriv en titel på steget.",
  planGoalRequired: "Skriv vad AI-steget ska göra.",
  planSaved: "Planen är sparad. Godkänn den när du är nöjd.",
  planSaveFailed: "Planen sparades inte.",
  planConflict: "Uppgiften har ändrats sedan du läste den. Försök igen.",
  planInvalid: "Planen går inte att spara så här. Kontrollera stegen.",
  planForbidden: "Du har inte behörighet att skriva planen.",
  askPlan: "Be Claude planera",
  askPlanMessage: (title: string, id: string) =>
    `Planera uppgiften "${title}" med AI-steg. Uppgiftens id är ${id}.`,
  change: "Ändra",
  changeMessage: (title: string, id: string) =>
    `Jag vill ändra AI-planen för uppgiften "${title}" (id ${id}).`,
  approve: "Godkänn plan",
  /** Over the approve button: what approving does and does not start, bold first sentence then the rest. */
  approveLead: "Inget körs nu.",
  approveRunner:
    "Godkänner du kan du sedan köra AI-stegen ett i taget med Kör nästa steg. Ändras planen behöver den godkännas igen.",
  approveClaude:
    "Godkänner du gör Claude AI-stegen först när du ber om det. Ändras planen behöver den godkännas igen.",
  draft: "Väntar på ditt godkännande",
  approvedAt: (when: string) => `Godkänd ${when}`,
  changed: "Planen har ändrats – godkänn igen",
  approvedNow: "Planen är godkänd.",
  /** Right after the approval where the server runs no AI Steps: who takes the next one. */
  approvedNext: "Planen är godkänd. Claude tar nästa steg när du ber om det.",
  /** On the inline Task card while its plan waits for the owner: what is waiting, and the button that opens it. */
  planWaiting: (aiSteps: number) =>
    `Plan väntar på granskning · ${aiSteps} AI-steg`,
  reviewPlan: "Granska planen",
  approveFailed: "Godkännandet sparades inte.",
  approveConflict: "Planen har ändrats sedan du läste den.",
  approveForbidden: "Du har inte behörighet att godkänna planen.",
  showSteps: (count: number) => `Visa stegen (${count})`,
  hideSteps: "Dölj stegen",
  detailsFor: (title: string) => `Vad AI-steget ${title} ska göra`,
  doneWhen: (items: readonly string[]) => `Klart när ${listOf(items, "och")}.`,
  tools: (items: readonly string[]) =>
    items.length ? `Får använda ${listOf(items, "och")}.` : "Inga verktyg.",
  capability: {
    web_search: "webbsökning",
    web_fetch: "webbsidor",
    read_task_context: "uppgiftens text",
    code: "kod",
  } satisfies Record<Capability, string>,
  output: (format: OutputFormat, chars: string) =>
    `Lämnar ${FORMAT_SV[format]}, högst ${chars} tecken.`,
  asks: (items: readonly string[]) => `Frågar dig om ${listOf(items, "och")}.`,
  stepBudget: (usd: string) => `Högst ${usd} per försök.`,
  budget: (steps: string, cap: string) =>
    `Beräknad kostnad för AI-stegen: högst ${steps} (uppgiftens tak: ${cap}).`,
  /** After the budget, only once the Task's AI Steps have cost something. */
  spent: (usd: string) => `${usd} använt hittills.`,
  /** The month's AI cost, only where the instance shows AI cost (the same setting as Control's row). */
  month: (spent: string, cap: string) => `AI denna månad: ${spent} av ${cap}.`,
  /** The server runs the plan's next ready Step; a failed one is run again. */
  run: "Kör nästa steg",
  runAgain: "Kör igen",
  /** Under an AI Step the server has queued or is running. */
  runState: { queued: "I kö på servern", running: "Körs på servern" },
  cancelRunFor: (title: string) => `Avbryt körningen av ${title}`,
  cancelFailed: "Körningen avbröts inte.",
  /** Read aloud when a run the view watched has a result, a question or a failure. */
  runFinished: (title: string) => `${title}: körningen är klar.`,
  /** Under the Step "Kör" would have run, when the server said no. */
  runRefused: {
    ai_budget_reached: "Kostnadstaket är nått, så steget körs inte nu.",
    ai_limit_reached:
      "Gränsen för AI-körningar är nådd, så steget körs inte nu.",
    ai_runner_off: "Servern kör inte AI-steg just nu.",
    invalid: "Steget går inte att köra på servern.",
    forbidden: "Du har inte behörighet att köra planen.",
    failed: "Körningen startades inte.",
  },
  /** The opener under an AI Step that has a run to look at, by what the run waits for. */
  openRun: {
    review: "Granska resultatet",
    question: "Svara på frågan",
    look: "Visa körningen",
  },
  resultFor: (title: string) => `Resultat för ${title}`,
  loadingRun: "Läser resultatet …",
  attempt: (n: number) => `försök ${n}`,
  estimated: "uppskattat",
  question: "AI-steget frågar:",
  checklist: (done: number, total: number) =>
    `Rapporterat klart: ${done} av ${total} ${total === 1 ? "åtgärd" : "åtgärder"}.`,
  failed: (category: string | null) =>
    category
      ? `Körningen misslyckades (${category}).`
      : "Körningen misslyckades.",
  yourComment: "Din kommentar:",
  yourAnswer: "Ditt svar:",
  showAll: "Visa hela",
  showLess: "Visa mindre",
  accept: "Godkänn resultat",
  redo: "Gör om",
  redoComment: "Kommentar till nästa försök",
  sendRedo: "Gör om med kommentar",
  reject: "Avvisa",
  answer: "Svara",
  answerLabel: "Ditt svar",
  cancel: "Avbryt",
  reviewed: {
    accept: "Godkänt.",
    redo: "Skickat för ett nytt försök.",
    reject: "Avvisat.",
    answer: "Svaret är skickat.",
  },
  /** After an answer where the server runs no AI Steps: who goes on. */
  answeredNext: "Svaret är skickat. Claude fortsätter när du ber om det.",
  reviewFailed: "Det gick inte att spara.",
  reviewConflict: "Körningen har ändrats sedan du läste den.",
  reload: "Läs in igen",
};
export type AiLabels = typeof aiLabelsSv;

const FORMAT_SV: Record<OutputFormat, string> = {
  text: "text",
  markdown: "formaterad text",
  checklist: "en checklista",
  table: "en tabell",
  email_draft: "ett e-postutkast",
};
const FORMAT_EN: Record<OutputFormat, string> = {
  text: "text",
  markdown: "formatted text",
  checklist: "a checklist",
  table: "a table",
  email_draft: "an email draft",
};

export const aiLabelsEn: AiLabels = {
  possible: "Possible with AI",
  mark: "AI",
  planApproved: "AI plan approved",
  heading: "AI plan",
  loading: "Reading the AI plan …",
  none: "No plan yet.",
  writePlan: "Write a plan",
  writePlanMenu: "Write AI plan",
  editPlan: "Edit the plan",
  newStepNumber: (n) => `New step ${n}`,
  performerFor: (title) => `Who does ${title}`,
  performer: { owner: "You", ai: "AI" },
  goalFor: (title) => `What the AI step ${title} will do`,
  addPlanStep: "Add a step",
  removePlanStep: (title) => `Remove ${title}`,
  savePlan: "Save the plan",
  planTitleRequired: "Write a title for the step.",
  planGoalRequired: "Write what the AI step will do.",
  planSaved: "The plan is saved. Approve it when you are happy with it.",
  planSaveFailed: "The plan was not saved.",
  planConflict: "The task has changed since you read it. Try again.",
  planInvalid: "The plan cannot be saved like this. Check the steps.",
  planForbidden: "You don’t have permission to write the plan.",
  askPlan: "Ask Claude to plan",
  askPlanMessage: (title, id) =>
    `Plan the task "${title}" with AI steps. The task's id is ${id}.`,
  change: "Change",
  changeMessage: (title, id) =>
    `I want to change the AI plan for the task "${title}" (id ${id}).`,
  approve: "Approve plan",
  approveLead: "Nothing runs now.",
  approveRunner:
    "Once approved, you run the AI steps one at a time with Run the next step. If the plan changes, it must be approved again.",
  approveClaude:
    "Once approved, Claude does the AI steps only when you ask. If the plan changes, it must be approved again.",
  draft: "Waiting for your approval",
  approvedAt: (when) => `Approved ${when}`,
  changed: "The plan has changed – approve it again",
  approvedNow: "The plan is approved.",
  approvedNext:
    "The plan is approved. Claude takes the next step when you ask.",
  planWaiting: (aiSteps) =>
    `Plan waiting for review · ${aiSteps} AI ${aiSteps === 1 ? "step" : "steps"}`,
  reviewPlan: "Review the plan",
  approveFailed: "The approval was not saved.",
  approveConflict: "The plan has changed since you read it.",
  approveForbidden: "You don’t have permission to approve the plan.",
  showSteps: (count) => `Show the steps (${count})`,
  hideSteps: "Hide the steps",
  detailsFor: (title) => `What the AI step ${title} will do`,
  doneWhen: (items) => `Done when ${listOf(items, "and")}.`,
  tools: (items) =>
    items.length ? `May use ${listOf(items, "and")}.` : "No tools.",
  capability: {
    web_search: "web search",
    web_fetch: "web pages",
    read_task_context: "the task’s text",
    code: "code",
  },
  output: (format, chars) =>
    `Returns ${FORMAT_EN[format]}, at most ${chars} characters.`,
  asks: (items) => `Asks you about ${listOf(items, "and")}.`,
  stepBudget: (usd) => `At most ${usd} per attempt.`,
  budget: (steps, cap) =>
    `Estimated cost of the AI steps: at most ${steps} (the task’s cap: ${cap}).`,
  spent: (usd) => `${usd} used so far.`,
  month: (spent, cap) => `AI this month: ${spent} of ${cap}.`,
  run: "Run the next step",
  runAgain: "Run again",
  runState: {
    queued: "Queued on the server",
    running: "Running on the server",
  },
  cancelRunFor: (title) => `Cancel the run of ${title}`,
  cancelFailed: "The run was not cancelled.",
  runFinished: (title) => `${title}: the run has finished.`,
  runRefused: {
    ai_budget_reached: "The cost cap is reached, so the step will not run now.",
    ai_limit_reached:
      "The limit for AI runs is reached, so the step will not run now.",
    ai_runner_off: "The server is not running AI steps right now.",
    invalid: "The step cannot be run on the server.",
    forbidden: "You don’t have permission to run the plan.",
    failed: "The run was not started.",
  },
  openRun: {
    review: "Review the result",
    question: "Answer the question",
    look: "Show the run",
  },
  resultFor: (title) => `Result for ${title}`,
  loadingRun: "Reading the result …",
  attempt: (n) => `attempt ${n}`,
  estimated: "estimated",
  question: "The AI step asks:",
  checklist: (done, total) =>
    `Reported done: ${done} of ${total} ${total === 1 ? "action" : "actions"}.`,
  failed: (category) =>
    category ? `The run failed (${category}).` : "The run failed.",
  yourComment: "Your comment:",
  yourAnswer: "Your answer:",
  showAll: "Show all",
  showLess: "Show less",
  accept: "Accept result",
  redo: "Redo",
  redoComment: "Comment for the next attempt",
  sendRedo: "Redo with comment",
  reject: "Reject",
  answer: "Answer",
  answerLabel: "Your answer",
  cancel: "Cancel",
  reviewed: {
    accept: "Accepted.",
    redo: "Sent back for another attempt.",
    reject: "Rejected.",
    answer: "Answer sent.",
  },
  answeredNext: "Answer sent. Claude carries on when you ask.",
  reviewFailed: "Could not save.",
  reviewConflict: "The run has changed since you read it.",
  reload: "Reload",
};

/** The words for a work locale: Swedish for "sv-SE", English otherwise. */
export function aiLabelsFor(dateLocale: string): AiLabels {
  return dateLocale.toLowerCase().startsWith("sv") ? aiLabelsSv : aiLabelsEn;
}

/** When the plan was approved: the time today, else the day and the time ("3 nov. 14:02"). */
export function approvedWhen(
  approvedAt: string,
  dateLocale: string,
  now = new Date(),
): string {
  const at = new Date(approvedAt);
  const time = at.toLocaleTimeString(dateLocale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (at.toDateString() === now.toDateString()) return time;
  const day = at.toLocaleDateString(dateLocale, {
    day: "numeric",
    month: "short",
  });
  return `${day} ${time}`;
}

/** True while the owner's click is what the plan waits for: a draft, or a plan changed after its approval. */
export function needsApproval(plan: WorkAiPlan): boolean {
  return plan.state === "draft" || plan.state === "changed_since_approval";
}
