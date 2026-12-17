/**
 * Whether a write whose answer never came was recorded (the app-only get_operation_status). The question names the
 * idempotency key the write was sent with and the tool it was sent to, and the server answers from what it holds:
 * - `recorded`: the write went through; the room reads the record again and carries on as after a save.
 * - `unknown`: the server holds nothing under that key, so sending the same write with the same key again is safe.
 * - `in_progress`: the write is still being handled; the owner asks again in a moment.
 * A host that does not answer the tool (an older server, the phone) offers no check, and the room compares what it reads.
 */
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
