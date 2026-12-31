/**
 * The one-shot decision tickets of a page that calls the tools over HTTP (the phone, the browser workspace), by
 * "<tool>:<object id>". The server hands them out in the `tickets` of an answer, bound to this device or session; the
 * bridge keeps the same for a Claude host. Internal to the transport: never rendered, logged or forwarded. A ticket is
 * used once, so it is taken out when sent.
 */
import { isPlainObject } from "../../lib/mcp/shape";
import { decisionTool, ticketKeyOf, validTickets } from "./decision-tickets";

type Args = Record<string, unknown>;

export class HeldTickets {
  private readonly held = new Map<string, string>();

  /** `reaches`: whether a tool goes the way that hands out tickets; the other tools are left as they are. */
  constructor(private readonly reaches: (name: string) => boolean) {}

  /** The decision tool this name is, when it needs a ticket here; undefined for every other tool. */
  private decision(name: string) {
    return this.reaches(name) ? decisionTool(name) : undefined;
  }

  /** Keeps the tickets of an answer. */
  remember(body: unknown): void {
    if (!isPlainObject(body)) return;
    for (const [key, ticket] of validTickets(body.tickets))
      this.held.set(key, ticket);
  }

  /** Drops every ticket: they belonged to a session that has ended. */
  forget(): void {
    this.held.clear();
  }

  /** Whether the ticket of this very decision is held now (the room offers a decision only then, as in Claude). */
  holds(name: string, args: Args): boolean {
    const decision = this.decision(name);
    return (
      decision !== undefined && this.held.has(ticketKeyOf(name, decision, args))
    );
  }

  /** The read that hands out fresh tickets for this call; undefined when it is no decision, or no read does. */
  refreshOf(
    name: string,
    args: Args,
  ): { tool: string; args: Args } | undefined {
    const decision = this.decision(name);
    if (!decision?.refresh) return undefined;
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
    const refresh = this.holds(name, args)
      ? undefined
      : this.refreshOf(name, args);
    if (refresh) await read(refresh.tool, refresh.args).catch(() => undefined);
    return this.attach(name, args);
  }

  /** The arguments with the held ticket of this decision added (and removed from here); as given when there is none. */
  attach(name: string, args: Args): Args {
    const decision = this.decision(name);
    if (!decision) return args;
    const key = ticketKeyOf(name, decision, args);
    const ticket = this.held.get(key);
    if (ticket === undefined) return args;
    this.held.delete(key);
    return { ...args, decision_ticket: ticket };
  }
}
