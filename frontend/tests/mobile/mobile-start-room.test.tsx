// The Start room in the mobile app: the home view and the suggestion inbox over the companion routes. The native plugin
// and the platform are simulated; this is not a real Android run or a real Claude host.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import type { NativeRequest } from "@/mobile/sidekick-native";
import {
  fakeNative,
  isWrite,
  ok,
  type FakeNative,
} from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import { fullStart, homeIds, skipped } from "@tests/e2e/start-home-fixtures";
import {
  groupItems,
  inboxPage,
  reviewItems,
  sid,
} from "@tests/e2e/suggestions-fixtures";
import { stubCardLayout } from "@tests/features/mcp-apps/ui/card-layout";

const AGENDA = { items: [], filters: {}, next_cursor: null };
const DIGEST = "a".repeat(64);

/** A group of the first two safe cards, so "Godkänn alla 2" sends the server's own group. */
const SMALL_GROUP = {
  ...inboxPage,
  items: [...groupItems.slice(0, 2), ...reviewItems],
  groups: [
    {
      ...inboxPage.groups[0]!,
      count: 2,
      suggestion_ids: [sid(1), sid(2)],
    },
  ],
};

/** What the server answers; `decideRefused` is a device without `companion:suggestions:decide`. */
function server(options: { decideRefused?: boolean } = {}) {
  return (request: NativeRequest) => {
    if (request.path === "/companion/v1/work/agenda") return ok(AGENDA);
    if (request.path === "/companion/v1/start") return ok(fullStart);
    if (request.path === "/companion/v1/suggestions") return ok(SMALL_GROUP);
    if (request.path === "/companion/v1/tools/skip_ready_conversation")
      return ok({
        api_version: "companion.v1",
        tool: "skip_ready_conversation",
        structured: skipped,
      });
    if (
      options.decideRefused &&
      request.path === "/companion/v1/suggestions/decisions"
    )
      return {
        status: 403,
        body: { code: "forbidden", reason: "capability_missing" },
      };
    if (request.path === "/companion/v1/suggestions/group-approvals")
      return ok({
        items: [sid(1), sid(2)].map((id) => ({
          suggestion_id: id,
          state: "applied",
          version: 2,
          error_code: null,
          applied: null,
        })),
      });
    return { status: 404, body: { code: "not_found" } };
  };
}

function app(native: FakeNative) {
  const platform = simulatedPlatform();
  render(
    <PairingGate native={native} platform={platform} locale="sv">
      <MobileApp
        transport={new CompanionRoomTransport(native)}
        platform={platform}
        locale="sv"
        native={native}
      />
    </PairingGate>,
  );
  return platform;
}

async function openStart(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(
    Array.from(strip.querySelectorAll("button")).find(
      (button) => button.textContent === "Start",
    )!,
  );
}

/** The requests of this method; a POST means a write (a gateway read is a POST without a key, left out). */
const calls = (native: FakeNative, method: string) =>
  native.requests.filter(
    (request) =>
      request.method === method && (method !== "POST" || isWrite(request)),
  );

/** The POSTs that change something: the automation reads are POSTs too, through the device tool gateway. */
const writes = (native: FakeNative) =>
  calls(native, "POST").filter(
    (request) => !/_automations?(_report)?$/.test(request.path),
  );

beforeEach(() => stubCardLayout(300));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the Start room on the phone", () => {
  it("is the first cell of the room strip, before Arbete", async () => {
    app(fakeNative(server()));

    const strip = await screen.findByRole("navigation", { name: "Rum" });
    expect(
      Array.from(strip.querySelectorAll("button")).map((b) => b.textContent),
    ).toEqual(["Start", "Arbete", "Dagbok", "Inköp", "Mer"]);
  });

  it("reads get_start through the transport and shows the day's rows", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server());
    app(native);

    await openStart(user);

    expect(await screen.findByText("Boka tid hos tandläkaren")).toBeVisible();
    expect(screen.getByText("Skicka offerten till Lena")).toBeVisible();
    expect(calls(native, "GET").map((request) => request.path)).toContain(
      "/companion/v1/start",
    );
  });

  it("copies a ready conversation's phrase for Claude, and skips it through the device tool gateway", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server());
    app(native);

    await openStart(user);
    await screen.findByText("Morgonplan");

    // The phone has no message to send: no Starta. Its main answer copies the exact phrase (with the conversation's
    // id, as a sent one has) to paste in Claude, and copying writes nothing to the server.
    expect(screen.queryByRole("button", { name: "Starta" })).toBeNull();
    expect(
      screen.getByText("Kopiera startfrasen och klistra in den i Claude.", {
        exact: false,
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Kopiera startfras" }));
    expect(await navigator.clipboard.readText()).toBe(
      `Starta det färdiga samtalet ”Morgonplan” (${homeIds.evening}).`,
    );
    expect(
      await screen.findByText("Kopierad. Klistra in i Claude."),
    ).toBeVisible();
    // The automations are device tools now: the room offers the way to them.
    expect(screen.getByRole("button", { name: /^Automationer/ })).toBeVisible();
    expect(writes(native)).toEqual([]);
    // The copy is a handover begun, not a conversation started: the card says so and continues or cancels it.
    expect(screen.getByText("Påbörjad överlämning.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Fortsätt i Claude" }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Avbryt överlämningen" }),
    );
    expect(screen.queryByText("Påbörjad överlämning.")).toBeNull();
    expect(writes(native)).toEqual([]);

    // Skipping is the device tool: its key in the header, the conversation in the body.
    await user.click(screen.getByRole("button", { name: /Inte idag/ }));
    await waitFor(() => expect(writes(native)).toHaveLength(1));
    const [skip] = writes(native);
    expect(skip?.path).toBe("/companion/v1/tools/skip_ready_conversation");
    expect(skip?.body).toEqual({ conversation_id: homeIds.evening });
    expect(skip?.idempotencyKey).toMatch(/.{8,}/);
  });

  it("approves the server's group through the transport with its digest and a key", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server());
    app(native);

    await openStart(user);
    await user.click(
      await screen.findByRole("button", {
        name: /^Förslag.*väntar på ditt svar$/,
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Godkänn alla 2" }),
    );

    await waitFor(() => expect(writes(native)).toHaveLength(1));
    const [write] = writes(native);
    expect(write?.path).toBe("/companion/v1/suggestions/group-approvals");
    expect(write?.body).toEqual({
      group_digest: DIGEST,
      suggestion_ids: [sid(1), sid(2)],
    });
    expect(write?.idempotencyKey).toBeTruthy();
  });

  it("system Back leaves the inbox for the home view, then the app's own handler", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server());
    const platform = app(native);

    await openStart(user);
    await user.click(
      await screen.findByRole("button", {
        name: /^Förslag.*väntar på ditt svar$/,
      }),
    );
    await screen.findByRole("button", { name: "Godkänn alla 2" });

    expect(platform.pressBack()).toBe(true);
    expect(await screen.findByText("Boka tid hos tandläkaren")).toBeVisible();
  });

  it("shows a refused decision (no capability) as the room's own failure line, without a crash", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server({ decideRefused: true }));
    app(native);

    await openStart(user);
    await user.click(
      await screen.findByRole("button", {
        name: /^Förslag.*väntar på ditt svar$/,
      }),
    );
    const approve = await screen.findAllByRole("button", { name: "Godkänn" });
    await user.click(approve.at(-1)!);

    expect(
      await screen.findByText("Det gick inte att godkänna. Försök igen."),
    ).toBeVisible();
    // The inbox is still there to try again or to dismiss.
    expect(
      screen.getAllByRole("button", { name: "Godkänn" }).length,
    ).toBeGreaterThan(0);
  });
});
