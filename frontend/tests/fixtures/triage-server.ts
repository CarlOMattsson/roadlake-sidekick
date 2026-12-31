import { createHash } from "node:crypto";

import investigating from "./triage-run-investigating.json" with { type: "json" };
import mixed from "./triage-run-mixed.json" with { type: "json" };
import ready from "./triage-run-ready.json" with { type: "json" };
import type { ToolInputs, ToolResults } from "@/lib/mcp/tool-results.generated";

const RUNS = { ready, investigating, mixed };
type Chapter = ToolResults["get_triage_chapter"];
type Row = Chapter["rows"][number];
type Run = NonNullable<ToolResults["get_triage_run"]["run"]>;
type Detail = ToolResults["get_triage_item"];
type Answer = {
  structuredContent?: unknown;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};

const TICKETS = "com.roadlake.sidekick/decisionTickets";
const copy = <T>(value: unknown): T => structuredClone(value) as T;
const refusal = (
  code: string,
  reason?: string,
  stopped?: readonly { item_id: string; why: string }[],
): Answer => ({
  isError: true,
  structuredContent: {
    code,
    ...(reason ? { reason } : {}),
    ...(stopped?.length ? { stopped_rows: stopped } : {}),
  },
});
/** The rows a group holds at most, at least, and the score from which a row is decided by itself. */
const GROUP = { most: 25, least: 2, score: 3 };
const WRITES = [
  "decide_triage_item",
  "approve_triage_group",
  "undo_triage_decision",
];

/**
 * A made-up Sidekick server that remembers what is decided in a triage run, built from the shared result fixtures. It
 * keeps the rules the view leans on: single-use tickets, digests, one decision per row, undo by version. It is not the
 * real server; the backend's own tests hold that to the same shapes.
 */
export class TriageServer {
  readonly calls: { name: string; args: Record<string, unknown> }[] = [];
  /** True: every call fails as when the host cannot reach the server. */
  offline = false;
  /** Rows that stop a group for a reason the made-up server has no state for (`ai_run_active`, `refused`). */
  readonly stops = new Map<string, string>();
  /** Rows whose Task the owner changed after a decision: their undo is refused. */
  readonly changedSince = new Set<string>();
  /** Set to lose the answer of the next decision after it was carried out. */
  loseNextAnswer = false;
  run: Run | null;
  chapters: Chapter[];
  /** The runs before this one, by id. */
  private readonly earlier = new Map<
    string,
    { run: Run; chapters: Chapter[] }
  >();
  readonly notes = new Map<string, string>();
  /** Every ticket handed out and not used yet, by what it is for: a later one does not spend an earlier one. */
  private readonly tickets = new Map<string, Set<string>>();
  private readonly answered = new Map<string, Answer>();
  private counter = 0;
  private changed = new Set<string>();

  constructor(kind: keyof typeof RUNS | "none" = "ready") {
    const source = kind === "none" ? undefined : RUNS[kind];
    this.run = source ? copy<Run>(source.get_triage_run.run) : null;
    this.chapters = copy<Chapter[]>(source?.get_triage_chapter ?? []);
  }

  /** The rows of the run in reading order. */
  get rows(): Row[] {
    return this.chapters.flatMap((chapter) => chapter.rows);
  }

  /** Claude begins another run after the one that has ended; the next poll tells of it. */
  begin(kind: keyof typeof RUNS) {
    if (this.run)
      this.earlier.set(this.run.id, { run: this.run, chapters: this.chapters });
    const nth = String(this.earlier.size).padStart(8, "0");
    const other = (id: string) => nth + id.slice(8);
    const next = copy<Run>(RUNS[kind].get_triage_run.run);
    this.run = { ...next, id: other(next.id) };
    this.chapters = copy<Chapter[]>(RUNS[kind].get_triage_chapter ?? []);
    for (const row of this.rows) row.item_id = other(row.item_id);
    this.touch(this.run.id);
  }

  /** The run named, else the one that is under way or the latest. */
  private runOf(id: unknown) {
    return (
      this.earlier.get(String(id)) ?? { run: this.run, chapters: this.chapters }
    );
  }

  row(itemId: unknown): Row {
    const row = [this, ...this.earlier.values()]
      .flatMap(({ chapters }) => chapters.flatMap((one) => one.rows))
      .find((one) => one.item_id === itemId);
    if (!row) throw new Error(`no row ${String(itemId)}`);
    return row;
  }

  /** Something outside the view changed these records: the next poll tells of it. */
  touch(...ids: string[]) {
    for (const id of ids) this.changed.add(id);
  }

  overview(runId?: unknown): ToolResults["get_triage_run"] {
    const { run, chapters } = this.runOf(runId);
    return {
      run: run && { ...run },
      chapters: chapters.map(({ chapter, part, rows }) => {
        const count = (state: Row["state"]) =>
          rows.filter((row) => row.state === state).length;
        return {
          chapter,
          part,
          total: rows.length,
          proposed: count("proposed"),
          approved: count("approved"),
          changed: count("changed"),
          rejected: count("rejected"),
          stale: rows.filter((row) => row.stale).length,
        };
      }),
    };
  }

  /** Answers as `tools/call` does. */
  handle(
    name: string,
    args: Record<string, unknown>,
  ): Answer | Promise<Answer> {
    this.calls.push({ name, args });
    if (this.offline) return { isError: true };
    const answer = this.answer(name, args);
    if (this.loseNextAnswer && WRITES.includes(name) && !answer.isError) {
      this.loseNextAnswer = false;
      this.offline = true;
      return { isError: true };
    }
    return copy(answer);
  }

  private answer(name: string, args: Record<string, unknown>): Answer {
    switch (name) {
      case "get_triage_run":
        return this.told(this.overview(args.run_id), []);
      case "get_triage_chapter": {
        const { run, chapters } = this.runOf(args.run_id);
        const page = chapters.find(
          (one) =>
            one.chapter === args.chapter && one.part === (args.part ?? 1),
        );
        if (!page) return refusal("not_found");
        const group = args.surface === "desktop" ? this.groupOf(page) : null;
        const surface = args.surface ?? "other";
        return this.told(
          { ...page, run, group, surface },
          page.rows,
          group ? [`approve_triage_group.desktop:${group.digest}`] : [],
        );
      }
      case "get_triage_item": {
        const row = this.row(args.item_id);
        const example = copy<Detail>(ready.get_triage_item);
        return this.told(
          {
            ...example,
            run: this.run,
            row,
            note: this.notes.get(row.item_id) ?? example.note,
          },
          [row],
        );
      }
      case "decide_triage_item":
      case "approve_triage_group":
      case "undo_triage_decision":
      case "finish_triage_run":
        return this.once(name, args);
      case "poll_changes": {
        const ids = [...this.changed];
        this.changed.clear();
        return {
          structuredContent: {
            cursor: `cursor-${++this.counter}`,
            kinds: ids.length > 0 ? ["triage_item"] : [],
            ids,
            resync: false,
          },
        };
      }
      case "search":
        return {
          structuredContent: {
            tasks: {
              hits: [
                { id: "task-boat", title: "Paint the boat", status: "todo" },
                { id: "task-old", title: "Old boat", status: "completed" },
              ],
              next_cursor: null,
            },
          },
        };
      case "list_contacts":
        return {
          structuredContent: {
            contacts: [{ id: "contact-robin", display_name: "Robin Example" }],
            next_cursor: null,
          },
        };
      case "get_work_agenda":
        return {
          structuredContent: { items: [], filters: {}, next_cursor: null },
        };
      default:
        return refusal("not_found");
    }
  }

  /** A write: its ticket is spent, and the same idempotency key is answered as the first time. */
  private once(name: string, args: Record<string, unknown>): Answer {
    const known = this.answered.get(String(args.idempotency_key));
    if (known) return known;
    const key =
      name === "decide_triage_item"
        ? `${name}:${String(args.item_id)}`
        : name === "undo_triage_decision"
          ? `${name}:${String(args.decision_id)}`
          : name === "approve_triage_group"
            ? `${name}.${String(args.surface)}:${String(args.group_digest)}`
            : `${name}.${String(args.to)}:${String(args.run_id)}`;
    if (!this.tickets.get(key)?.delete(String(args.decision_ticket)))
      return refusal("forbidden", "app_only");
    const answer =
      name === "decide_triage_item"
        ? this.decide(args as unknown as ToolInputs["decide_triage_item"])
        : name === "undo_triage_decision"
          ? this.undo(args)
          : name === "approve_triage_group"
            ? this.approveGroup(
                args as unknown as ToolInputs["approve_triage_group"],
              )
            : this.finish(args);
    if (!answer.isError)
      this.answered.set(String(args.idempotency_key), answer);
    return answer;
  }

  private decide(args: ToolInputs["decide_triage_item"]): Answer {
    const row = this.row(args.item_id);
    if (this.run?.state !== "ready" || row.state !== "proposed")
      return refusal("conflict", "triage_not_open");
    if (row.stale) return refusal("conflict", "triage_task_changed");
    if (row.digest !== args.item_digest)
      return refusal("conflict", "triage_row_changed");
    const { decision } = args;
    if (decision === "approve" && row.blocked)
      return refusal("conflict", "triage_question");
    row.state =
      decision === "approve"
        ? "approved"
        : decision === "reject"
          ? "rejected"
          : "changed";
    this.run[row.state] += 1;
    this.run.proposed -= 1;
    row.version += 1;
    const id = `decision-${++this.counter}`;
    const proposed = row.proposal?.verdict;
    row.outcome = {
      decision_id: id,
      decision_version: 1,
      decision_kind: "single",
      decision_item_count: 1,
      decision_undone: false,
      decided_at: "2026-07-21T10:00:00Z",
      final_verdict:
        decision === "change"
          ? (args.final_verdict ?? null)
          : decision === "approve" && proposed !== "question"
            ? (proposed ?? null)
            : null,
      merge_into: null,
    };
    return this.decided([row], id, 1, false);
  }

  /** The group a part offers now: the waiting rows that could each be approved and are safe enough. */
  private groupOf({ chapter, rows }: Chapter): Chapter["group"] {
    if (chapter === "check_yourself" || this.run?.state !== "ready")
      return null;
    const waiting = rows.filter((row) => row.state === "proposed");
    const group = waiting
      .filter((row) => !row.blocked && row.score < GROUP.score)
      .slice(0, GROUP.most);
    if (group.length < GROUP.least) return null;
    const byScore = [...group].sort((a, b) => a.score - b.score);
    const middle = byScore[Math.floor(byScore.length / 2)]!;
    const examples = [
      byScore[0]!,
      ...(group.length > 2 ? [middle] : []),
      byScore.at(-1)!,
    ].map((row) => row.item_id);
    const rejected = rows.filter((row) => row.state === "rejected").length > 1;
    const facts = [group.map((row) => row.digest), examples, rejected];
    return {
      digest: createHash("sha256").update(JSON.stringify(facts)).digest("hex"),
      item_ids: group.map((row) => row.item_id),
      example_item_ids: examples,
      left_out_item_ids: waiting
        .filter((row) => !group.includes(row))
        .map((row) => row.item_id),
      rejected_warning: rejected,
    };
  }

  private approveGroup(args: ToolInputs["approve_triage_group"]): Answer {
    const rows = args.rows.map((row) => this.row(row.item_id));
    if (this.run?.state !== "ready")
      return refusal("conflict", "triage_not_open");
    if (args.confirmed_count !== rows.length)
      return refusal("validation_error");
    const stopped = rows.flatMap((row, at) => {
      const why =
        row.state !== "proposed"
          ? "decided"
          : row.stale
            ? "task_changed"
            : row.digest !== args.rows[at]!.item_digest
              ? "row_changed"
              : row.score >= GROUP.score
                ? "check_yourself"
                : row.blocked
                  ? "blocked"
                  : this.stops.get(row.item_id);
      return why ? [{ item_id: row.item_id, why }] : [];
    });
    if (stopped.length > 0)
      return refusal("conflict", "triage_group_changed", stopped);
    const page = this.chapters.find(
      (one) => one.chapter === args.chapter && one.part === args.part,
    );
    const offered = page && this.groupOf(page);
    if (offered?.digest !== args.group_digest)
      return refusal("conflict", "triage_group_changed");
    if (
      JSON.stringify(offered.example_item_ids) !==
      JSON.stringify(args.shown_example_ids)
    )
      return refusal("validation_error");
    const id = `decision-${++this.counter}`;
    for (const row of rows) {
      const verdict = row.proposal!.verdict;
      row.state = "approved";
      row.version += 1;
      row.outcome = {
        decision_id: id,
        decision_version: 1,
        decision_kind: "group",
        decision_item_count: rows.length,
        decision_undone: false,
        decided_at: "2026-07-21T10:00:00Z",
        final_verdict: verdict === "question" ? null : verdict,
        merge_into: null,
      };
    }
    this.run.approved += rows.length;
    this.run.proposed -= rows.length;
    return this.decided(rows, id, 1, false);
  }

  private undo(args: Record<string, unknown>): Answer {
    const id = String(args.decision_id);
    const rows = this.rows.filter((one) => one.outcome?.decision_id === id);
    if (rows.length === 0 || rows[0]!.outcome!.decision_undone || !this.run)
      return refusal("conflict", "triage_not_open");
    const kept = rows.filter((row) => this.changedSince.has(row.item_id));
    if (kept.length > 0 && !args.skip_changed)
      return refusal(
        "conflict",
        "changed_since_decision",
        kept.map((row) => ({ item_id: row.item_id, why: "task_changed" })),
      );
    for (const row of rows) {
      if (kept.includes(row)) {
        row.outcome!.decision_undone = true;
        row.outcome!.decision_version = 2;
        continue;
      }
      if (row.state === "approved") this.run.approved -= 1;
      if (row.state === "changed") this.run.changed -= 1;
      if (row.state === "rejected") this.run.rejected -= 1;
      this.run.proposed += 1;
      row.state = "proposed";
      row.outcome = null;
      row.version += 1;
    }
    return this.decided(rows, id, 2, true, kept);
  }

  private decided(
    rows: readonly Row[],
    id: string,
    version: number,
    undone: boolean,
    kept: readonly Row[] = [],
  ) {
    for (const row of rows) this.touch(row.item_id, row.task.id);
    const group = rows.length > 1;
    return this.told(
      {
        run: this.run,
        rows,
        decision: {
          id,
          version,
          kind: group ? "group" : "single",
          item_count: rows.length,
          undone,
        },
        skipped_item_ids: kept.map((row) => row.item_id),
      },
      rows,
    );
  }

  private finish(args: Record<string, unknown>): Answer {
    if (!this.run) return refusal("not_found");
    if (args.expected_version !== this.run.version)
      return refusal("conflict", "triage_not_open");
    this.run.state = args.to as Run["state"];
    this.run.version += 1;
    if (args.to === "ready" && this.chapters.length === 0) {
      this.chapters.push(
        ...copy<Chapter[]>(RUNS.mixed.get_triage_chapter).slice(0, 1),
      );
    }
    this.touch(this.run.id);
    return this.told(this.overview(), []);
  }

  /** A result with fresh tickets for what it shows, as the server hands them out. */
  private told(
    structuredContent: object,
    rows: readonly Row[],
    also: readonly string[] = [],
  ): Answer {
    const given: Record<string, string> = {};
    const hand = (key: string) => {
      const ticket = `ticket-${++this.counter}`;
      const unused = this.tickets.get(key) ?? new Set<string>();
      this.tickets.set(key, unused.add(ticket));
      given[key] = ticket;
    };
    for (const row of rows) {
      if (row.state === "proposed") hand(`decide_triage_item:${row.item_id}`);
      if (row.outcome && !row.outcome.decision_undone)
        hand(`undo_triage_decision:${row.outcome.decision_id}`);
    }
    also.forEach(hand);
    if (this.run && ["ready", "investigating"].includes(this.run.state))
      for (const to of ["ready", "closed", "cancelled"])
        hand(`finish_triage_run.${to}:${this.run.id}`);
    return { structuredContent, _meta: { [TICKETS]: given } };
  }
}
