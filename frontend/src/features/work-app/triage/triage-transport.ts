import type {
  ToolInputs,
  ToolResults,
} from "../../../lib/mcp/tool-results.generated";
import { isPlainObject } from "../../../lib/mcp/shape";
import { isOpenRecord } from "../../mcp-apps/open-record";
import type { RoomTransport } from "../../mcp-apps/room-types";
import { toolOffered } from "../../mcp-apps/tool-support";
import type { SearchPage } from "../../mcp-apps/ui/search-sheet";

export type TriageOverview = ToolResults["get_triage_run"];
export type TriageRun = NonNullable<TriageOverview["run"]>;
export type TriageTally = TriageOverview["chapters"][number];
export type TriageChapterPage = ToolResults["get_triage_chapter"];
export type TriageRow = TriageChapterPage["rows"][number];
export type TriageProposal = NonNullable<TriageRow["proposal"]>;
export type TriageDetail = ToolResults["get_triage_item"];
export type TriageAnswer = ToolResults["decide_triage_item"];
export type TriageChapter = TriageTally["chapter"];
export type Verdict = TriageProposal["verdict"];
export type FinalVerdict = NonNullable<
  ToolInputs["decide_triage_item"]["final_verdict"]
>;
export type FinishTo = ToolInputs["finish_triage_run"]["to"];
type GroupRow = Pick<TriageRow, "item_id" | "digest">;
export type ChangePoll = ToolResults["poll_changes"];

/** What the owner decides about one row, as decide_triage_item takes it. */
export type TriageChoice =
  | { decision: "approve" }
  | { decision: "reject" }
  | {
      decision: "change";
      final_verdict: Exclude<FinalVerdict, "merge" | "waiting" | "move">;
    }
  | {
      decision: "change";
      final_verdict: "merge";
      merge_into_task_id: string;
    }
  | {
      decision: "change";
      final_verdict: "waiting";
      waiting_contact_id?: string;
      follow_up_on?: string;
    }
  | { decision: "change"; final_verdict: "move"; when: string };

/** A Task a merge can go into. */
export type TaskHit = { id: string; title: string; place?: string };

/** The Tasks one merge search shows: enough to find one, few enough for a phone screen. */
const TASK_HITS = 10;

/**
 * What the review of a triage run reads and writes, all through `call` of the room's transport. `decides` is false where
 * the host cannot hold the ticket that a decision needs: the view then only reads. `poll` and `searchTasks`
 * are absent where the host does not answer their tool, and `approveGroup` also where many rows are never approved at
 * once. `groups` says whether they may be right now: the device can change while the view is open.
 */
export type TriageTransport = {
  readRun: (runId?: string) => Promise<TriageOverview>;
  readChapter: (
    runId: string,
    chapter: TriageChapter,
    part: number,
  ) => Promise<TriageChapterPage>;
  readItem: (itemId: string) => Promise<TriageDetail>;
  decide: (
    row: Pick<TriageRow, "item_id" | "digest">,
    choice: TriageChoice,
    key: string,
  ) => Promise<TriageAnswer>;
  /** With `skipChanged` the rows of a group whose Task changed since stay as they are and the others go back. */
  undo: (
    decision: { id: string; version: number },
    key: string,
    skipChanged?: boolean,
  ) => Promise<TriageAnswer>;
  groups: () => boolean;
  /** Approves the rows of a group, in its order, after the owner has seen `examples` and said yes to their number. */
  approveGroup?: (
    group: {
      runId: string;
      chapter: TriageChapter;
      part: number;
      digest: string;
      rows: readonly GroupRow[];
      examples: readonly string[];
    },
    key: string,
  ) => Promise<TriageAnswer>;
  finish: (
    run: Pick<TriageRun, "id" | "version">,
    to: FinishTo,
    key: string,
  ) => Promise<TriageOverview>;
  decides: boolean;
  poll?: (cursor?: string) => Promise<ChangePoll>;
  searchTasks?: (
    query: string,
    cursor?: string,
  ) => Promise<SearchPage<TaskHit>>;
};

export function createTriageTransport({
  call,
  holdsDecision,
  supportsTool,
  surface,
}: Pick<
  RoomTransport,
  "call" | "holdsDecision" | "supportsTool" | "surface"
>): TriageTransport {
  const offered = (name: string) => toolOffered({ supportsTool }, name);
  const decides = holdsDecision !== undefined && offered("decide_triage_item");
  const groups = () =>
    decides && offered("approve_triage_group") && surface?.() === "desktop";
  return {
    readRun: (runId) =>
      call("get_triage_run", runId === undefined ? {} : { run_id: runId }),
    readChapter: (runId, chapter, part) =>
      call("get_triage_chapter", {
        run_id: runId,
        chapter,
        part,
        surface: groups() ? "desktop" : "other",
      }),
    readItem: (itemId) => call("get_triage_item", { item_id: itemId }),
    decide: (row, choice, key) =>
      call("decide_triage_item", {
        item_id: row.item_id,
        item_digest: row.digest,
        ...choice,
        idempotency_key: key,
      }),
    undo: ({ id, version }, key, skipChanged) =>
      call("undo_triage_decision", {
        decision_id: id,
        expected_version: version,
        idempotency_key: key,
        ...(skipChanged ? { skip_changed: true } : {}),
      }),
    groups,
    ...(decides && offered("approve_triage_group")
      ? {
          approveGroup: (
            { runId, chapter, part, digest, rows, examples },
            key,
          ) =>
            call("approve_triage_group", {
              run_id: runId,
              chapter,
              part,
              group_digest: digest,
              rows: rows.map((row) => ({
                item_id: row.item_id,
                item_digest: row.digest,
              })),
              confirmed_count: rows.length,
              shown_example_ids: [...examples],
              surface: "desktop",
              idempotency_key: key,
            }),
        }
      : {}),
    finish: ({ id, version }, to, key) =>
      call("finish_triage_run", {
        run_id: id,
        to,
        expected_version: version,
        idempotency_key: key,
      }),
    decides,
    ...(offered("poll_changes")
      ? {
          poll: (cursor?: string) =>
            call<ChangePoll>("poll_changes", cursor ? { cursor } : {}),
        }
      : {}),
    ...(offered("search")
      ? {
          searchTasks: (query: string, cursor?: string) =>
            call<ToolResults["search"]>("search", {
              query,
              kinds: ["task"],
              limit: TASK_HITS,
              ...(cursor ? { cursor } : {}),
            }).then((read) => ({
              items: (read.tasks?.hits ?? [])
                .filter(isOpenRecord)
                .map(({ id, title }) => ({ id, title })),
              next_cursor: read.tasks?.next_cursor ?? null,
            })),
        }
      : {}),
  };
}

const RUN_STATES: ReadonlySet<unknown> = new Set<TriageRun["state"]>([
  "investigating",
  "ready",
  "closed",
  "cancelled",
  "expired",
]);

/** The overview a get_triage_run result carries, or undefined when the value is not one. */
export function triageOverviewOf(value: unknown): TriageOverview | undefined {
  if (!isPlainObject(value) || !Array.isArray(value.chapters)) return undefined;
  const { run } = value;
  const readable =
    run === null ||
    (isPlainObject(run) &&
      typeof run.id === "string" &&
      typeof run.version === "number" &&
      RUN_STATES.has(run.state));
  return readable ? (value as TriageOverview) : undefined;
}
