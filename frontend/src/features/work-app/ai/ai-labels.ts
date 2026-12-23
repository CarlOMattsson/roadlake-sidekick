import { effectEn, effectSv } from "../../mcp-apps/ui/effect-text";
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
  /** The editor's intro: what saving does to the Task's own Steps, and that nothing holds before it. */
  editIntro: `Välj vem som gör varje steg. Nya steg läggs sist i uppgiftens steglista. ${effectSv.save}`,
  /** The editor's intro when the Task has no Steps yet. */
  editIntroEmpty: `Skriv stegen och välj vem som gör vart och ett. ${effectSv.save}`,
  /** A Step's number in the editor and in the plan ("Steg 2"). */
  stepNumber: (n: number) => `Steg ${n}`,
  /** The label over a new Step's title. */
  titleLabel: "Vad ska göras?",
  /** The group of Du/Claude, and its name read aloud for one Step. */
  performerLabel: "Vem gör steget?",
  performerFor: (step: string) => `Vem gör ${step}?`,
  performer: { owner: "Du", ai: "Claude" },
  /** A done Step in the editor: it keeps who did it. */
  stepDone: "Klart",
  goalLabel: "Instruktion till Claude",
  goalHint:
    "Skriv vad Claude ska ta fram. I den här planen tar Claude fram underlag. Inget skickas, köps eller raderas.",
  addPlanStep: "Lägg till plansteg",
  remove: "Ta bort",
  removePlanStep: (n: number) => `Ta bort steg ${n}`,
  savePlan: "Spara planen",
  /** Over Spara planen, after "Inget körs nu.": what comes after saving. */
  saveNote: "När du har sparat granskar och godkänner du planen.",
  saveNoteApproved:
    "Planen är godkänd. Sparar du ändringar behöver du godkänna den igen.",
  discardQuestion: "Kasta det du har ändrat i planen?",
  discard: "Kasta ändringarna",
  keepEditing: "Fortsätt ändra",
  /** A plan form left with changes: kept on this device only, apart from the plan that is saved or approved. */
  draftTag: "Utkast, inte sparat",
  draftNew:
    "Planen du började skriva finns bara här. Den gäller inte förrän du har sparat och godkänt den.",
  draftChange:
    "Ändringarna du började på finns bara här. Planen nedan gäller tills du sparar dem.",
  resumeDraft: "Fortsätt skriva",
  discardDraft: "Kasta utkastet",
  discardDraftQuestion: "Kasta utkastet? Det går inte att få tillbaka.",
  keepDraft: "Behåll",
  /** A draft whose Steps the saved plan left alone, while other Steps were updated: they are named. */
  draftOthers: (steps: string) =>
    `${steps} har uppdaterats sedan du började. Dina ändringar finns kvar.`,
  /** A Step the draft changed was changed in the saved plan too: both versions are kept until the owner chooses. */
  draftConflictTitle: "Planen har ändrats sedan du började skriva",
  draftConflictText:
    "Dina ändringar finns kvar på telefonen. Det finns också en nyare sparad version.",
  compareVersions: "Jämför versionerna",
  hideCompare: "Dölj jämförelsen",
  continueMine: "Fortsätt med mitt utkast",
  mineVersion: "Ditt utkast",
  savedVersion: "Sparad nu",
  ownerDoesStep: "Du gör steget själv.",
  stepGone: "Steget finns inte längre i planen.",
  alsoUpdated: (steps: string) => `${steps} har också uppdaterats.`,
  /** In the form, under a Step whose saved version changed too. */
  draftOverwrites:
    "Sparar du ersätter ditt utkast den nyare sparade versionen av steget.",
  useSaved: "Använd den sparade",
  /** "Steg 3", "Steg 1 och 3": Steps named by their place. */
  stepsNamed: (numbers: readonly number[]) =>
    `Steg ${listOf(numbers.map(String), "och")}`,
  planTitleRequired: "Skriv vad steget gäller.",
  planGoalRequired: "Skriv en instruktion till Claude.",
  planSaved: "Planen är sparad. Läs igenom den och godkänn när du är nöjd.",
  planSaveFailed: "Planen sparades inte.",
  planConflict: "Uppgiften har ändrats sedan du läste den. Försök igen.",
  planInvalid: "Planen går inte att spara så här. Kontrollera stegen.",
  planForbidden: "Du har inte behörighet att skriva planen.",
  askPlan: "Be Claude planera",
  askPlanMessage: (title: string, id: string) =>
    `Planera uppgiften "${title}" med AI-steg. Uppgiftens id är ${id}.`,
  change: "Ändra planen",
  changeMessage: (title: string, id: string) =>
    `Jag vill ändra AI-planen för uppgiften "${title}" (id ${id}).`,
  approve: "Godkänn planen",
  /**
   * The plan changed after the owner read or approved it: what changed, step by step, in place of the approve button
   * until the owner has seen it.
   */
  changedSinceRead: "Planen har ändrats sedan du läste den",
  changedSinceApproval: "Planen har ändrats sedan du godkände den",
  showChange: "Jag har sett ändringarna",
  /** Over the change the owner has seen, before the approval. */
  changesHeading: "Ändrat sedan du läste planen",
  changesSinceApproval: "Ändrat sedan du godkände planen",
  /** A plan changed since its approval with no approved version on this device to compare with. */
  changedUnknown: "Planen har ändrats. Granska hela planen igen.",
  diff: {
    before: "Tidigare",
    after: "Nu",
    added: (ai: boolean): string => (ai ? "Nytt steg för Claude" : "Nytt steg"),
    removed: "Borttaget ur planen",
    renamed: "Namn",
    performer: (ai: boolean): string =>
      ai ? "Claude gör nu steget." : "Du gör nu steget själv.",
    note: "Anteckning",
    actions: "Åtgärder",
    none: "Inga",
    part: {
      goal: "Instruktion",
      doneWhen: "När det är klart",
      tools: "Underlag",
      output: "Resultat",
      asks: "Frågor till dig",
      budget: "Högst per försök",
      other: "Övriga villkor har ändrats.",
    },
    task: "Uppgiftens namn",
    cap: "Tak för uppgiften",
    description: "Uppgiftens beskrivning har ändrats.",
    othersSame: "Övriga steg är oförändrade.",
    stepsSame: "Stegen är oförändrade.",
  },
  /** The approval's answer came back with other content than the version the owner approved. */
  movedApproved:
    "Godkänd, men planen ändrades medan du bekräftade. Se vad som är nytt.",
  movedWaiting:
    "Planen ändrades medan du bekräftade. Godkännandet gäller inte den nya versionen.",
  /** Over the approve button: what approving does and does not start, bold first sentence then the rest. */
  approveLead: "Inget körs nu.",
  /** After that lead: what Claude's Steps in this plan may do once it runs. */
  approveBounds:
    "I den här planen tar Claude bara fram underlag. Inget skickas, köps eller raderas.",
  approveRunner:
    "Du startar Claudes steg ett i taget med Kör nästa steg. Ändrar du planen behöver du godkänna den igen.",
  approveClaude:
    "Claude börjar först när du ber om det. Ändrar du planen behöver du godkänna den igen.",
  confirmOnPhone: "Bekräftas med telefonens skärmlås.",
  draft: "Väntar på ditt godkännande",
  approvedAt: (when: string) => `Godkänd ${when}`,
  changed: "Ändrad efter godkännandet",
  /** The plan's summary: how many Steps Claude does, and that the owner does the rest. */
  claudeDoes: (n: number, total: number) => `Claude gör ${n} av ${total} steg`,
  ownerDoes: (n: number) =>
    n === 1
      ? "Du gör det andra steget själv."
      : `Du gör de andra ${n} stegen själv.`,
  noClaudeSteps: "Claude har inga steg i planen.",
  /** Where an approved plan's Claude Steps stand, as short parts after "Claude gör 1 av 3 steg". */
  notStarted: "börjar när du ber om det",
  progress: {
    done: (n: number) => `${n} klart`,
    review: (n: number) => `${n} att granska`,
    question: (n: number) => `${n} ${n === 1 ? "fråga" : "frågor"} till dig`,
    running: (n: number) => `${n} pågår`,
    failed: (n: number) => `${n} misslyckades`,
  },
  /** The cost rows: the most one attempt of every Claude Step may cost (a cap the server holds), and the Task's cap. */
  costRun: (steps: number, step?: number): string =>
    steps === 1
      ? step === undefined
        ? "Högst per försök"
        : `Steg ${step}, högst per försök`
      : "Högst per försök, alla steg",
  costTask: "Tak för uppgiften",
  costSpent: "Använt hittills",
  costMonth: "AI denna månad",
  ofCap: (spent: string, cap: string) => `${spent} av ${cap}`,
  approvedNow: "Planen är godkänd.",
  /** Right after the approval where the server runs no AI Steps: who takes the next one. */
  approvedNext: "Planen är godkänd. Claude tar nästa steg när du ber om det.",
  /** On the inline Task card while its plan waits for the owner: what is waiting, and the button that opens it. */
  planWaiting: (aiSteps: number) =>
    `Plan väntar på granskning · ${aiSteps} AI-steg`,
  reviewPlan: "Granska planen",
  approveFailed:
    "Det gick inte att bekräfta godkännandet. Försök igen – planen godkänns inte två gånger.",
  /** The approval the server refused because the plan changed after the owner read it; the plan is read again. */
  approveConflict: "Inget godkändes. Planen ändrades medan du bekräftade.",
  approveForbidden: "Du har inte behörighet att godkänna planen.",
  showPlan: "Visa planen",
  hidePlan: "Dölj planen",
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
  editIntro: `Choose who does each step. New steps go last in the task’s step list. ${effectEn.save}`,
  editIntroEmpty: `Write the steps and choose who does each one. ${effectEn.save}`,
  stepNumber: (n) => `Step ${n}`,
  titleLabel: "What needs doing?",
  performerLabel: "Who does the step?",
  performerFor: (step) => `Who does ${step}?`,
  performer: { owner: "You", ai: "Claude" },
  stepDone: "Done",
  goalLabel: "Instructions for Claude",
  goalHint:
    "Write what Claude should produce. In this plan Claude prepares material. Nothing is sent, bought or deleted.",
  addPlanStep: "Add a plan step",
  remove: "Remove",
  removePlanStep: (n) => `Remove step ${n}`,
  savePlan: "Save the plan",
  saveNote: "Once it is saved, you review and approve the plan.",
  saveNoteApproved:
    "The plan is approved. If you save changes, you must approve it again.",
  discardQuestion: "Discard your changes to the plan?",
  discard: "Discard changes",
  keepEditing: "Keep editing",
  draftTag: "Draft, not saved",
  draftNew:
    "The plan you started is only kept here. It does not apply until you have saved and approved it.",
  draftChange:
    "The changes you started are only kept here. The plan below applies until you save them.",
  resumeDraft: "Continue writing",
  discardDraft: "Discard draft",
  discardDraftQuestion: "Discard the draft? It cannot be brought back.",
  keepDraft: "Keep it",
  draftOthers: (steps) =>
    `${steps} ${steps.includes(" and ") ? "have" : "has"} been updated since you started. Your changes are kept.`,
  draftConflictTitle: "The plan has changed since you started writing",
  draftConflictText:
    "Your changes are still on the phone. There is also a newer saved version.",
  compareVersions: "Compare the versions",
  hideCompare: "Hide the comparison",
  continueMine: "Continue with my draft",
  mineVersion: "Your draft",
  savedVersion: "Saved now",
  ownerDoesStep: "You do the step yourself.",
  stepGone: "The step is no longer in the plan.",
  alsoUpdated: (steps) =>
    `${steps} ${steps.includes(" and ") ? "have" : "has"} also been updated.`,
  draftOverwrites:
    "If you save, your draft replaces the newer saved version of the step.",
  useSaved: "Use the saved one",
  stepsNamed: (numbers) =>
    `${numbers.length === 1 ? "Step" : "Steps"} ${listOf(numbers.map(String), "and")}`,
  planTitleRequired: "Write what the step is about.",
  planGoalRequired: "Write instructions for Claude.",
  planSaved:
    "The plan is saved. Read it through and approve it when you are happy with it.",
  planSaveFailed: "The plan was not saved.",
  planConflict: "The task has changed since you read it. Try again.",
  planInvalid: "The plan cannot be saved like this. Check the steps.",
  planForbidden: "You don’t have permission to write the plan.",
  askPlan: "Ask Claude to plan",
  askPlanMessage: (title, id) =>
    `Plan the task "${title}" with AI steps. The task's id is ${id}.`,
  change: "Edit the plan",
  changeMessage: (title, id) =>
    `I want to change the AI plan for the task "${title}" (id ${id}).`,
  approve: "Approve the plan",
  changedSinceRead: "The plan has changed since you read it",
  changedSinceApproval: "The plan has changed since you approved it",
  showChange: "I have seen the changes",
  changesHeading: "Changed since you read the plan",
  changesSinceApproval: "Changed since you approved the plan",
  changedUnknown: "The plan has changed. Review the whole plan again.",
  diff: {
    before: "Before",
    after: "Now",
    added: (ai) => (ai ? "New step for Claude" : "New step"),
    removed: "Removed from the plan",
    renamed: "Name",
    performer: (ai) =>
      ai ? "Claude now does the step." : "You now do the step yourself.",
    note: "Note",
    actions: "Actions",
    none: "None",
    part: {
      goal: "Instructions",
      doneWhen: "When it is done",
      tools: "Sources",
      output: "Result",
      asks: "Questions for you",
      budget: "Most per attempt",
      other: "Other terms have changed.",
    },
    task: "Task name",
    cap: "Cap for the task",
    description: "The task’s description has changed.",
    othersSame: "The other steps are unchanged.",
    stepsSame: "The steps are unchanged.",
  },
  movedApproved:
    "Approved, but the plan changed while you confirmed. See what is new.",
  movedWaiting:
    "The plan changed while you confirmed. The approval does not cover the new version.",
  approveLead: "Nothing runs now.",
  approveBounds:
    "In this plan Claude only prepares material. Nothing is sent, bought or deleted.",
  approveRunner:
    "You start Claude’s steps one at a time with Run the next step. If you change the plan, you must approve it again.",
  approveClaude:
    "Claude starts only when you ask. If you change the plan, you must approve it again.",
  confirmOnPhone: "Confirmed with your phone’s screen lock.",
  draft: "Waiting for your approval",
  approvedAt: (when) => `Approved ${when}`,
  changed: "Changed after the approval",
  claudeDoes: (n, total) =>
    `Claude does ${n} of ${total} ${total === 1 ? "step" : "steps"}`,
  ownerDoes: (n) =>
    n === 1
      ? "You do the other step yourself."
      : `You do the other ${n} steps yourself.`,
  noClaudeSteps: "Claude has no steps in the plan.",
  notStarted: "starts when you ask",
  progress: {
    done: (n) => `${n} done`,
    review: (n) => `${n} to review`,
    question: (n) => `${n} ${n === 1 ? "question" : "questions"} for you`,
    running: (n) => `${n} running`,
    failed: (n) => `${n} failed`,
  },
  costRun: (steps, step) =>
    steps === 1
      ? step === undefined
        ? "At most per attempt"
        : `Step ${step}, at most per attempt`
      : "At most per attempt, all steps",
  costTask: "Cap for the task",
  costSpent: "Used so far",
  costMonth: "AI this month",
  ofCap: (spent, cap) => `${spent} of ${cap}`,
  approvedNow: "The plan is approved.",
  approvedNext:
    "The plan is approved. Claude takes the next step when you ask.",
  planWaiting: (aiSteps) =>
    `Plan waiting for review · ${aiSteps} AI ${aiSteps === 1 ? "step" : "steps"}`,
  reviewPlan: "Review the plan",
  approveFailed:
    "Could not confirm the approval. Try again – the plan is never approved twice.",
  approveConflict:
    "Nothing was approved. The plan changed while you were confirming.",
  approveForbidden: "You don’t have permission to approve the plan.",
  showPlan: "Show the plan",
  hidePlan: "Hide the plan",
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
