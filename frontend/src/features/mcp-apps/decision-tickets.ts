/** The tickets the server hands the app for the decisions only the owner makes (bridge.ts sends them back). */

/** Result `_meta` key under which the server hands out one-shot decision tickets, `{ "<action>:<id>": ticket }`. */
const DECISION_TICKETS_META_KEY = "com.roadlake.sidekick/decisionTickets";
const MAX_TICKETS_PER_RESULT = 200;
const MAX_TICKET_LENGTH = 160;

/**
 * The owner-decision tools that take a decision ticket: the argument naming the object the ticket is
 * bound to, and the read tool that hands out fresh tickets when the ticket was missing, spent or expired.
 */
export const DECISION_TOOLS: Readonly<
  Record<
    string,
    {
      objectArg: string;
      refresh: { tool: string; args: (id: unknown) => object };
    }
  >
> = {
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
};

/**
 * Reads the decision tickets from a result's `_meta`. Defensive: only a plain object of string values
 * is taken, with a cap on the entry count and the ticket length; anything else is ignored.
 */
export function ticketsFromMeta(meta: unknown): [string, string][] {
  if (typeof meta !== "object" || meta === null || Array.isArray(meta))
    return [];
  const tickets = (meta as Record<string, unknown>)[DECISION_TICKETS_META_KEY];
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
