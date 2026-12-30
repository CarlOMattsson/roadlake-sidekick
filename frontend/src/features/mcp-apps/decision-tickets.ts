/** The tickets the server hands the app for the decisions only the owner makes (bridge.ts sends them back). */

/** Result `_meta` key under which the server hands out one-shot decision tickets, `{ "<action>:<id>": ticket }`. */
const DECISION_TICKETS_META_KEY = "com.roadlake.sidekick/decisionTickets";
const MAX_TICKETS_PER_RESULT = 200;
const MAX_TICKET_LENGTH = 160;

type DecisionTool = {
  objectArg: string;
  /** The argument that names which of the tool's decisions is made; each has a ticket of its own. */
  decisionArg?: string;
  refresh?: { tool: string; args: (id: unknown) => object };
};

/**
 * The owner-decision tools that take a decision ticket: the argument naming the object the ticket is
 * bound to, and the read tool that hands out fresh tickets when the ticket was missing, spent or expired.
 * Without `refresh` the refusal goes to the room: it reads the record again and compares it with what the
 * owner saw before it asks once more.
 */
const DECISION_TOOLS: Readonly<Record<string, DecisionTool>> = {
  approve_ai_plan: {
    objectArg: "task_id",
    refresh: { tool: "get_ai_plan", args: (id) => ({ task_id: id }) },
  },
  run_ai_plan: {
    objectArg: "task_id",
    refresh: { tool: "get_ai_plan", args: (id) => ({ task_id: id }) },
  },
  approve_automation: {
    objectArg: "automation_id",
    refresh: {
      tool: "get_automation",
      args: (id) => ({ automation_id: id }),
    },
  },
  approve_suggestion_group: {
    objectArg: "group_digest",
    refresh: { tool: "list_suggestions", args: () => ({}) },
  },
  decide_review_facts: {
    objectArg: "proposal_id",
    refresh: {
      tool: "list_review_facts",
      args: (id) => ({ proposal_id: id, state: "proposed" }),
    },
  },
  revoke_connection: {
    objectArg: "connection_id",
    refresh: { tool: "list_connections", args: () => ({}) },
  },
  set_health_sharing: {
    objectArg: "part",
    decisionArg: "on",
    refresh: { tool: "get_health_sharing", args: () => ({}) },
  },
  decide_communication_draft: {
    objectArg: "draft_id",
    decisionArg: "decision",
  },
  decide_triage_item: {
    objectArg: "item_id",
    refresh: { tool: "get_triage_item", args: (id) => ({ item_id: id }) },
  },
  // No refresh: a new ticket may stand for another group than the one the owner saw, so the room reads and compares.
  approve_triage_group: { objectArg: "group_digest", decisionArg: "surface" },
  finish_triage_run: {
    objectArg: "run_id",
    decisionArg: "to",
    refresh: { tool: "get_triage_run", args: (id) => ({ run_id: id }) },
  },
  // The ticket is bound to the decision, and no read is keyed by it: the room reads the row again and asks once more.
  undo_triage_decision: { objectArg: "decision_id" },
};

/** What the bridge must know of `name` when it is an owner-decision tool; undefined for every other tool. */
export function decisionTool(name: string): DecisionTool | undefined {
  return Object.hasOwn(DECISION_TOOLS, name) ? DECISION_TOOLS[name] : undefined;
}

/** The key the server hands a call's ticket out under: "<tool>:<object id>", or "<tool>.<decision>:<object id>". */
export function ticketKeyOf(
  name: string,
  tool: DecisionTool,
  args: object,
): string {
  const given = args as Record<string, unknown>;
  const action = tool.decisionArg
    ? `${name}.${String(given[tool.decisionArg])}`
    : name;
  return `${action}:${String(given[tool.objectArg])}`;
}

/**
 * Reads the decision tickets from a result's `_meta`. Defensive: only a plain object of string values
 * is taken, with a cap on the entry count and the ticket length; anything else is ignored.
 */
export function ticketsFromMeta(meta: unknown): [string, string][] {
  if (typeof meta !== "object" || meta === null || Array.isArray(meta))
    return [];
  return validTickets(
    (meta as Record<string, unknown>)[DECISION_TICKETS_META_KEY],
  );
}

/** The same checks for a ticket map that is not in a `_meta` (the `tickets` of a device tool answer). */
export function validTickets(tickets: unknown): [string, string][] {
  if (typeof tickets !== "object" || tickets === null || Array.isArray(tickets))
    return [];
  const entries = Object.entries(tickets);
  if (entries.length > MAX_TICKETS_PER_RESULT) return [];
  const valid: [string, string][] = [];
  for (const [key, ticket] of entries) {
    if (
      typeof ticket === "string" &&
      ticket !== "" &&
      ticket.length <= MAX_TICKET_LENGTH
    )
      valid.push([key, ticket]);
  }
  return valid;
}
