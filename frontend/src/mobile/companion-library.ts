/**
 * The share sheet's save to the Library over the companion routes (ADR-005). One tool, from this CLOSED list, to one named
 * route; no generic execute, no path from the caller, no argument outside what the route takes.
 *
 *   capture_to_library -> POST /companion/v1/library/captures   ({ url?, title?, text? }; one of url and text is required)
 *
 * The write sends its key in the Idempotency-Key header, so a second send of the same capture is the same capture. The
 * answer is a receipt: it says the capture was kept and is never read. Without a network the phone's outbox keeps it,
 * encrypted (what somebody saves to read says as much about them as what they write), and sends it with that key.
 * The Library has no room in the app: only the share sheet asks for this tool, and only when the server names the room.
 */
import {
  type Args,
  type PlanHelpers,
  type Planned,
  type Queueable,
} from "./companion-plan";

/** The routes, for reading and for the contract tests that compare them with the backend. Nothing is built from it. */
export const LIBRARY_ROUTES = {
  capture_to_library: {
    method: "POST",
    path: "/companion/v1/library/captures",
  },
} as const;

/** The tool names this planner answers. */
export const LIBRARY_TOOLS = ["capture_to_library"] as const;

/** A title takes 200 characters, as for a task and a journal entry; the shared text takes 10 000 (the share's own limit). */
export const CAPTURE_TITLE_MAX = 200;
export const CAPTURE_TEXT_MAX = 10_000;

const KEYS = ["url", "title", "text", "idempotency_key"] as const;

/** The planned call for the library tool, or undefined when the name is not it. */
export function planLibrary(
  name: string,
  args: Args,
  h: PlanHelpers,
): Planned | undefined {
  if (name !== "capture_to_library") return undefined;
  h.onlyKeys(args, KEYS);
  /** A field the route takes: text within its limit; null, undefined and a blank one mean "not given". */
  const field = (key: "url" | "title" | "text", max: number) => {
    const value = args[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string" || value.length > max) return h.invalid();
    return value.trim() === "" ? undefined : value;
  };
  const url = field("url", CAPTURE_TEXT_MAX);
  const title = field("title", CAPTURE_TITLE_MAX);
  const text = field("text", CAPTURE_TEXT_MAX);
  // Something to keep is required: a link or a text. A title alone is not a capture.
  if (url === undefined && text === undefined) return h.invalid();
  const body: Args = {
    ...(url === undefined ? {} : { url }),
    ...(title === undefined ? {} : { title }),
    ...(text === undefined ? {} : { text }),
  };
  const path = LIBRARY_ROUTES.capture_to_library.path;
  // The signature is the action itself, so a retry of the same capture sends the same key.
  const signature = JSON.stringify([name, path, body]);
  const queue: Queueable = {
    kind: "record",
    write: "capture_to_library",
    body,
  };
  return {
    request: {
      method: "POST",
      path,
      body,
      idempotencyKey: h.keyOf(args.idempotency_key, signature),
    },
    signature,
    queue,
  };
}
