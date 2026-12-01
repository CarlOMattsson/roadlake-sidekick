import type { RoomTransport } from "../mcp-apps/room-types";
import {
  CONNECTIONS_REFUSED,
  writeFailure,
  type ConnectionList,
  type ConnectionsRead,
  type ControlTransport,
  type RevokeResult,
} from "./transport";

/**
 * The reads and the one write of the Connections view, each a tool called through the room's transport. A tool the host
 * says it does not have (`supportsTool` false) is left out, and the view then draws no tab or no Revoke. A host
 * without `supportsTool` (Claude) has both.
 *
 * A read the server refuses for lack of permission resolves `"refused"`: most connectors are not given the owner scope
 * these tools need, and the view explains that calmly instead of offering Try again. Any other failure is thrown.
 * `revoke_connection` is app-only: the view calls `revokeConnection` only after the owner's own yes, and the host bridge
 * sends the decision ticket `list_connections` handed out with it (`DECISION_TOOLS` in the bridge).
 */
export function createConnectionsTransport(
  call: RoomTransport["call"],
  supportsTool?: RoomTransport["supportsTool"],
): Pick<ControlTransport, "connections" | "revokeConnection"> {
  const listed = supportsTool?.("list_connections") !== false;
  const revocable = listed && supportsTool?.("revoke_connection") !== false;
  return {
    ...(listed
      ? {
          connections: async (): Promise<ConnectionsRead> => {
            try {
              return await call<ConnectionList>("list_connections", {});
            } catch (error) {
              if (writeFailure(error) === "forbidden")
                return CONNECTIONS_REFUSED;
              throw error;
            }
          },
        }
      : {}),
    ...(revocable
      ? {
          revokeConnection: (connection) =>
            call<RevokeResult>("revoke_connection", {
              kind: connection.kind,
              connection_id: connection.id,
            }),
        }
      : {}),
  };
}
