/**
 * The closed error code of a companion answer that was not a success (companion-transport.ts): the server's own code when
 * its body carries one, else the code of the status. Never free text, so nothing the server wrote reaches a screen.
 */
import type { CompanionErrorCode } from "@/lib/mcp/errors";
import { isRecord } from "./companion-plan";

const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;

/** The closed status -> code table for answers whose body names no code of its own. */
function codeOfStatus(status: number): CompanionErrorCode | undefined {
  switch (status) {
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 400:
    case 422:
      return "validation_error";
    case 405:
      return "method_not_allowed";
    default:
      return undefined;
  }
}

/** The server's closed error code when its body carries one; else the code of the status; never free text. */
export function errorCodeOf(status: number, body: unknown): string | undefined {
  const code = isRecord(body) ? body.code : undefined;
  if (typeof code === "string" && ERROR_CODE.test(code)) return code;
  return codeOfStatus(status);
}
