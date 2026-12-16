/**
 * The device tool gateway over the companion API (ADR-016): the one transport branch for every tool the server lists
 * in `DEVICE_TOOLS` (backend/src/sidekick/companion/device_tools.py). A room calls the tool by its name and arguments,
 * exactly as it does in Claude; this planner sends them as the JSON body of `POST /companion/v1/tools/<name>` and the
 * answer is the tool's own structured content, so the room cannot tell the difference.
 *
 *   get_priorities  -> POST /companion/v1/tools/get_priorities  ({} or { include_history, limit })
 *   set_priorities  -> POST /companion/v1/tools/set_priorities  ({ expected_version, changes } + Idempotency-Key)
 *
 * Still closed: the name must be in `GATEWAY_TOOLS`, which only grows with the server's table; no URL or path comes from
 * the caller, and a write carries its key in the Idempotency-Key header (never in the body, which the server refuses).
 * What the server holds behind each name is reviewed per tool; the phone sends no argument it did not get from the room,
 * and the server checks every one against the tool's own schema. A later room adds its names here and nothing else.
 *
 * The tool's answer is wrapped (`{ api_version, tool, structured, tickets? }`); `structuredOf` takes the content out.
 * `tickets` are the decision tickets the tool issued; no room uses them yet (decision-tickets.ts).
 */
import {
  isRecord,
  type Args,
  type PlanHelpers,
  type Planned,
} from "./companion-plan";

/** The tools answered by the gateway. A name is added when the backend table lists it. */
export const GATEWAY_TOOLS = ["get_priorities", "set_priorities"] as const;

/** The gateway tools that change something: they are sent with an idempotency key. */
const GATEWAY_WRITES: ReadonlySet<string> = new Set(["set_priorities"]);

const BASE = "/companion/v1/tools/";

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
