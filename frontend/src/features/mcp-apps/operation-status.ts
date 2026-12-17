/**
 * Whether a write whose answer never came was recorded (the app-only get_operation_status). The question names the
 * idempotency key the write was sent with and the tool it was sent to, and the server answers from what it holds:
 * - `recorded`: the write went through; the room reads the record again and carries on as after a save.
 * - `unknown`: the server holds nothing under that key, so sending the same write with the same key again is safe.
 * - `in_progress`: the write is still being handled; the owner asks again in a moment.
 * A host that does not answer the tool (an older server) offers no check, and the room compares what it reads. The phone
 * answers it with the key in the Idempotency-Key header; a phone refused the question (`statusRefused`: 403, or 404/405
 * from an older server) has the room read the object as it does where the tool is missing. Any other failure of the
 * question leaves the write open: a read never stands in for a check that could not be made.
 * Until a check or a read settles it, the write stays open by the object it was about (uncertain-writes.ts), so every
 * view of that object offers Check status rather than a second write.
 */
import { HostToolError } from "./bridge";
import type {
  ToolInputs,
  ToolResults,
} from "../../lib/mcp/tool-results.generated";
import type { RoomTransport } from "./room-types";

export type OperationName = ToolInputs["get_operation_status"]["operation"];
export type OperationStatus = ToolResults["get_operation_status"]["status"];

export type OperationStatusCheck = (
  idempotencyKey: string,
  operation: OperationName,
) => Promise<OperationStatus>;

export const OPERATION_STATUS_TOOL = "get_operation_status";

/**
 * What an answer settles about the write: `recorded`; `not_done` when the server holds nothing under the key, so a new
 * write is safe; `in_progress` while it is still being handled.
 */
export type Settled = "recorded" | "not_done" | "in_progress";

export function settledOf(status: OperationStatus): Settled {
  return status === "unknown" ? "not_done" : status;
}

/**
 * The status question cannot be answered here, so the room reads the object instead: 403 (the server also answers it
 * for a device without `companion:control:read`, and for one without the capability of the write's room), or 404/405,
 * an older server without the tool. Any other failure leaves the write open, and a read never decides "not done" by
 * itself.
 */
export function statusRefused(error: unknown): boolean {
  return (
    error instanceof HostToolError &&
    (error.code === "forbidden" ||
      error.code === "not_found" ||
      error.code === "method_not_allowed")
  );
}

/** The status question over the host's tools/call, or nothing where the host does not answer it. */
export function createOperationStatusCheck(
  call: RoomTransport["call"],
  enabled: boolean,
): OperationStatusCheck | undefined {
  if (!enabled) return undefined;
  return (idempotencyKey, operation) =>
    call<ToolResults["get_operation_status"]>(OPERATION_STATUS_TOOL, {
      idempotency_key: idempotencyKey,
      operation,
    }).then((answer) => answer.status);
}
