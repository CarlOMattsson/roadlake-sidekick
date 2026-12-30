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
const refusal = (code: string, reason?: string): Answer => ({
  isError: true,
  structuredContent: { code, ...(reason ? { reason } : {}) },
});

/**
 * A made-up Sidekick server that remembers what is decided in a triage run, built from the shared result fixtures. It
 * keeps the rules the view leans on: single-use tickets, digests, one decision per row, undo by version. It is not the
 * real server; the backend's own tests hold that to the same shapes.
 */
export class TriageServer {
  readonly calls: { name: string; args: Record<string, unknown> }[] = [];
  /** True: every call fails as when the host cannot reach the server. */
  offline = false;
  /** Set to lose the answer of the next decision after it was carried out. */
  loseNextAnswer = false;
  run: Run | null;
  readonly chapters: Chapter[];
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

  row(itemId: unknown): Row {
    const row = this.rows.find((one) => one.item_id === itemId);
    if (!row) throw new Error(`no row ${String(itemId)}`);
    return row;
  }

  /** Something outside the view changed these records: the next poll tells of it. */
  touch(...ids: string[]) {
    for (const id of ids) this.changed.add(id);
  }

  overview(): ToolResults["get_triage_run"] {
    return {
      run: this.run && { ...this.run },
      chapters: this.chapters.map(({ chapter, part, rows }) => {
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
    if (
      this.loseNextAnswer &&
      name === "decide_triage_item" &&
      !answer.isError
    ) {
      this.loseNextAnswer = false;
      this.offline = true;
      return { isError: true };
    }
    return copy(answer);
  }

  private answer(name: string, args: Record<string, unknown>): Answer {
    switch (name) {
      case "get_triage_run":
        return this.told(this.overview(), []);
      case "get_triage_chapter": {
        const page = this.chapters.find(
          (one) =>
            one.chapter === args.chapter && one.part === (args.part ?? 1),
        );
        return page
          ? this.told({ ...page, run: this.run }, page.rows)
          : refusal("not_found");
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
          : `${name}.${String(args.to)}:${String(args.run_id)}`;
    if (!this.tickets.get(key)?.delete(String(args.decision_ticket)))
      return refusal("forbidden", "app_only");
    const answer =
      name === "decide_triage_item"
        ? this.decide(args as unknown as ToolInputs["decide_triage_item"])
        : name === "undo_triage_decision"
          ? this.undo(args)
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
      decided_at: "2026-07-21T10:00:00Z",
      final_verdict:
        decision === "change"
          ? (args.final_verdict ?? null)
          : decision === "approve" && proposed !== "question"
            ? (proposed ?? null)
            : null,
      merge_into: null,
    };
    return this.decided(row, id, 1, false);
  }

  private undo(args: Record<string, unknown>): Answer {
    const row = this.rows.find(
      (one) => one.outcome?.decision_id === args.decision_id,
    );
    if (!row?.outcome || !this.run || row.state === "open")
      return refusal("conflict", "triage_not_open");
    if (row.state !== "proposed") this.run[row.state] -= 1;
    this.run.proposed += 1;
    const id = row.outcome.decision_id;
    row.state = "proposed";
    row.outcome = null;
    row.version += 1;
    return this.decided(row, id, 2, true);
  }

  private decided(row: Row, id: string, version: number, undone: boolean) {
    this.touch(row.item_id, row.task.id);
    return this.told(
      {
        run: this.run,
        rows: [row],
        decision: { id, version, kind: "single", item_count: 1, undone },
      },
      [row],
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
  private told(structuredContent: object, rows: readonly Row[]): Answer {
    const given: Record<string, string> = {};
    const hand = (key: string) => {
      const ticket = `ticket-${++this.counter}`;
      const unused = this.tickets.get(key) ?? new Set<string>();
      this.tickets.set(key, unused.add(ticket));
      given[key] = ticket;
    };
    for (const row of rows) {
      if (row.state === "proposed") hand(`decide_triage_item:${row.item_id}`);
      if (row.outcome) hand(`undo_triage_decision:${row.outcome.decision_id}`);
    }
    if (this.run && ["ready", "investigating"].includes(this.run.state))
      for (const to of ["ready", "closed", "cancelled"])
        hand(`finish_triage_run.${to}:${this.run.id}`);
    return { structuredContent, _meta: { [TICKETS]: given } };
  }
}
