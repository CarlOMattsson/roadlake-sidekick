// "Nästa steg" in the mobile app: the same card as in the MCP app, over the companion route for Start. The phone reads
// no Communications, so its cards are Tasks. The native plugin and the platform are simulated; this is not a real
// Android run or a real Claude host.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { holdRound } from "@/features/start-app/home/next-step-session";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import type { NativeRequest } from "@/mobile/sidekick-native";
import {
  fakeNative,
  ok,
  writesOf,
  type FakeNative,
} from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import { tasksOnly } from "@tests/e2e/next-step-fixtures";
import { homeIds } from "@tests/e2e/start-home-fixtures";
import { inboxPage } from "@tests/e2e/suggestions-fixtures";

const AGENDA = { items: [], filters: {}, next_cursor: null };

function server(request: NativeRequest) {
  if (request.path === "/companion/v1/work/agenda") return ok(AGENDA);
  if (request.path === "/companion/v1/start") return ok(tasksOnly);
  if (request.path === "/companion/v1/suggestions") return ok(inboxPage);
  return { status: 404, body: { code: "not_found" } };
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
}

async function openStart(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(
    Array.from(strip.querySelectorAll("button")).find(
      (button) => button.textContent === "Start",
    )!,
  );
}

beforeEach(() => holdRound(undefined));
afterEach(() => {
  cleanup();
  holdRound(undefined);
});

describe("Nästa steg on the phone", () => {
  it("shows one Task at a time, and skipping sends nothing to the server", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native);
    await openStart(user);

    expect(
      await screen.findByRole("heading", { level: 3, name: "Nästa steg" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", {
        level: 4,
        name: "Boka tid hos tandläkaren",
      }),
    ).toBeVisible();
    // One Next step card at a time (the ready card's title is the other h4 on the page).
    expect(document.querySelectorAll(".start-next__card h4")).toHaveLength(1);
    // No draft to read on the phone: it has no Communications.
    expect(screen.queryByRole("button", { name: "Läs förslaget" })).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Hoppa över i den här omgången" }),
    );
    expect(
      await screen.findByRole("heading", {
        level: 4,
        name: "Välj vilken bilaga som ska med",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("Överhoppad i den här omgången, inget är ändrat"),
    ).toBeVisible();
    expect(writesOf(native.requests)).toEqual([]);
  });

  it("opens the card's Task in Work through the companion route", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native);
    await openStart(user);

    await user.click(
      await screen.findByRole("button", { name: "Öppna uppgiften" }),
    );
    await waitFor(() =>
      expect(
        native.requests.some(
          (request) =>
            request.method === "GET" &&
            request.path.includes(homeIds.overdueOld),
        ),
      ).toBe(true),
    );
    expect(writesOf(native.requests)).toEqual([]);
  });
});
