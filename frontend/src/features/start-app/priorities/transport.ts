import { HostToolError } from "../../mcp-apps/bridge";
import type { RoomTransport } from "../../mcp-apps/room-types";
import { toolOffered } from "../../mcp-apps/tool-support";
import { createLinkSearch, type LinkSearch } from "./link-search";
import {
  HISTORY_LIMIT,
  isPrioritiesBoard,
  type PrioritiesBoard,
  type PrioritiesWrite,
  type PrioritiesWriteArgs,
} from "./model";

/**
 * The priorities card's reads and writes (design §5.2), each a tool called through the room's transport (the host's
 * tools/call): no credential and no request of the app's own. `offered` is false where the host cannot answer
 * get_priorities, and Start then draws no row to the card. `write` is offered only where the host has set_priorities;
 * without it the card is read only. Every write carries the version the card read and its own idempotency key.
 */
export type PrioritiesTransport = {
  offered: boolean;
  read: () => Promise<PrioritiesBoard>;
  history: () => Promise<PrioritiesBoard>;
  write?: (args: PrioritiesWriteArgs) => Promise<PrioritiesWrite>;
  /** Finds records to link while adding or editing (link-search.ts); absent where the host has no `search`. */
  searchLinks?: LinkSearch;
};

/** An answer that is not a board is a failed read, never a board drawn from guesses. */
function asBoard<T extends PrioritiesBoard>(value: unknown): T {
  if (!isPrioritiesBoard(value)) throw new Error("not a priorities board");
  return value as T;
}

export function createPrioritiesTransport(
  transport: RoomTransport,
): PrioritiesTransport {
  const { call } = transport;
  const searchLinks = createLinkSearch(transport);
  return {
    ...(searchLinks ? { searchLinks } : {}),
    offered: toolOffered(transport, "get_priorities"),
    read: () => call<unknown>("get_priorities", {}).then(asBoard),
    history: () =>
      call<unknown>("get_priorities", {
        include_history: true,
        limit: HISTORY_LIMIT,
      }).then(asBoard),
    ...(toolOffered(transport, "set_priorities")
      ? {
          write: (args: PrioritiesWriteArgs) =>
            call<unknown>("set_priorities", args).then(
              asBoard<PrioritiesWrite>,
            ),
        }
      : {}),
  };
}

/** The server refused the write because the board moved on since it was read (`version_conflict`). */
export function isConflict(error: unknown): boolean {
  return (
    error instanceof HostToolError &&
    (error.code === "conflict" ||
      error.code === "version_conflict" ||
      error.reason === "stale_version" ||
      error.reason === "version_conflict")
  );
}

/** Refusals the card says in words of its own, after reading the board again. */
export type RefusalReason = "contact_not_in_not_now" | "link_not_found";

/** The server refused a move with a contact into Inte nu, or a link change whose link is gone. */
export function refusalOf(error: unknown): RefusalReason | undefined {
  if (!(error instanceof HostToolError)) return undefined;
  for (const reason of ["contact_not_in_not_now", "link_not_found"] as const)
    if (error.reason === reason || error.code === reason) return reason;
  return undefined;
}

/** The server refused an add or a move because the tier already holds three (`tier_full`). */
export function isTierFull(error: unknown): boolean {
  return (
    error instanceof HostToolError &&
    (error.code === "tier_full" || error.reason === "tier_full")
  );
}
