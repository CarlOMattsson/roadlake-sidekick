/**
 * get_start's `next_step` in the shape the server answers, for the simulated host and the view tests, with the read of
 * a matter whose draft a card opens. The day is Monday 23 November 2026 in the owner's zone; the specs fix the clock at
 * 08:00 UTC that day. Synthetic data only.
 */
import type { StartHome } from "../../src/features/start-app/home/model";
import type {
  MatterRead,
  NextStep,
  NextStepItem,
} from "../../src/features/start-app/home/next-step-model";
import { itemRead } from "./communications-fixtures";
import { fullStart, homeIds, quietStart } from "./start-home-fixtures";

const nid = (n: number) =>
  `019f0000-0000-7000-8000-${String(700 + n).padStart(12, "0")}`;

export const nextIds = {
  matterDraft: nid(1),
  draft: nid(2),
  matterFollowUp: nid(3),
  staleDraft: nid(4),
  taskPriority: nid(5),
  taskFourth: nid(6),
  step: nid(7),
  matterUnsent: nid(8),
};

/** A matter of the owner's with a draft that waits to be read, written against the source as it was last read. */
export const matterWithDraft: NextStepItem = {
  ref: `matter:${nextIds.matterDraft}`,
  kind: "matter",
  headline: "Svara Lena om överlämningen",
  reason: "draft_ready",
  due_at: null,
  due_on: null,
  checked_at: "2026-11-23T06:40:00Z",
  draft: { id: nextIds.draft, revision: 3, status: "current" },
  unsent_at_service: null,
  open_in: {
    work: null,
    communications: {
      matter_id: nextIds.matterDraft,
      draft_id: nextIds.draft,
    },
  },
};

/** A Task eight days late (the first row of today in start-home-fixtures). */
export const taskOverdue: NextStepItem = {
  ref: `task:${homeIds.overdueOld}`,
  kind: "task",
  headline: "Boka tid hos tandläkaren",
  reason: "overdue",
  due_at: "2026-11-15T22:59:00Z",
  due_on: "2026-11-15",
  checked_at: null,
  draft: null,
  unsent_at_service: null,
  open_in: {
    work: { task_id: homeIds.overdueOld, step_id: null },
    communications: null,
  },
};

/** A Task due today at 16:00, named by its first step still to do. */
export const taskToday: NextStepItem = {
  ref: `task:${homeIds.dueToday}`,
  kind: "task",
  headline: "Välj vilken bilaga som ska med",
  reason: "due_today",
  due_at: "2026-11-23T15:00:00Z",
  due_on: "2026-11-23",
  checked_at: null,
  draft: null,
  unsent_at_service: null,
  open_in: {
    work: { task_id: homeIds.dueToday, step_id: nextIds.step },
    communications: null,
  },
};

/** A Task the priority board ranks, with no date. */
export const taskPriority: NextStepItem = {
  ref: `task:${nextIds.taskPriority}`,
  kind: "task",
  headline: "Skriv utkast till årsberättelsen",
  reason: "priority",
  due_at: null,
  due_on: null,
  checked_at: null,
  draft: null,
  unsent_at_service: null,
  open_in: {
    work: { task_id: nextIds.taskPriority, step_id: null },
    communications: null,
  },
};

/** A fourth candidate: the server never sends it with three others, and the round never shows it. */
export const taskFourth: NextStepItem = {
  ...taskPriority,
  ref: `task:${nextIds.taskFourth}`,
  headline: "Rensa förrådet",
  unsent_at_service: null,
  open_in: {
    work: { task_id: nextIds.taskFourth, step_id: null },
    communications: null,
  },
};

/** A matter whose follow-up day has passed, with a draft written before the source was last read. */
export const matterStale: NextStepItem = {
  ref: `matter:${nextIds.matterFollowUp}`,
  kind: "matter",
  headline: "Följ upp offerten från Bygg & Trä",
  reason: "follow_up_due",
  due_at: null,
  due_on: "2026-11-20",
  checked_at: "2026-11-23T06:40:00Z",
  draft: { id: nextIds.staleDraft, revision: 1, status: "stale" },
  unsent_at_service: null,
  open_in: {
    work: null,
    communications: { matter_id: nextIds.matterFollowUp, draft_id: null },
  },
};

/** A matter whose reply was saved as a draft at Gmail the evening before and is still not sent. */
export const matterUnsent: NextStepItem = {
  ref: `matter:${nextIds.matterUnsent}`,
  kind: "matter",
  headline: "Svara Kim om lokalen",
  reason: "draft_ready",
  due_at: null,
  due_on: null,
  checked_at: "2026-11-23T06:40:00Z",
  draft: null,
  unsent_at_service: { service: "gmail", saved_at: "2026-11-22T13:05:00Z" },
  open_in: {
    work: null,
    communications: { matter_id: nextIds.matterUnsent, draft_id: null },
  },
};

export function nextStep(
  items: NextStepItem[],
  rest: Partial<Omit<NextStep, "items">> = {},
): NextStep {
  return {
    status: items.length > 0 ? "ready" : "nothing",
    skipped_sources: [],
    ...rest,
    items,
  };
}

/** A full day with a round of three: a draft to read, a late Task, a Task of today. */
export const roundOfThree = [matterWithDraft, taskOverdue, taskToday];

export const startWithNext = (
  part: NextStep,
  base: StartHome = fullStart,
): StartHome => ({ ...base, next_step: part });

/** A day where the next step says that nothing waits, and nothing else on the page does either. */
export const quietWithNext: StartHome = startWithNext(nextStep([]), quietStart);

/** The phone's day: Tasks only, as the companion route answers without Communications. */
export const tasksOnly: StartHome = startWithNext(
  nextStep([taskOverdue, taskToday, taskPriority]),
);

export const nextDraftBody =
  "Hej Lena!\n\nJag tar över kontakten med leverantören från måndag. Skicka gärna det senaste underlaget, så läser jag in mig före mötet.\n\nHälsningar\nAlex";

/** The matter's read with the card's draft at the card's revision, waiting for review. */
export function matterRead(draft: Record<string, unknown> = {}): MatterRead {
  return itemRead(
    {
      id: nextIds.matterDraft,
      title: matterWithDraft.headline,
      source_kind: "gmail",
      last_checked_at: matterWithDraft.checked_at,
    },
    {
      id: nextIds.draft,
      item_id: nextIds.matterDraft,
      version: 3,
      state: "ready_for_review",
      body: nextDraftBody,
      destination: {
        label: "Lena Holm, e-post",
        provider: "gmail",
        account_label: null,
      },
      subject: "Överlämningen",
      ...draft,
    },
  ) as unknown as MatterRead;
}

/** English copies of the round's headlines, for the English screens (the titles are the owner's own data). */
export const roundOfThreeEn: NextStepItem[] = [
  { ...matterWithDraft, headline: "Answer Lena about the handover" },
  { ...taskOverdue, headline: "Book a dentist appointment" },
  { ...taskToday, headline: "Choose which attachment to include" },
];

export const nextDraftBodyEn =
  "Hi Lena,\n\nI’ll take over the supplier contact from Monday. Please send me the latest material, and I’ll read up before the meeting.\n\nBest,\nAlex";
