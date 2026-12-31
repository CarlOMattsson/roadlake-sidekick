/**
 * get_start on a calmer day with moves to propose, for the simulated host and the view tests. The day is Monday 23
 * November 2026 in the owner's zone, as in start-home-fixtures.ts. Synthetic data only.
 */
import type { StartHome } from "../../src/features/start-app/home/model";
import type {
  MoveProposal,
  Workload,
} from "../../src/features/start-app/home/lighter-day-model";
import { tasksOnly } from "./next-step-fixtures";

const lid = (n: number) =>
  `019f0000-0000-7000-8000-${String(800 + n).padStart(12, "0")}`;

/** Due today, to a day with nothing on it. */
export const receipts: MoveProposal = {
  task_id: lid(1),
  title: "Sortera kvitton",
  version: 4,
  estimated_minutes: 45,
  current_date: "2026-11-23",
  proposed_date: "2026-11-25",
  destination: { task_count: 0, planned_minutes: 0, unestimated_count: 0 },
};

/** Due a week ago, with a long title, to a day that already holds something. */
export const archive: MoveProposal = {
  task_id: lid(2),
  title:
    "Gå igenom föreningens gamla pärmar och bestäm vad som ska sparas till arkivet",
  version: 1,
  estimated_minutes: null,
  current_date: "2026-11-16",
  proposed_date: "2026-11-26",
  destination: { task_count: 2, planned_minutes: 105, unestimated_count: 1 },
};

const todayLoad = { task_count: 4, planned_minutes: 90, unestimated_count: 1 };

export function calmerDay(
  proposals: MoveProposal[],
  today: Workload["today"] = todayLoad,
): StartHome {
  return {
    ...tasksOnly,
    pace: "calmer",
    workload: {
      today,
      movable_count: proposals.length,
      proposals,
      capped: false,
    },
  };
}

/** What reschedule_tasks answers for one Task. */
export const movedReply = (item: MoveProposal, version = item.version + 1) => ({
  count: 1,
  tasks: [
    { id: item.task_id, version, due_at: `${item.proposed_date}T22:59:00Z` },
  ],
});
