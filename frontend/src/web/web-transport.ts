/**
 * RoomTransport of the browser workspace: a room's tool call becomes `POST /tools/<name>` on the page's own origin, with
 * the arguments as they are. The rooms cannot tell it from Claude's bridge: the same results, the same closed errors, the
 * same decision tickets. Two things are its own:
 *
 * - The idempotency key goes in a header, never in the body.
 * - The session may end while the page stands open (it is old, or was ended in a terminal). The first answer that says so
 *   is told to `onSignedOut` once, and nothing more is sent until the owner has signed in again (`resume`). The call that
 *   met it fails as `unauthorized`: a decision under way was not made.
 */
import { HostToolError } from "@/features/mcp-apps/bridge";
import { readSurface } from "@/features/mcp-apps/group-surface";
import { HeldTickets } from "@/features/mcp-apps/held-tickets";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { clearWire } from "@/lib/mcp/clear-wire";
import { isPlainObject } from "@/lib/mcp/shape";
import { OwnWrites } from "./own-writes";
import {
  refusalOf,
  succeeded,
  WebConnectionError,
  webRequest,
} from "./web-request";
import { WEB_TOOLS } from "./web-tools";

type Args = Record<string, unknown>;

const TOOLS: ReadonlySet<string> = new Set(WEB_TOOLS);
const READS = /^(?:get|list|search|poll)(?:_|$)/;

/** The server wanted a ticket that is fresh. Every other refusal would only be given again. */
const wantsTicket = (error: unknown): error is HostToolError =>
  error instanceof HostToolError && error.reason === "app_only";

export type WebEvents = {
  /** The server no longer knows the session. */
  onSignedOut: () => void;
  /** Whether the last call got an answer; told only when it changes. */
  onContact?: (contact: boolean) => void;
};

export class WebRoomTransport implements RoomTransport {
  /** What the page changed itself, for the poll (use-web-live.ts). */
  readonly own = new OwnWrites();
  private readonly tickets = new HeldTickets((name) => TOOLS.has(name));
  private signedOut = false;
  /** Counts the sign-ins: an answer to a call from before the last one says nothing of the session now. */
  private session = 0;
  private contact = true;

  constructor(private readonly events: WebEvents) {}

  /** The owner has signed in again: calls go out, and the old session's tickets are worth nothing. */
  resume(): void {
    this.session += 1;
    this.signedOut = false;
    this.tickets.forget();
  }

  /** Arrow properties, so a room may take `transport.call` out of the object (WorkRoom does). */
  call = async <T>(name: string, given: object): Promise<T> => {
    const args = given as Args;
    const ready = await this.tickets.prepare(name, args, this.send);
    try {
      return await this.send<T>(name, ready);
    } catch (error) {
      // The ticket was spent or had grown old: fetch a fresh one and decide once more, as the bridge does.
      const refresh = this.tickets.refreshOf(name, args);
      if (!refresh || !wantsTicket(error)) throw error;
      try {
        await this.send(refresh.tool, refresh.args);
      } catch {
        throw error;
      }
      if (!this.tickets.holds(name, args)) throw error;
      return await this.send<T>(name, this.tickets.attach(name, args));
    }
  };

  private readonly send = async <T>(name: string, args: Args): Promise<T> => {
    if (!TOOLS.has(name)) throw new HostToolError("not_found");
    if (this.signedOut) throw new HostToolError("unauthorized");
    const { idempotency_key: key, ...body }: Args = clearWire(name, args);
    const { session } = this;
    const write = READS.test(name) ? undefined : this.own.begin(body);
    let answer;
    try {
      answer = await webRequest("POST", `/tools/${name}`, {
        body,
        headers: typeof key === "string" ? { "Idempotency-Key": key } : {},
      });
    } catch (error) {
      // It may have been carried out.
      write?.done(undefined);
      this.hasContact(false);
      throw error;
    }
    if (!succeeded(answer)) {
      const refusal = refusalOf(answer);
      if (refusal instanceof WebConnectionError) write?.done(undefined);
      else write?.refused();
      this.hasContact(!(refusal instanceof WebConnectionError));
      if (answer.status === 401) this.ended(session);
      throw refusal;
    }
    this.hasContact(true);
    write?.done(isPlainObject(answer.body) && answer.body.structured);
    if (!isPlainObject(answer.body) || !isPlainObject(answer.body.structured))
      throw new HostToolError(undefined);
    if (session === this.session) this.tickets.remember(answer.body);
    return answer.body.structured as T;
  };

  private ended(session: number) {
    if (this.signedOut || session !== this.session) return;
    this.signedOut = true;
    this.tickets.forget();
    this.events.onSignedOut();
  }

  private hasContact(contact: boolean) {
    if (this.contact === contact) return;
    this.contact = contact;
    this.events.onContact?.(contact);
  }

  holdsDecision: NonNullable<RoomTransport["holdsDecision"]> = (name, args) =>
    this.tickets.holds(name, args as Args);

  supportsTool: NonNullable<RoomTransport["supportsTool"]> = (name) =>
    TOOLS.has(name);

  /** A browser window on a computer, unless the device says it is one held in the hand (group-surface.ts). */
  surface: NonNullable<RoomTransport["surface"]> = () =>
    readSurface({ platform: "web" });

  /** The page is always full: there is no other mode to ask for. */
  requestDisplayMode: RoomTransport["requestDisplayMode"] = () =>
    Promise.resolve("fullscreen");

  /** No model listens here. */
  updateModelContext: RoomTransport["updateModelContext"] = () =>
    Promise.resolve();
}
