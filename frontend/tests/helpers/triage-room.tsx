import { render } from "@testing-library/react";
import { vi } from "vitest";

import {
  decisionTool,
  ticketKeyOf,
  ticketsFromMeta,
} from "@/features/mcp-apps/decision-tickets";
import { stoppedRowsField } from "@/features/mcp-apps/error-fields";
import type { Surface } from "@/features/mcp-apps/group-surface";
import { createAppToolRegistry } from "@/features/mcp-apps/app-tools";
import type { RoomProps, RoomTransport } from "@/features/mcp-apps/room-types";
import { WorkRoom } from "@/features/work-app/room";
import { TriageServer } from "../fixtures/triage-server";

/** A refusal as the bridge throws it: with the server's code when it answered, without one when nothing did. */
const refused = (body: unknown) =>
  Object.assign(new Error("Tool failed"), body ?? {}, {
    name: "HostToolError",
    stoppedRows: stoppedRowsField(body),
  });

/** The room's transport over the made-up server, with one-shot tickets kept as the bridge keeps them. */
export function transportOver(
  server: TriageServer,
  surface: Surface | (() => Surface) = "other",
) {
  const tickets = new Map<string, string>();
  const registry = createAppToolRegistry();
  const transport: RoomTransport = {
    call: async <T,>(name: string, args: object): Promise<T> => {
      const decision = decisionTool(name);
      const key = decision && ticketKeyOf(name, decision, args);
      const ticket = key === undefined ? undefined : tickets.get(key);
      if (key !== undefined) tickets.delete(key);
      const answer = await server.handle(name, {
        ...args,
        ...(ticket ? { decision_ticket: ticket } : {}),
      });
      for (const [one, given] of ticketsFromMeta(answer._meta))
        tickets.set(one, given);
      if (answer.isError) throw refused(answer.structuredContent);
      return answer.structuredContent as T;
    },
    holdsDecision: () => true,
    surface: () => (typeof surface === "function" ? surface() : surface),
    requestDisplayMode: vi.fn(),
    updateModelContext: vi.fn(),
    openLink: vi.fn().mockResolvedValue(true),
    registerTool: registry.register,
  };
  return { transport, registry };
}

/** The review as a get_triage_run result opens it. */
export async function openTriage(
  server = new TriageServer(),
  props: Partial<RoomProps> = {},
  surface?: Surface | (() => Surface),
) {
  const { transport, registry } = transportOver(server, surface);
  // The result that opened the room carries tickets too: ask as the host did.
  const initial = await transport.call("get_triage_run", {});
  const shown: RoomProps = {
    transport,
    mode: "full",
    view: "triage",
    initial,
    resultId: 1,
    active: true,
    ...props,
  };
  const view = render(<WorkRoom {...shown} />);
  return {
    server,
    transport,
    registry,
    view,
    rerender: (next: Partial<RoomProps>) =>
      view.rerender(<WorkRoom {...shown} {...next} />),
  };
}
