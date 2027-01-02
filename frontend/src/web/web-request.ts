/**
 * One request to the workspace's own server. Every address is on the page's own origin; the cookie goes with it by
 * itself and the page never sees it. Three outcomes: an answer that can be read, a refusal with its closed code
 * (`HostToolError`, as from the bridge), or no answer (`WebConnectionError`), after which a write may still have been
 * done. Nothing the server wrote as free text is kept.
 */
import {
  closedField,
  currentVersionField,
  stoppedRowsField,
} from "@/features/mcp-apps/error-fields";
import { HostToolError } from "@/features/mcp-apps/bridge";

/** A call without an answer after this long counts as lost. The slowest read takes a second or two. */
export const ANSWER_TIMEOUT_MS = 30_000;

/** The server could not be reached, or no answer came in time: the rooms say that there is no contact. */
export class WebConnectionError extends Error {
  constructor() {
    super("No answer from the server");
    this.name = "WebConnectionError";
  }
}

export type WebAnswer = {
  status: number;
  /** The parsed body; undefined when there is none or it is not JSON. */
  body: unknown;
  /** The seconds of a `Retry-After`, when the server gave one. */
  retryAfter?: number;
};

/** The code of an answer whose body names none. */
const CODE_OF_STATUS: Readonly<Record<number, string>> = {
  400: "validation_error",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "validation_error",
  422: "validation_error",
  429: "rate_limited",
};

/** What answers in the server's place when it is not there: a proxy in front of it. */
const NOT_THE_SERVER: ReadonlySet<number> = new Set([408, 502, 503, 504]);

/** Sends the request and reads the answer, whatever its status. */
export async function webRequest(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: {
    body?: object;
    headers?: Record<string, string>;
    /** The request outlives a page that is being closed. */
    keepalive?: boolean;
  } = {},
): Promise<WebAnswer> {
  const { body, headers, keepalive } = options;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), ANSWER_TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: giveUp.signal,
      ...(keepalive ? { keepalive } : {}),
      headers: {
        Accept: "application/json",
        // A page of another origin cannot set this without asking the server first.
        "X-Sidekick-Web": "1",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    const wait = Number(response.headers.get("Retry-After"));
    return {
      status: response.status,
      body: parsed(text),
      ...(wait > 0 ? { retryAfter: wait } : {}),
    };
  } catch {
    throw new WebConnectionError();
  } finally {
    clearTimeout(timer);
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Whether the answer is a success. */
export const succeeded = ({ status }: WebAnswer) =>
  status >= 200 && status < 300;

/** The error a room is given for an answer that was not a success. */
export function refusalOf({ status, body }: WebAnswer): Error {
  const code = closedField(body, "code");
  if (code === undefined && NOT_THE_SERVER.has(status))
    return new WebConnectionError();
  return new HostToolError(
    code ?? CODE_OF_STATUS[status],
    closedField(body, "reason"),
    currentVersionField(body),
    stoppedRowsField(body),
  );
}
