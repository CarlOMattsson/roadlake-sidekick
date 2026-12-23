/**
 * The closed error code of a companion answer that was not a success (companion-transport.ts): the server's own code when
 * its body carries one, else the code of the status. Never free text, so nothing the server wrote reaches a screen.
 */
import { HostToolError } from "@/features/mcp-apps/bridge";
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

/**
 * The closed reasons a 409 may carry (`CONFLICT_REASONS` in `backend/src/sidekick/api/companion.py`; a test compares
 * them with the published contract). Anything else is left out, so no text the server wrote reaches a room.
 */
export const CONFLICT_REASONS: ReadonlySet<string> = new Set([
  "stale_version",
  "not_completed",
  "own_device",
  "plan_changed",
  "plan_not_approved",
  "step_not_ready",
  "run_not_open",
  "ai_limit_reached",
  "ai_runner_off",
  "ai_budget_reached",
  "automation_changed",
  "answer_not_changeable",
  "library_page_exists",
  "library_taken",
  "library_item_processed",
  "fact_already_decided",
  "matter_resolved",
  "client_update_required",
  "trash_changed",
]);

/** The closed reason of a 409 when its body names one of the known reasons; never free text. */
export function conflictReasonOf(
  status: number,
  body: unknown,
): string | undefined {
  if (status !== 409 || !isRecord(body)) return undefined;
  const { reason } = body;
  return typeof reason === "string" && CONFLICT_REASONS.has(reason)
    ? reason
    : undefined;
}

/** The server's closed error code when its body carries one; else the code of the status; never free text. */
function errorCodeOf(status: number, body: unknown): string | undefined {
  const code = isRecord(body) ? body.code : undefined;
  if (typeof code === "string" && ERROR_CODE.test(code)) return code;
  return codeOfStatus(status);
}

/** The room's error for an answer that was not a success: the closed code and, for a conflict, the closed reason. */
export function refusalOf(status: number, body: unknown): HostToolError {
  return new HostToolError(
    errorCodeOf(status, body),
    conflictReasonOf(status, body),
  );
}
