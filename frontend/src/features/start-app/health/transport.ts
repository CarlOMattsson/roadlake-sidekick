import { createContext } from "react";

import type {
  ToolInputs,
  ToolResults,
} from "../../../lib/mcp/tool-results.generated";
import { HostToolError } from "../../mcp-apps/bridge";
import { keyFor } from "../../mcp-apps/idempotency";
import type { RoomTransport } from "../../mcp-apps/room-types";
import { toolOffered } from "../../mcp-apps/tool-support";
import type { CheckIn, HealthRead, Moment } from "./model";

/** The two parts Claude may be let read, each agreed to by itself (ADR-018 section 4). */
export type SharedPart = ToolInputs["set_health_sharing"]["part"];

/** Whether Claude may read each part, and what the owner reads before saying yes. */
export type Sharing = ToolResults["get_health_sharing"];

type Read = ToolResults["get_health"];
/** get_health as it arrives: a part the owner does not share with Claude is left out, never null. */
type SharedRead = { [Part in keyof Read]?: NonNullable<Read[Part]> };

/** Claude may read neither part: the server says so with data as without, and nothing already read may stay. */
export const notShared = (cause: unknown) =>
  cause instanceof HostToolError && cause.reason === "not_shared";

/** This conversation has run an automation or an AI step: the server reads no health in it, however often it is asked. */
export const afterRun = (cause: unknown) =>
  cause instanceof HostToolError && cause.reason === "run_session";

/** How many days back one read asks for: the shown week and the days its averages are of. */
export const READ_DAYS = 30;

/**
 * Health's reads and writes for one reader. `read` answers what that reader may see; a refusal, or a server that has the
 * features off, rejects, and nothing of health is then drawn.
 */
export type HealthApi = {
  read: () => Promise<HealthRead>;
  record?: (checkIn: CheckIn, key: string) => Promise<unknown>;
  /** The questions of a moment are left out: the phone takes its notification down. */
  skipped?: (moment: Moment) => void;
  /** Deletes a day's own answers. */
  remove?: (day: string) => Promise<unknown>;
  /** Claude's own switches, for the page drawn in Claude. Each change is the owner's own tap (a decision ticket). */
  sharing?: {
    read: () => Promise<Sharing>;
    set: (part: SharedPart, on: boolean, version: number) => Promise<unknown>;
  };
};

/**
 * What a host around the rooms brings to health: the phone reads over its own routes and has the screen where it is set
 * up. `null`: the server has the features off, so nothing of them is drawn or asked for. Absent (Claude): the tools.
 */
export type HealthHost = {
  api: HealthApi;
  openSetup: () => void;
} | null;
export const HealthHostContext = createContext<HealthHost | undefined>(
  undefined,
);

/** Health through the server's own tools, as Claude's host calls them. */
export function createToolHealth(
  transport: RoomTransport,
): HealthApi | undefined {
  const { call } = transport;
  if (!toolOffered(transport, "get_health")) return undefined;
  return {
    read: () =>
      call<SharedRead>("get_health", {
        days: READ_DAYS,
      } satisfies ToolInputs["get_health"]),
    record: (checkIn, key) =>
      call("record_check_in", { ...checkIn, idempotency_key: key }),
    sharing: {
      read: () => call<Sharing>("get_health_sharing", {}),
      set: (part, on, version) =>
        call("set_health_sharing", {
          part,
          on,
          version,
          idempotency_key: keyFor(undefined, part).key,
        }),
    },
  };
}
