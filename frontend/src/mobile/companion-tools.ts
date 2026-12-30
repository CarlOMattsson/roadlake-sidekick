/**
 * The device tool gateway over the companion API (ADR-016): the one transport branch for every tool the server lists
 * in `DEVICE_TOOLS` (backend/src/sidekick/companion/device_tools.py). A room calls the tool by its name and arguments,
 * exactly as it does in Claude; this planner sends them as the JSON body of `POST /companion/v1/tools/<name>` and the
 * answer is the tool's own structured content, so the room cannot tell the difference.
 *
 *   set_day_pace    -> POST /companion/v1/tools/set_day_pace    ({ pace } + Idempotency-Key)
 *   get_priorities  -> POST /companion/v1/tools/get_priorities  ({} or { include_history, limit })
 *   set_priorities  -> POST /companion/v1/tools/set_priorities  ({ expected_version, changes } + Idempotency-Key)
 *   list/save/skip/start_ready_conversation -> POST /companion/v1/tools/<name>  (the ready conversations of Start)
 *   list/get/save/approve_automation and get_automation_report -> POST /companion/v1/tools/<name>
 *   the contact tools (CONTACT_TOOLS below), the same way; list_task_contacts keeps its own route (below)
 *   the structure tools (STRUCTURE_TOOLS below): Domains, Processes, Projects, tags and saved views, the same way
 *   the Work board and steps tools (BOARD_TOOLS below), the same way; list_task_external_references keeps its own route
 *   the plan for AI steps (AI_PLAN_TOOLS below): read, set, approve and run (each with its ticket) and review; starting a step is not here
 *   the Journal summary, pending sources and drafts (JOURNAL_TOOLS below), set_shopping_items_purchased and the
 *   Repetition tools (REVIEW_TOOLS below), the same way; the rest of Journal and Shopping keep their own routes
 *   search, recall_memory and get_today_brief (SEARCH_TOOLS) and the Communications reads and saves (COMMUNICATIONS_TOOLS)
 *   the Library room (LIBRARY_GATEWAY_TOOLS): sources, wiki pages, the switch and the facts; the share sheet's save keeps its route
 *
 * Still closed: the name must be in `GATEWAY_TOOLS`, which only grows with the server's table; no URL or path comes from
 * the caller, and a write carries its key in the Idempotency-Key header (never in the body, which the server refuses).
 * What the server holds behind each name is reviewed per tool; the phone sends no argument it did not get from the room,
 * and the server checks every one against the tool's own schema. A later room adds its names here and nothing else.
 *
 * The tool's answer is wrapped (`{ api_version, tool, structured, tickets? }`); `structuredOf` takes the content out.
 * `tickets` are the decision tickets the tool issued (decision-tickets.ts). `DeviceTickets` keeps them and puts the one a
 * decision tool needs (revoke_connection, approve_automation, approve_ai_plan, decide_communication_draft) into that call, once, as the bridge does in Claude.
 */
import {
  decisionTool,
  ticketKeyOf,
  validTickets,
} from "@/features/mcp-apps/decision-tickets";
import {
  isRecord,
  type Args,
  type PlanHelpers,
  type Planned,
} from "./companion-plan";

/**
 * The Contacts room's tools (companion:contacts:read|write|erase). list_task_contacts is a device tool too, but the
 * task screen already reads it over `/tasks/<id>/contacts` (companion-transport.ts), so the gateway does not answer it
 * a second time; that route is retired with the other rooms' routes.
 */
const CONTACT_TOOLS = [
  "list_contacts",
  "get_contact_context",
  "create_contact",
  "update_contact",
  "archive_contact",
  "restore_contact",
  "add_contact_alias",
  "remove_contact_alias",
  "link_contact_to_project",
  "unlink_contact_from_project",
  "link_contact_to_task",
  "unlink_contact_from_task",
] as const;

/**
 * The structure of Work (companion:tasks:read to read, companion:work:write to write): Domains, Processes, Projects,
 * the tag vocabulary and saved views. get_work_hierarchy, get_project, get_domain and get_process are device tools too,
 * but the Work room already reads them over their own routes (companion-transport.ts), so the gateway does not answer
 * them a second time; update_project is answered by its edit route for the fields that route takes (offline-capable)
 * and by the gateway for the rest (the Project's tags, its Domain, its definition of done).
 */
const STRUCTURE_TOOLS = [
  "list_domains",
  "create_domain",
  "update_domain",
  "list_processes",
  "create_process",
  "update_process",
  "list_projects",
  "create_project",
  "update_project",
  "list_tags",
  "list_saved_work_views",
  "create_saved_work_view",
  "update_saved_work_view",
  "archive_saved_work_view",
  "restore_saved_work_view",
] as const;

/**
 * The Work board and the steps (companion:tasks:read, companion:work:write): the Status board and its column order, the
 * actions of a Step, the order of Steps and actions, a new Step, archiving a Step and restoring it, the batches of Tasks (create, review, reschedule) and the link
 * of an external reference. list_task_external_references is a device tool too, but the task screen already reads it
 * over `/tasks/<id>/external-references` (companion-transport.ts), so the gateway does not answer it a second time.
 */
const BOARD_TOOLS = [
  "get_work_board",
  "reorder_work_board_column",
  "list_step_actions",
  "create_step_action",
  "update_step_action",
  "complete_step_action",
  "reorder_step_actions",
  "reorder_task_steps",
  "create_task_step",
  "archive_task_step",
  "restore_task_step",
  "create_tasks",
  "review_tasks",
  "reschedule_tasks",
  "link_external_reference_to_task",
] as const;

/**
 * The plan for AI steps of a Task (companion:tasks:read to read, companion:work:write to write, companion:work:decide to
 * approve): the plan and its steps, the runs, and the owner's review of a result. approve_ai_plan and run_ai_plan take the
 * ticket get_ai_plan handed this phone. Starting a step and reporting its result are not device tools.
 */
const AI_PLAN_TOOLS = [
  "get_ai_plan",
  "set_ai_plan",
  "approve_ai_plan",
  "run_ai_plan",
  "list_ai_steps",
  "get_ai_step_run",
  "cancel_ai_step_run",
  "review_ai_step_result",
] as const;

/**
 * The Journal tools the room's own routes (companion-journal.ts) do not answer: the daily summary, the sources that wait
 * for review and their drafts, a source and a hand-made entry made from one (companion:journal:read|write|erase). The
 * entries, the day, a source's text and the entry writes stay on their routes, which keep the outbox.
 */
const JOURNAL_TOOLS = [
  "get_daily_journal_summary",
  "set_daily_journal_summary",
  "list_pending_journal",
  "create_journal_source",
  "create_manual_journal_entry",
  "get_journal_draft",
  "update_journal_draft",
  "reject_journal_draft",
  "finalize_journal_draft",
] as const;

/**
 * The day's repetition (companion:review:read|write): the counts, a card, an answer, a pause and the settings. The
 * counts and the card are reads; every other tool changes something.
 */
const REVIEW_TOOLS = [
  "get_review",
  "get_review_card",
  "answer_review",
  "suspend_review_card",
  "update_review_settings",
] as const;

/**
 * Search, memory recall and the day's overview (companion:search:read). Each answers with the kinds of record of the
 * rooms this phone can also read, so the room gets nothing of a room the server did not open for it.
 */
const SEARCH_TOOLS = ["search", "recall_memory", "get_today_brief"] as const;

/**
 * Communications (companion:communications:read|write|decide): the queue, one matter with its drafts, saving matters and
 * reply drafts, and the owner's decision on a draft. A draft is saved as editing, ready for review or cancelled;
 * decide_communication_draft approves, withdraws or reopens it with the ticket get_communication_item handed this phone
 * (and asks for the fingerprint first, decision-confirm.ts). Sending is not in the list: the owner's connector sends the
 * approved reply, never this phone.
 */
const COMMUNICATIONS_TOOLS = [
  "get_communications",
  "get_communication_item",
  "save_communication_items",
  "save_communication_draft",
  "decide_communication_draft",
] as const;

/**
 * The Library room (companion:library:read|write|erase|decide): the lists, a source and a wiki page, the owner's changes to
 * a source, a page and the switch, cleaning a capture, and the facts a source proposes. The share sheet's `capture_to_library`
 * is not here: it keeps its own route and the encrypted outbox (companion-library.ts), and the vault download is not a
 * device tool. `decide_review_facts` takes the ticket `propose_review_facts` or `list_review_facts` handed this phone.
 */
const LIBRARY_GATEWAY_TOOLS = [
  "list_library",
  "search_library",
  "get_library_item",
  "get_library_page",
  "list_review_facts",
  "save_to_library",
  "update_library_item",
  "save_library_page",
  "update_library_settings",
  "propose_review_facts",
  "trash_review_fact",
  "process_library_capture",
  "decide_review_facts",
] as const;

/** The tools answered by the gateway. A name is added when the backend table lists it. */
export const GATEWAY_TOOLS = [
  "get_priorities",
  "list_ready_conversations",
  "save_ready_conversation",
  "set_day_pace",
  "set_priorities",
  "skip_ready_conversation",
  "start_ready_conversation",
  ...CONTACT_TOOLS,
  ...STRUCTURE_TOOLS,
  ...BOARD_TOOLS,
  ...AI_PLAN_TOOLS,
  ...JOURNAL_TOOLS,
  ...REVIEW_TOOLS,
  // A photo's caption and its removal with Undo; adding and reading carry files and have routes of their own.
  "update_journal_photo",
  "trash_journal_photo",
  "restore_journal_photo",
  // Shopping: the batch tick-off; the lists and items have their own routes (companion-shopping.ts).
  "set_shopping_items_purchased",
  // Control: changes, activity, memory, AI use and the connections of the owner (revoke_connection takes a ticket).
  "list_recent_changes",
  "show_work_changes",
  "list_assistant_activity",
  "get_memory_status",
  "get_ai_usage",
  // Whether a write that got no answer was recorded: the key it asks about rides in the Idempotency-Key header.
  "get_operation_status",
  "exclude_from_memory",
  "set_memory_settings",
  "list_connections",
  "revoke_connection",
  // Automations: read, draft and approve (approve_automation takes the ticket get_automation handed this phone).
  "list_automations",
  "get_automation",
  "save_automation",
  "approve_automation",
  "get_automation_report",
  ...SEARCH_TOOLS,
  ...COMMUNICATIONS_TOOLS,
  ...LIBRARY_GATEWAY_TOOLS,
] as const;

/** The gateway tools that change something: they are sent with an idempotency key. */
const GATEWAY_WRITES: ReadonlySet<string> = new Set([
  "approve_automation",
  "save_automation",
  "save_ready_conversation",
  "set_day_pace",
  "set_priorities",
  "skip_ready_conversation",
  "start_ready_conversation",
  ...CONTACT_TOOLS.filter(
    (name) => name !== "list_contacts" && name !== "get_contact_context",
  ),
  ...STRUCTURE_TOOLS.filter((name) => !name.startsWith("list_")),
  ...BOARD_TOOLS.filter(
    (name) => name !== "get_work_board" && name !== "list_step_actions",
  ),
  ...AI_PLAN_TOOLS.filter(
    (name) =>
      name !== "get_ai_plan" &&
      name !== "list_ai_steps" &&
      name !== "get_ai_step_run",
  ),
  ...JOURNAL_TOOLS.filter(
    (name) => !name.startsWith("get_") && !name.startsWith("list_"),
  ),
  ...REVIEW_TOOLS.filter(
    (name) => name !== "get_review" && name !== "get_review_card",
  ),
  "update_journal_photo",
  "trash_journal_photo",
  "restore_journal_photo",
  "set_shopping_items_purchased",
  ...COMMUNICATIONS_TOOLS.filter(
    (name) => name.startsWith("save_") || name === "decide_communication_draft",
  ),
  ...LIBRARY_GATEWAY_TOOLS.filter(
    (name) =>
      name !== "search_library" &&
      !name.startsWith("get_") &&
      !name.startsWith("list_"),
  ),
]);

const BASE = "/companion/v1/tools/";

/** Whether a gateway tool changes something (and so takes a key of its own), by name. */
export function isGatewayWrite(name: string): boolean {
  return GATEWAY_WRITES.has(name);
}

export function isGatewayTool(name: string): boolean {
  return (GATEWAY_TOOLS as readonly string[]).includes(name);
}

/** The planned call for a gateway tool, or undefined when the name is not one of them. */
export function planGateway(
  name: string,
  args: Args,
  h: PlanHelpers,
): Planned | undefined {
  if (!isGatewayTool(name)) return undefined;
  const { idempotency_key: given, ...body } = args;
  const request = { method: "POST" as const, path: `${BASE}${name}`, body };
  if (given !== undefined)
    return {
      request: { ...request, idempotencyKey: h.keyOf(given, "") },
      unwrap: true,
    };
  if (!GATEWAY_WRITES.has(name)) return { request, unwrap: true };
  // A write without a key of the room's own: one key for this action, kept until it is settled, so a retry repeats it.
  const signature = JSON.stringify([name, body]);
  return {
    request: { ...request, idempotencyKey: h.keyOf(undefined, signature) },
    signature,
    unwrap: true,
  };
}

/** The tool's structured content of a gateway answer; anything else is a failed call, never guessed from. */
export function structuredOf(body: unknown): Args | undefined {
  if (!isRecord(body)) return undefined;
  const { structured } = body;
  return isRecord(structured) ? structured : undefined;
}

/** The decision tool a gateway call is, when it needs a ticket; undefined for every other tool. */
function ticketTool(name: string) {
  return isGatewayTool(name) ? decisionTool(name) : undefined;
}

/**
 * The one-shot decision tickets the server handed this device, by "<tool>:<object id>" (the `tickets` of an answer).
 * Internal to the transport: never rendered, logged or forwarded. A ticket is used once, so it is taken out when sent.
 */
export class DeviceTickets {
  private readonly held = new Map<string, string>();

  /** Keeps the tickets of a gateway answer. */
  remember(body: unknown): void {
    if (!isRecord(body)) return;
    for (const [key, ticket] of validTickets(body.tickets))
      this.held.set(key, ticket);
  }

  /** Whether the ticket of this very decision is held now (the room offers a decision only then, as in Claude). */
  holds(name: string, args: Args): boolean {
    const decision = ticketTool(name);
    return (
      decision !== undefined && this.held.has(ticketKeyOf(name, decision, args))
    );
  }

  /** The read that hands out fresh tickets for this call, when it is a decision tool and none is held. */
  refreshFor(
    name: string,
    args: Args,
  ): { tool: string; args: Args } | undefined {
    const decision = ticketTool(name);
    if (!decision?.refresh) return undefined;
    if (this.held.has(ticketKeyOf(name, decision, args))) return undefined;
    return {
      tool: decision.refresh.tool,
      args: decision.refresh.args(args[decision.objectArg]) as Args,
    };
  }

  /**
   * The arguments ready to send. A decision tool without a held ticket first reads what hands one out (`read`), as the
   * bridge does in Claude; then its ticket is added.
   */
  async prepare(
    name: string,
    args: Args,
    read: (tool: string, args: Args) => Promise<unknown>,
  ): Promise<Args> {
    const refresh = this.refreshFor(name, args);
    if (refresh) await read(refresh.tool, refresh.args).catch(() => undefined);
    return this.attach(name, args);
  }

  /** The arguments with the held ticket of this decision added (and removed from here); as given when there is none. */
  attach(name: string, args: Args): Args {
    const decision = ticketTool(name);
    if (!decision) return args;
    const key = ticketKeyOf(name, decision, args);
    const ticket = this.held.get(key);
    if (ticket === undefined) return args;
    this.held.delete(key);
    return { ...args, decision_ticket: ticket };
  }
}
